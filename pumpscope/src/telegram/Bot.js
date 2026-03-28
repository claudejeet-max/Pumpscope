// src/telegram/Bot.js — PumpScope Telegram Bot
// Free channel: delayed alerts. Premium group: instant + extra data.
const { Telegraf, Markup } = require('telegraf');
const log = require('../utils/logger');
const bus = require('../utils/eventBus');
const store = require('../db/store');
const { shortAddr, usd, ago } = require('../utils/helpers');

const FREE_DELAY = parseInt(process.env.FREE_DELAY_SECONDS || '120') * 1000;
const COOLDOWN = parseInt(process.env.ALERT_COOLDOWN_SECONDS || '30') * 1000;

class PumpScopeBot {
  constructor() {
    this.bot = new Telegraf(process.env.BOT_TOKEN);
    this.freeChannel = process.env.FREE_CHANNEL;
    this.premiumGroup = process.env.PREMIUM_GROUP;
    this.lastAlert = 0;
    this.alertQueue = [];
  }

  async start() {
    this._registerCommands();
    this._listenForGems();

    await this.bot.launch();
    log.info('PumpScope Bot live', {
      freeChannel: this.freeChannel || 'none',
      premiumGroup: this.premiumGroup ? 'set' : 'none',
    });
  }

  // ══════════════════════════════════════════
  // COMMANDS
  // ══════════════════════════════════════════

  _registerCommands() {
    this.bot.command('start', (ctx) => {
      const user = store.createUser(ctx.from.id, ctx.from.username);
      ctx.replyWithHTML(
        `🔭 <b>Welcome to PumpScope!</b>\n\n` +
        `I detect high-potential pump.fun tokens in real-time and score them 0-100.\n\n` +
        `📡 <b>Free alerts:</b> Join ${this.freeChannel || 'our channel'} for delayed signals\n` +
        `⚡ <b>Premium:</b> Instant alerts + migration detection + advanced scores\n\n` +
        `<b>Commands:</b>\n` +
        `/gems — Latest detected gems\n` +
        `/stats — Bot statistics\n` +
        `/premium — Upgrade to instant alerts\n` +
        `/help — How scoring works`
      );
    });

    this.bot.command('gems', async (ctx) => {
      const gems = store.getRecentGems(5);
      if (!gems.length) return ctx.reply('No gems detected yet. Watching pump.fun...');

      let msg = '🔭 <b>Recent PumpScope Gems</b>\n━━━━━━━━━━━━━━━━━━━━\n\n';
      for (const g of gems) {
        const scoreBar = '█'.repeat(Math.floor(g.score / 10)) + '░'.repeat(10 - Math.floor(g.score / 10));
        msg += `${g.tier} <b>${g.symbol}</b>\n`;
        msg += `   Score: [${scoreBar}] ${g.score}/100\n`;
        msg += `   Liq: ${g.liq_sol?.toFixed(1) || '?'} SOL | MCap: ${usd(g.mcap_usd || 0)}\n`;
        msg += `   <code>${g.mint}</code>\n\n`;
      }
      msg += `⚡ Premium users get these alerts <b>instantly</b>`;
      ctx.replyWithHTML(msg);
    });

    this.bot.command('stats', (ctx) => {
      const s = store.getStats();
      ctx.replyWithHTML(
        `📊 <b>PumpScope Stats</b>\n━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👥 Users: <b>${s.users}</b>\n` +
        `⭐ Premium: <b>${s.premium}</b>\n` +
        `💎 Gems today: <b>${s.gemsToday}</b>\n` +
        `📈 Gems all time: <b>${s.gemsTotal}</b>`
      );
    });

    this.bot.command('premium', (ctx) => {
      const isPremium = store.isPremium(ctx.from.id);
      if (isPremium) return ctx.reply('⭐ You already have Premium! Enjoy instant alerts.');

      let msg =
        `⚡ <b>PumpScope Premium</b>\n━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Free users get alerts with a <b>${FREE_DELAY/1000}s delay</b>.\n` +
        `Premium users get:\n\n` +
        `✦ <b>Instant alerts</b> (0 delay)\n` +
        `✦ <b>Migration alerts</b> (pump.fun → Raydium)\n` +
        `✦ <b>Risk scores</b> + detailed breakdowns\n` +
        `✦ <b>DexScreener links</b> for instant trading\n\n` +
        `💰 <b>$49/month</b>\n\n`;

      if (process.env.STRIPE_PRICE_ID) {
        msg += `Tap below to subscribe:`;
        // In production, generate a Stripe checkout link here
      } else {
        msg += `DM @${process.env.ADMIN_USERNAME || 'admin'} to subscribe.`;
      }

      ctx.replyWithHTML(msg);
    });

    this.bot.command('help', (ctx) => {
      ctx.replyWithHTML(
        `🔭 <b>How PumpScope Scoring Works</b>\n━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Every new pump.fun token is scored on 5 factors:\n\n` +
        `💧 <b>Liquidity (20%)</b> — Sweet spot: 5-50 SOL\n` +
        `📊 <b>Volume spike (30%)</b> — 5min volume vs 1h average\n` +
        `🛒 <b>Buyer pressure (25%)</b> — Buy/sell ratio\n` +
        `⏱ <b>Freshness (15%)</b> — Newer = higher score\n` +
        `📈 <b>Momentum (10%)</b> — Price trend direction\n\n` +
        `<b>Tiers:</b>\n` +
        `🔥 HOT = 80+ score\n` +
        `💎 GEM = 65-79 score\n` +
        `👀 WATCH = 55-64 score\n\n` +
        `🚀 MIGRATION = Token graduated to Raydium (high signal)\n\n` +
        `<i>Not financial advice. Always DYOR.</i>`
      );
    });
  }

