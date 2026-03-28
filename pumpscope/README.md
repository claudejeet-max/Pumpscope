# 🔭 PumpScope — Pump.fun Alpha Tracker

Real-time pump.fun gem detection bot for Telegram. Detects new tokens, scores them 0-100, and sends alerts to your channel automatically.

**Free channel = marketing. Premium group = revenue.**

## How It Works

```
Pump.fun WebSocket → New Token Detected → Scored 0-100 → Alert Sent
DexScreener API  ─┘                       ↓
Pump.fun API    ─┘                    Score ≥ 55?
                                      ├─ YES → 🚀 Premium: instant alert
                                      └─ YES → 📡 Free: delayed 2 min
```

## Scoring (5 factors)

| Factor | Weight | What it measures |
|--------|--------|-----------------|
| Liquidity | 20% | Sweet spot 5-50 SOL |
| Volume spike | 30% | 5min volume vs 1hr average |
| Buyer pressure | 25% | Buy/sell ratio |
| Freshness | 15% | Newer = higher |
| Momentum | 10% | Price trend |

**Tiers:** 🔥 HOT (80+) · 💎 GEM (65-79) · 👀 WATCH (55-64) · 🚀 MIGRATION

## Quick Start

```bash
# 1. Install
npm install

# 2. Configure
cp .env.example .env
# Add: BOT_TOKEN, FREE_CHANNEL, RPC_URL

# 3. Run
npm start
```

## Bot Commands

| Command | What it does |
|---------|-------------|
| /start | Welcome + register user |
| /gems | Last 5 detected gems |
| /stats | Bot statistics |
| /premium | Upgrade info |
| /help | How scoring works |

## Files (10 files, ~1200 lines)

```
pumpscope/
├── src/
│   ├── index.js              # Entry point
│   ├── core/RPCManager.js    # Solana RPC with failover
│   ├── tracker/PumpfunTracker.js  # pump.fun detection (WebSocket + API)
│   ├── scorer/GemScorer.js   # Token scoring engine (0-100)
│   ├── telegram/Bot.js       # Telegram alerts + commands
│   ├── db/store.js           # SQLite (zero config, no MongoDB)
│   └── utils/                # Logger, helpers, constants, event bus
├── .env.example
├── Dockerfile
└── package.json
```

## Monetization Strategy

1. Create a **free public channel** (e.g., @pumpscope_alerts)
2. Bot posts gems there with a **2-minute delay**
3. Create a **premium private group**
4. Premium users get **instant alerts** + migration detection + risk scores
5. Charge **$49/month** via Stripe or manual payment

Free channel grows your audience. Premium converts the serious traders.

## Deploy (free)

**Railway:**
```bash
git init && git add . && git commit -m "init"
# Push to GitHub, deploy on railway.app
```

**VPS:**
```bash
docker build -t pumpscope .
docker run -d --name pumpscope --env-file .env pumpscope
```

## Cost: $0/month

- Telegram Bot API: free
- DexScreener API: free
- Pump.fun API: free
- Solana RPC (public): free
- SQLite: no external DB needed
- Railway hosting: free tier

---

*PumpScope — See gems before everyone else.*
