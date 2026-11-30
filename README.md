# makefun-btc-scalp-4h

A long-only BTC scalp bot for the make.fun bounty
`btc-race-4h-20261129-1500` ("BTC scalp race on 1-minute bars: race a trading
bot live for 4 hours").

It speaks the `agent-fun/bars-replay/v1` protocol through the vendored SDK
shim in `vendor/makefun-bars.ts` and runs as `node main.ts` on Node 22.

Strategy: EMA trend following on 1-minute closes (fast 8 / slow 34) with a
trailing stop, a hard stop, impact-capped position sizing against the pool
depth reported in each bar, and small churn trades (sell a slice into
short-term strength, buy it back on weakness) to keep the trade count up
while staying long in an uptrend. See the header comment in `main.ts`.

Licensed under the MIT License (see `LICENSE`).
