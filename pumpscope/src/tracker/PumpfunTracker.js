// src/tracker/PumpfunTracker.js — Real-time pump.fun token detection
// Extracted from Meme Sniper TokenSniper — detection only, no trading
const { PublicKey } = require('@solana/web3.js');
const axios = require('axios');
const NodeCache = require('node-cache');
const log = require('../utils/logger');
const bus = require('../utils/eventBus');
const { PUMPFUN_PROGRAM, PUMPFUN_MIGRATION, RAYDIUM_AMM_V4 } = require('../utils/constants');
const { sleep, retry, shortAddr } = require('../utils/helpers');

class PumpfunTracker {
  constructor(rpc) {
    this.rpc = rpc;
    this.seen = new NodeCache({ stdTTL: 600 });
    this.subs = [];
    this.stats = { detected: 0, pumpfun: 0, migration: 0, dexscreener: 0 };
  }

  async start() {
    log.info('PumpScope Tracker starting...');

    // Strategy 1: Subscribe to pump.fun new token creations
    this._subscribePumpfun();

    // Strategy 2: Watch for pump.fun → Raydium migrations (these are the big ones)
    this._subscribeMigrations();

    // Strategy 3: Poll DexScreener for new Solana pairs (catches everything else)
    this._pollDexScreener();

    // Strategy 4: Poll pump.fun API for trending
    this._pollPumpfunAPI();

    log.info('PumpScope Tracker active — all listeners online');
  }

  // ── PUMP.FUN CREATION DETECTION ──
  _subscribePumpfun() {
    try {
      const conn = this.rpc.conn;
      const subId = conn.onLogs(PUMPFUN_PROGRAM, async (logInfo) => {
        if (logInfo.err) return;
        const logs = logInfo.logs || [];
        const isCreate = logs.some(l =>
          l.includes('Program log: Instruction: Create') ||
          l.includes('InitializeMint')
        );
        if (isCreate) await this._processPumpfunCreate(logInfo.signature);
      }, 'confirmed');
      this.subs.push(subId);
      log.info('Subscribed to pump.fun creations');
    } catch (err) {
      log.error('pump.fun subscription failed', { error: err.message });
    }
  }

  async _processPumpfunCreate(sig) {
    try {
      const tx = await this.rpc.exec(conn =>
        conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
      );
      if (!tx?.meta) return;

      const balances = tx.meta.postTokenBalances || [];
      const newMint = balances.find(b =>
        b.mint && b.mint !== require('../utils/constants').WSOL_STR
      );
      if (!newMint || this.seen.has(newMint.mint)) return;
      this.seen.set(newMint.mint, true);

      // Try to get token info
      const info = await this._getTokenInfo(newMint.mint);

      this.stats.detected++;
      this.stats.pumpfun++;

      bus.emit('token:new', {
        mint: newMint.mint,
        symbol: info?.symbol || '???',
        name: info?.name || 'Unknown',
        source: 'pumpfun',
        discoveredAt: new Date(),
        tx: sig,
      });

      log.info('🆕 New pump.fun token', { symbol: info?.symbol, mint: shortAddr(newMint.mint) });
    } catch (err) {
      log.debug('Pumpfun parse error', { error: err.message });
    }
  }

  // ── MIGRATION DETECTION (pump.fun → Raydium) ──
  _subscribeMigrations() {
    try {
      const conn = this.rpc.conn;
      const subId = conn.onLogs(PUMPFUN_MIGRATION, async (logInfo) => {
        if (logInfo.err) return;
        const logs = logInfo.logs || [];
        const isMigration = logs.some(l =>
          l.includes('Program log: Instruction: Migrate') ||
          l.includes('InitializePool')
        );
        if (isMigration) await this._processMigration(logInfo.signature);
      }, 'confirmed');
      this.subs.push(subId);
      log.info('Subscribed to pump.fun migrations');
    } catch (err) {
      log.error('Migration subscription failed', { error: err.message });
    }
  }

  async _processMigration(sig) {
    try {
      const tx = await this.rpc.exec(conn =>
        conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
      );
      if (!tx?.meta) return;

      const balances = tx.meta.postTokenBalances || [];
      const mint = balances.find(b =>
        b.mint && b.mint !== require('../utils/constants').WSOL_STR
      );
      if (!mint) return;

      this.stats.migration++;

      bus.emit('token:migrated', {
        mint: mint.mint,
        source: 'migration',
        discoveredAt: new Date(),
        tx: sig,
      });

      log.info('🚀 MIGRATION detected', { mint: shortAddr(mint.mint) });
    } catch (err) {
      log.debug('Migration parse error', { error: err.message });
    }
  }

  // ── DEXSCREENER POLLING ──
  _pollDexScreener() {
    const poll = async () => {
      try {
        const { data } = await retry(() =>
          axios.get('https://api.dexscreener.com/token-profiles/latest/v1', { timeout: 5000 }),
          { tries: 2 }
        );
        const solTokens = (data || []).filter(t => t.chainId === 'solana');
        for (const t of solTokens.slice(0, 10)) {
          if (this.seen.has(t.tokenAddress)) continue;
          this.seen.set(t.tokenAddress, true);
          this.stats.dexscreener++;
          this.stats.detected++;

          bus.emit('token:new', {
            mint: t.tokenAddress,
            symbol: t.symbol || '???',
            name: t.description || 'Unknown',
            source: 'dexscreener',
            discoveredAt: new Date(),
          });
        }
      } catch {}
    };

    poll();
    setInterval(poll, 15000);
  }

  // ── PUMP.FUN API POLLING ──
  _pollPumpfunAPI() {
    const poll = async () => {
      try {
        const { data } = await retry(() =>
          axios.get('https://frontend-api.pump.fun/coins/latest', { timeout: 5000 }),
          { tries: 2 }
        );
        for (const coin of (data || []).slice(0, 10)) {
          if (this.seen.has(coin.mint)) continue;
          this.seen.set(coin.mint, true);
          this.stats.detected++;
          this.stats.pumpfun++;

          bus.emit('token:new', {
            mint: coin.mint,
            symbol: coin.symbol || '???',
            name: coin.name || 'Unknown',
            source: 'pumpfun_api',
            discoveredAt: new Date(),
            bondingCurveProgress: coin.bonding_curve_progress || 0,
            marketCap: coin.usd_market_cap || 0,
          });
        }
      } catch {}
    };

    poll();
    setInterval(poll, 10000);
  }

  async _getTokenInfo(mint) {
    try {
      const { data } = await axios.get(`https://frontend-api.pump.fun/coins/${mint}`, { timeout: 3000 });
      return { symbol: data?.symbol, name: data?.name };
    } catch {
      try {
        const { data } = await axios.get(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, { timeout: 3000 });
        const pair = data?.pairs?.[0];
        return pair ? { symbol: pair.baseToken?.symbol, name: pair.baseToken?.name } : null;
      } catch { return null; }
    }
  }

  getStats() { return this.stats; }

  stop() {
    const conn = this.rpc.conn;
    this.subs.forEach(id => { try { conn.removeOnLogsListener(id); } catch {} });
  }
}

module.exports = PumpfunTracker;
