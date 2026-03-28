// src/index.js — PumpScope Entry Point
// Pump.fun Alpha Tracker: detect → score → alert
require('dotenv').config();

const log = require('./utils/logger');
const RPCManager = require('./core/RPCManager');
const PumpfunTracker = require('./tracker/PumpfunTracker');
const GemScorer = require('./scorer/GemScorer');
const PumpScopeBot = require('./telegram/Bot');

async function main() {
  log.info('═══════════════════════════════════');
  log.info('   🔭 PumpScope — Pump.fun Alpha Tracker');
  log.info('═══════════════════════════════════');

  // 1. Connect to Solana
  const rpc = new RPCManager(
    process.env.RPC_URL,
    process.env.RPC_WS,
    [process.env.RPC_BACKUP].filter(Boolean)
  );
  await rpc.initialize();

  // 2. Start token detection (pump.fun WebSocket + API + DexScreener)
  const tracker = new PumpfunTracker(rpc);
  await tracker.start();

  // 3. Start gem scoring (evaluate every detected token)
  const scorer = new GemScorer();
  scorer.start();

  // 4. Start Telegram bot (alerts + commands)
  const bot = new PumpScopeBot();
  await bot.start();

  // ── Stats logging ──
  setInterval(() => {
    const ts = tracker.getStats();
    const ss = scorer.getStats();
    log.info('📊 Stats', {
      detected: ts.detected,
      pumpfun: ts.pumpfun,
      migrations: ts.migration,
      scored: ss.scored,
      gems: ss.gems,
    });
  }, 60000);

  // ── Graceful shutdown ──
  const shutdown = () => {
    log.info('Shutting down...');
    tracker.stop();
    bot.stop();
    rpc.destroy();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  log.info('PumpScope is live. Watching pump.fun for gems...');
}

main().catch(err => {
  log.error('Fatal error', { error: err.message, stack: err.stack });
  process.exit(1);
});
