// src/scorer/GemScorer.js — Scores pump.fun tokens 0-100
// Extracted from Meme Sniper GemFinder — scoring only
const axios = require('axios');
const NodeCache = require('node-cache');
const log = require('../utils/logger');
const bus = require('../utils/eventBus');
const { retry, shortAddr } = require('../utils/helpers');

const MIN_SCORE = parseInt(process.env.MIN_GEM_SCORE || '55');
const MIN_LIQ = parseFloat(process.env.MIN_LIQUIDITY_SOL || '3');
const MAX_AGE = parseInt(process.env.MAX_AGE_SECONDS || '600');

class GemScorer {
  constructor() {
    this.cache = new NodeCache({ stdTTL: 300 });
    this.stats = { scored: 0, gems: 0 };
  }

  start() {
    // Score every new token that comes in
    bus.on('token:new', async (token) => {
      try { await this._evaluate(token); }
      catch (err) { log.debug('Score error', { mint: token.mint, error: err.message }); }
    });

    // Migrations get auto-boosted scoring
    bus.on('token:migrated', async (token) => {
      try { await this._evaluateMigration(token); }
      catch (err) { log.debug('Migration score error', { error: err.message }); }
    });

    log.info('GemScorer active', { minScore: MIN_SCORE, minLiq: MIN_LIQ });
  }

  async _evaluate(token) {
    if (this.cache.has(token.mint)) return;
    this.stats.scored++;

    // Wait a moment for market data to populate
    await new Promise(r => setTimeout(r, 3000));

    const market = await this._fetchMarket(token.mint);
    if (!market) return;

    const ageSec = (Date.now() - new Date(token.discoveredAt).getTime()) / 1000;
    if (ageSec > MAX_AGE) return;
    if (market.liquiditySol < MIN_LIQ) return;
    if ((market.volume5m || 0) + (market.volume1h || 0) <= 0) return;

    const scores = this._score(market, ageSec);
    const total = Math.round(
      scores.liquidity * 0.20 +
      scores.volume * 0.30 +
      scores.buyers * 0.25 +
      scores.freshness * 0.15 +
      scores.momentum * 0.10
    );
    const risk = this._risk(market);

    if (total < MIN_SCORE) return;

    this.cache.set(token.mint, true);
    this.stats.gems++;

    const gem = {
      mint: token.mint,
      symbol: token.symbol || market.symbol || '???',
      name: token.name || '',
      source: token.source,
      discoveredAt: token.discoveredAt,
      age: Math.round(ageSec),
      scores: { ...scores, total },
      risk,
      market,
      tier: total >= 80 ? '🔥 HOT' : total >= 65 ? '💎 GEM' : '👀 WATCH',
    };

    log.info(`${gem.tier} ${gem.symbol}`, {
      score: total, risk, liq: market.liquiditySol?.toFixed(1),
      mcap: market.marketCapUsd?.toFixed(0), age: `${gem.age}s`,
    });

    bus.emit('gem:found', gem);
  }

  async _evaluateMigration(token) {
    // Migrations are high-signal — token graduated from bonding curve to Raydium
    await new Promise(r => setTimeout(r, 5000));
    const market = await this._fetchMarket(token.mint);
    if (!market || market.liquiditySol < 2) return;

    const gem = {
      mint: token.mint,
      symbol: market.symbol || '???',
      name: market.name || '',
      source: 'migration',
      discoveredAt: token.discoveredAt,
      age: 0,
      scores: { liquidity: 80, volume: 70, buyers: 70, freshness: 100, momentum: 80, total: 82 },
      risk: 35,
      market,
      tier: '🚀 MIGRATION',
    };

    this.stats.gems++;
    bus.emit('gem:found', gem);
    log.info(`🚀 MIGRATION ${gem.symbol}`, { liq: market.liquiditySol?.toFixed(1), mcap: market.marketCapUsd?.toFixed(0) });
  }

  // ── SCORING (from GemFinder) ──

