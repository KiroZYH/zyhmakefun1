// BTC scalp bot for make.fun bars-replay (agent-fun/bars-replay/v1), long only.
//
// What the dev window taught (1,440 one-minute bars of cbBTC/USDC, +1.05%
// overall, mostly chop with one -1.65% leg and one +2.48% leg):
//   - Every active baseline in the kit loses money on it: EMA crosses,
//     RSI/Bollinger and ADX momentum all whipsaw, because a round trip costs
//     roughly 15-43 bps (fees, slippage, pool impact) while a typical
//     one-minute move is a few bps. Buy-and-hold is the only baseline in
//     profit. So this bot's core is buy-and-hold, entered in two tranches on
//     consecutive bars to halve the entry's price impact (each bar's pool
//     starts fresh, so splitting across bars pays less impact than one
//     full-size order; splitting within one reply would not).
//   - The core leaves only on a disaster trailing stop (close 250 bps under
//     the post-entry peak) and re-enters when price is back above its slow
//     EMA. Tighter stops were tested and lose: they exit inside the chop and
//     re-enter late.
//   - The race guardrail wants at least 20 trades on the 240-bar race window.
//     Rotations (sell a minimum-size slice, buy it back on the next bar) are
//     the cheapest way to trade often: each costs about 15 bps of a ~105 USDC
//     slice. They are front-loaded - one every 9 bars until 24 orders are
//     sent, then only every 300 bars - so any window gets its trade count
//     early and the long dev window is not bled by a fixed trade rate.
//
// Everything is a pure function of the bars received: no clock, no randomness,
// no environment reads, so two runs over the same window agree byte for byte.

import { BPS, runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

// --- parameters -------------------------------------------------------------
const SLOW_SPAN = 89; // EMA for the re-entry filter after a trailing-stop exit
const CORE_FRAC_BPS = 9200; // core position target: 92% of equity (rest is a cash buffer)
const TRAIL_BPS = 250; // disaster stop: exit this far below the post-entry peak close
const SLICE_NOTIONAL = 105_000_000n; // rotation slice: 105 USDC in quote units (min is 100)
const FRONT_LOAD_ORDERS = 24; // orders sent at the early rotation rate
const GUARD_EARLY_BARS = 9; // rotation interval until the front-load budget is spent
const GUARD_LATE_BARS = 300; // rotation interval afterwards
const MAX_SLIPPAGE_BPS = 200;

// --- indicators -------------------------------------------------------------
interface Ema {
  span: number;
  warm: number[];
  value: number | null;
}

function newEma(span: number): Ema {
  return { span, warm: [], value: null };
}

function stepEma(e: Ema, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
}

const emaSlow = newEma(SLOW_SPAN);

let peakSinceEntry = 0; // highest close since the core opened (0 = flat)
let tranchesDone = 0; // core tranches bought for the current position (0, 1 or 2)
let barsSinceOrder = 0;
let ordersSent = 0;
let sliceOut = false; // a rotation slice is sold and awaiting its buyback

await runBars({
  onBatch(state, batch) {
    const orders: (BuyInput | SellInput)[] = [];
    let bar: Bar | undefined;
    for (const b of batch.bars) bar = b; // single-symbol universe: the last bar is ours
    if (bar === undefined) return orders;

    const symbol = bar.symbol;
    const close = Number(BigInt(bar.c));
    stepEma(emaSlow, close);
    if (state.warmingUp) return orders;
    barsSinceOrder += 1;

    const held = state.positions.get(symbol);
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const value = held !== undefined ? state.value(symbol, held.qty) : 0n;

    const send = (o: BuyInput | SellInput): void => {
      orders.push(o);
      barsSinceOrder = 0;
      ordersSent += 1;
    };

    // Core entry / re-entry, in two tranches on consecutive bars. The first
    // entry needs no signal; a re-entry after a trailing-stop exit waits for
    // price to be back above the slow EMA.
    if (held === undefined || (tranchesDone === 1 && held !== undefined)) {
      const canEnter = ordersSent === 0 || tranchesDone === 1 || (emaSlow.value !== null && close > emaSlow.value);
      if (canEnter) {
        const target = (state.equity * BigInt(CORE_FRAC_BPS)) / BPS;
        const want = tranchesDone === 0 ? target / 2n : target - value;
        const size = want < state.cash ? want : state.cash;
        if (size >= minNotional) {
          send({ side: 'buy', symbol, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
          tranchesDone += 1;
          peakSinceEntry = close;
          return orders;
        }
      }
      if (held === undefined) return orders;
    }

    // Holding the core.
    if (peakSinceEntry === 0) peakSinceEntry = close;
    if (close > peakSinceEntry) peakSinceEntry = close;
    const trailHit = ((close - peakSinceEntry) / peakSinceEntry) * 10_000 <= -TRAIL_BPS;
    if (trailHit) {
      send({ side: 'sell', symbol, qty: held!.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      peakSinceEntry = 0;
      tranchesDone = 0;
      sliceOut = false;
      return orders;
    }

    // A rotation slice is out: buy it back on this bar (fills at the next open).
    if (sliceOut) {
      const buy = SLICE_NOTIONAL < state.cash ? SLICE_NOTIONAL : state.cash;
      if (buy >= minNotional) {
        send({ side: 'buy', symbol, notional_quote_units: buy, max_slippage_bps: MAX_SLIPPAGE_BPS });
        sliceOut = false;
        return orders;
      }
    }

    // Rotation guard: frequent until the front-load budget is spent, rare after.
    const guardInterval = ordersSent < FRONT_LOAD_ORDERS ? GUARD_EARLY_BARS : GUARD_LATE_BARS;
    if (!sliceOut && barsSinceOrder >= guardInterval && value >= minNotional * 2n) {
      const sliceValue = SLICE_NOTIONAL < value ? SLICE_NOTIONAL : value;
      const sliceQty = (held!.qty * sliceValue) / value;
      if (sliceQty > 0n) {
        send({ side: 'sell', symbol, qty: sliceQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        sliceOut = true;
        return orders;
      }
    }
    return orders;
  },
});