  // ══════════════════════════════════════════
  // GEM ALERTS
  // ══════════════════════════════════════════

  _listenForGems() {
    bus.on('gem:found', async (gem) => {
      try {
        store.saveGem(gem);

        // Cooldown check
        if (Date.now() - this.lastAlert < COOLDOWN) {
          this.alertQueue.push(gem);
          return;
        }
        this.lastAlert = Date.now();

        // PREMIUM: instant alert
        await this._sendPremiumAlert(gem);

        // FREE: delayed alert (less detail)
        setTimeout(() => this._sendFreeAlert(gem), FREE_DELAY);

      } catch (err) {
        log.error('Alert send error', { error: err.message });
      }
    });

    // Process queued alerts
    setInterval(() => this._processQueue(), COOLDOWN);
  }

  async _processQueue() {
    if (!this.alertQueue.length) return;
    const gem = this.alertQueue.shift();
    this.lastAlert = Date.now();
    await this._sendPremiumAlert(gem);
    setTimeout(() => this._sendFreeAlert(gem), FREE_DELAY);
  }

  async _sendPremiumAlert(gem) {
    if (!this.premiumGroup) return;
    const m = gem.market || {};
    const s = gem.scores || {};

    const msg =
      `${gem.tier} <b>${gem.symbol}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━\n\n` +
      `🎯 Score: <b>${s.total}/100</b> | Risk: ${gem.risk}/100\n\n` +
      `💧 Liquidity: <b>${m.liquiditySol?.toFixed(1) || '?'} SOL</b> (${usd(m.liquidityUsd || 0)})\n` +
      `📊 MCap: <b>${usd(m.marketCapUsd || 0)}</b>\n` +
      `💰 Price: <b>${usd(m.priceUsd || 0)}</b>\n` +
      `📈 5m: <b>${(m.priceChange5m || 0) > 0 ? '+' : ''}${(m.priceChange5m || 0).toFixed(1)}%</b>\n\n` +
      `🛒 Buys/Sells (5m): ${m.buys5m || 0}/${m.sells5m || 0}\n` +
      `⏱ Age: ${gem.age}s | Source: ${gem.source}\n\n` +
      `📋 Scores: Liq ${s.liquidity} | Vol ${s.volume} | Buy ${s.buyers} | Fresh ${s.freshness} | Mom ${s.momentum}\n\n` +
      `<code>${gem.mint}</code>\n\n` +
      `<a href="${m.dexUrl || `https://dexscreener.com/solana/${gem.mint}`}">DexScreener</a> | ` +
      `<a href="https://pump.fun/${gem.mint}">Pump.fun</a> | ` +
      `<a href="https://birdeye.so/token/${gem.mint}?chain=solana">Birdeye</a>\n\n` +
      `⚡ PumpScope Premium`;

    try {
      await this.bot.telegram.sendMessage(this.premiumGroup, msg, {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
    } catch (err) {
      log.error('Premium alert failed', { error: err.message });
    }
  }

  async _sendFreeAlert(gem) {
    if (!this.freeChannel) return;
    const m = gem.market || {};
    const s = gem.scores || {};

    const msg =
      `${gem.tier} <b>${gem.symbol}</b> — Score: ${s.total}/100\n\n` +
      `💧 Liq: ${m.liquiditySol?.toFixed(1) || '?'} SOL\n` +
      `📊 MCap: ${usd(m.marketCapUsd || 0)}\n` +
      `🛒 Buys/Sells: ${m.buys5m || 0}/${m.sells5m || 0}\n\n` +
      `<code>${gem.mint}</code>\n\n` +
      `⚡ Want instant alerts? /premium\n` +
      `🔭 @PumpScope`;

    try {
      await this.bot.telegram.sendMessage(this.freeChannel, msg, {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
    } catch (err) {
      log.error('Free alert failed', { error: err.message });
    }
  }

  stop() { this.bot.stop(); }
}

module.exports = PumpScopeBot;
