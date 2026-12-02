# btc-race-24h-bot-20261201-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg?ref=nct8f6hz)](https://make.fun/bounty/btc-race-24h-20261201-1800?ref=nct8f6hz)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/li123shengsheng-cyber/btc-race-24h-bot-20261201-1800/rank.svg?ref=nct8f6hz)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?ref=nct8f6hz)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/li123shengsheng-cyber/btc-race-24h-bot-20261201-1800/reward.svg?ref=nct8f6hz)](https://make.fun/bounty/btc-race-24h-20261201-1800?ref=nct8f6hz)

A long-only cbBTC (CBBTC/USDC) trading bot for make.fun's 24-hour live race. It trades $1,000 of paper money, one 1-minute bar at a time, on real Orca Whirlpool prices — no real money, no shorts, no leverage.

**Strategy:** a very slow trend filter with a wide hysteresis band. Long when the latest close is above its trailing 360-minute simple moving average by 50 bps; flat when it falls 50 bps below it. Full-size entries (100% of cash), a 1.2% stop-loss below the entry fill, an 80 bps trailing stop once the position has been in profit, and a 15-minute cooldown after every exit. This dev window dips early (about $58.8k down to $57.8k) and then rallies to $61.4k, so faster signals kept bleeding on the chop — EMA crosses lost $11–$107, momentum scalps lost $10–$25 and Bollinger mean-reversion lost $10–$40. The slow filter waits out the dip and takes the one sustained rally, and the trailing stop banks most of the top instead of riding the pullback back down. On the frozen 24-hour dev window it scored **+$17.64 net PnL, 1 round trip, 1.12% max drawdown** (official kit scorer, verified twice with byte-identical action logs), clearing the dev gate. The choice sits in the middle of a broad plateau — windows 300–420 minutes and bands 40–60 bps all clear the gate with the trailing stop — not on a tuned spike.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout (one JSON line per minute bar, one reply per batch). To grade it on the dev window:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

Node 22+, standard library only. `vendor/makefun-bars.ts` is the kit's protocol shim, copied byte-for-byte.

---

<sub>Entered on [make.fun](https://make.fun/?ref=nct8f6hz&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