  _score(m, ageSec) {
    // Liquidity (0-100) — sweet spot 5-50 SOL
    let liquidity = 0;
    if (m.liquiditySol >= 3 && m.liquiditySol <= 10) liquidity = 60;
    else if (m.liquiditySol > 10 && m.liquiditySol <= 30) liquidity = 85;
    else if (m.liquiditySol > 30 && m.liquiditySol <= 80) liquidity = 100;
    else if (m.liquiditySol > 80) liquidity = 60;
    else liquidity = Math.max(0, (m.liquiditySol / 3) * 40);

    // Volume spike (0-100)
    const avg5m = (m.volume1h || 0) / 12;
    const ratio = avg5m > 0 ? (m.volume5m || 0) / avg5m : (m.volume5m > 0 ? 10 : 0);
    const volume = Math.min(100, ratio * 20);

    // Buyer pressure (0-100)
    const totalBuys = (m.buys5m || 0) + (m.buys1h || 0);
    const totalSells = (m.sells5m || 0) + (m.sells1h || 0);
    let buyers = 0;
    if (totalBuys + totalSells > 0) {
      const buyRatio = totalBuys / Math.max(totalSells, 1);
      buyers = Math.min(100, buyRatio * 30 + (totalBuys > 10 ? 20 : 0));
    }

    // Freshness (0-100) — newer = better
    let freshness = 0;
    if (ageSec < 60) freshness = 100;
    else if (ageSec < 180) freshness = 85;
    else if (ageSec < 300) freshness = 65;
    else if (ageSec < 600) freshness = 40;
    else freshness = Math.max(0, 20 - (ageSec - 600) / 60);

    // Momentum (0-100)
    const pc5m = m.priceChange5m || 0;
    let momentum = 0;
    if (pc5m > 0) momentum += 30;
    if (pc5m > 10) momentum += 20;
    if (pc5m > 30) momentum += 15;
    if (pc5m < 200) momentum += 15;
    momentum = Math.min(100, momentum);

    return {
      liquidity: Math.round(liquidity),
      volume: Math.round(volume),
      buyers: Math.round(buyers),
      freshness: Math.round(freshness),
      momentum: Math.round(momentum),
    };
  }

  _risk(m) {
    let r = 50;
    if (m.liquiditySol > 20) r -= 10;
    if (m.liquiditySol > 50) r -= 5;
    if (m.liquiditySol < 5) r += 15;
    if ((m.buys5m || 0) + (m.sells5m || 0) > 20) r -= 10;
    if ((m.buys5m || 0) + (m.sells5m || 0) < 3) r += 10;
    if ((m.priceChange5m || 0) > 100) r += 15;
    return Math.max(0, Math.min(100, r));
  }

  async _fetchMarket(mint) {
    try {
      const { data } = await retry(() =>
        axios.get(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, { timeout: 5000 }),
        { tries: 2, delay: 500 }
      );
      const p = data?.pairs?.[0];
      if (!p) return null;
      return {
        symbol: p.baseToken?.symbol,
        name: p.baseToken?.name,
        priceUsd: parseFloat(p.priceUsd || '0'),
        priceSol: parseFloat(p.priceNative || '0'),
        liquiditySol: parseFloat(p.liquidity?.base || '0'),
        liquidityUsd: parseFloat(p.liquidity?.usd || '0'),
        marketCapUsd: parseFloat(p.marketCap || '0'),
        volume5m: parseFloat(p.volume?.m5 || '0'),
        volume1h: parseFloat(p.volume?.h1 || '0'),
        buys5m: p.txns?.m5?.buys || 0,
        sells5m: p.txns?.m5?.sells || 0,
        buys1h: p.txns?.h1?.buys || 0,
        sells1h: p.txns?.h1?.sells || 0,
        priceChange5m: parseFloat(p.priceChange?.m5 || '0'),
        priceChange1h: parseFloat(p.priceChange?.h1 || '0'),
        dexUrl: p.url || `https://dexscreener.com/solana/${mint}`,
      };
    } catch { return null; }
  }

  getStats() { return this.stats; }
}

module.exports = GemScorer;
