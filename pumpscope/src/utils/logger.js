// src/utils/logger.js
const levels = { error: 0, warn: 1, info: 2, debug: 3 };
const level = levels[process.env.LOG_LEVEL || 'info'] ?? 2;
const ts = () => new Date().toISOString().slice(11, 19);
const fmt = (l, msg, data) => {
  const d = data && Object.keys(data).length ? ' ' + JSON.stringify(data) : '';
  console.log(`${ts()} [${l.toUpperCase()}] ${msg}${d}`);
};
module.exports = {
  error: (msg, data) => level >= 0 && fmt('error', msg, data),
  warn:  (msg, data) => level >= 1 && fmt('warn', msg, data),
  info:  (msg, data) => level >= 2 && fmt('info', msg, data),
  debug: (msg, data) => level >= 3 && fmt('debug', msg, data),
};
