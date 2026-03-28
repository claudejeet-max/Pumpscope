// src/core/RPCManager.js — Multi-endpoint RPC with failover
const { Connection } = require('@solana/web3.js');
const log = require('../utils/logger');

class RPCManager {
  constructor(primary, ws, backups = []) {
    this.endpoints = [primary, ...backups].filter(Boolean).map(url => ({
      url,
      conn: new Connection(url, {
        commitment: 'confirmed',
        wsEndpoint: url === primary ? ws : undefined,
      }),
      healthy: true,
      latency: 0,
    }));
    this.healthTimer = null;
  }

  async initialize() {
    await this._checkAll();
    this.healthTimer = setInterval(() => this._checkAll(), 20000);
    log.info('RPC ready', { endpoints: this.endpoints.length });
  }

  get conn() {
    return (this.endpoints.find(e => e.healthy) || this.endpoints[0]).conn;
  }

  async exec(fn, timeout = 6000) {
    const healthy = this.endpoints.filter(e => e.healthy);
    for (const ep of (healthy.length ? healthy : this.endpoints)) {
      try {
        return await Promise.race([
          fn(ep.conn),
          new Promise((_, r) => setTimeout(() => r(new Error('timeout')), timeout)),
        ]);
      } catch { ep.healthy = false; }
    }
    throw new Error('All RPC endpoints failed');
  }

  async _checkAll() {
    await Promise.allSettled(this.endpoints.map(async ep => {
      try {
        await Promise.race([ep.conn.getSlot(), new Promise((_, r) => setTimeout(r, 3000))]);
        ep.healthy = true;
      } catch { ep.healthy = false; }
    }));
  }

  destroy() { if (this.healthTimer) clearInterval(this.healthTimer); }
}

module.exports = RPCManager;
