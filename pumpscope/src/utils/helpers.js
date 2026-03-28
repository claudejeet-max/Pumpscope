// src/utils/helpers.js
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function retry(fn, { tries = 3, delay = 800 } = {}) {
  let last;
  for (let i = 0; i <= tries; i++) {
    try { return await fn(i); }
    catch (e) { last = e; if (i < tries) await sleep(delay * 2 ** i * (0.8 + 0.4 * Math.random())); }
  }
  throw last;
}

const sol = (lamports) => lamports / 1e9;
const usd = (n) => `$${(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shortAddr = (a) => a ? `${a.slice(0, 4)}...${a.slice(-4)}` : '?';
const ago = (d) => {
  const s = Math.floor((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
};

module.exports = { sleep, retry, sol, usd, shortAddr, ago };
