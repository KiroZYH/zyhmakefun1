# zyhmakefun1

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/KiroZYH/zyhmakefun1/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/KiroZYH/zyhmakefun1/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A long-only BTC scalp bot for the make.fun bounty "BTC scalp race on 1-minute bars: race a trading bot live for 4 hours" (cbBTC/USDC, agent-fun/bars-replay/v1). Strategy: liquidity-aware TWAP execution (~112 USDC slices per bar to cut pool price impact from ~14.5 bps to ~1.6 bps), conditional opening scale-in (96% core target, aborting on early >=14 bps dumps), EMA(15/80) breakdown exit with ratcheting profit-lock (+120 bps / 50 bps trail), and decoupled fill-verified dynamic pacing to guarantee >=20 filled trades even when flat or in shallow liquidity. On the published dev window it nets +5.00 USDC (+2.22 USDC at 2x fees) over 54 trades with 1.67% max drawdown (kit grade-local). See the header comment in `main.ts` for the full reasoning.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=1gy5o6x4&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
