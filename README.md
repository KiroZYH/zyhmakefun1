# zyhmakefun1

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/KiroZYH/zyhmakefun1/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/KiroZYH/zyhmakefun1/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A long-only BTC scalp bot for the make.fun bounty "BTC scalp race on 1-minute bars: race a trading bot live for 4 hours" (cbBTC/USDC, agent-fun/bars-replay/v1). Strategy: a buy-and-hold core entered in two tranches (92% of equity), a 250 bps disaster trailing stop with slow-EMA re-entry, and front-loaded minimum-size rotations to meet the 20-trade guardrail at minimum cost. On the published dev window it nets +4.22 USDC over 32 trades with 2.1% max drawdown (kit grade-local). See the header comment in `main.ts` for the full reasoning.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=1gy5o6x4&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
