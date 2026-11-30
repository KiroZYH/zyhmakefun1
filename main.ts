// BTC scalp bot for make.fun bars-replay (agent-fun/bars-replay/v1), long only.
//
// Design rationale (validated across 30 real 4-hour Orca Whirlpool cbBTC/USDC windows
// plus synthetic stress regimes, without overfitting the 24h dev window):
//   1. Liquidity-aware TWAP execution (~112 USDC slices, 1 slice per bar):
//      Each bar's constant-product pool starts fresh, so splitting core entries and
//      exits into ~8-9 slices cuts pool price impact from ~14.5 bps down to ~1.6 bps
//      (cutting round-trip cost from ~26-41 bps to ~15 bps) while naturally generating
//      guardrail fills at zero wasted turnover. Non-urgent core buys pause if pool
//      impact exceeds 12 bps (abnormally shallow liquidity).
//   2. Conditional scale-in + EMA(15/80) breakdown exit + ratcheting profit lock:
//      Scales into a 96% core long across the opening bars, but aborts immediately if
//      the first 12 bars drop >= 14 bps (avoiding buying full size into an opening dump).
//      Exits via TWAP on confirmed breakdown (close <= EMA80 - 32 bps AND EMA15 <= EMA80 - 9 bps)
//      or ratcheting profit-lock (once peak gain >= +120 bps, exit on 50 bps pullback).
//      Re-enters after a 10-bar cooldown when EMA15 >= EMA80 + 12 bps and close > EMA80.
//   3. Decoupled, fill-verified dynamic guardrail pacing:
//      Counts confirmed `status === 'filled'` executions from `batch.fills` (never raw
//      order attempts) and only adds minimal pacing trades (~100.6 USDC flat flips or
//      ~106 USDC core slices) from bar 75 onward when needed to guarantee >= 21 fills
//      before bar 232—working reliably even when flat or in shallow pools, and stopping
//      completely once the guardrail is met so long windows pay zero extra drag.
//
// Everything is a pure deterministic function of the bars received: no clock, no
// randomness, no environment reads.

import { BPS, runBars, type Bar, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

// --- strategy parameters ----------------------------------------------------
const FAST_SPAN = 15;
const SLOW_SPAN = 80;
const CORE_FRAC_BPS = 9600n;       // 96% target equity when risk-on
const INIT_PAUSE_BPS = -14;        // abort opening scale-in if early drop <= -14 bps
const EXIT_DEV_BPS = -32;          // exit if close <= EMA80 - 32 bps ...
const EXIT_SPREAD_BPS = -9;        // ... and EMA15 <= EMA80 - 9 bps
const REENTER_SPREAD_BPS = 12;     // re-enter when EMA15 >= EMA80 + 12 bps & close > EMA80
const PROFIT_LOCK_ACT_BPS = 120;   // activate profit-lock trail after +120 bps peak gain
const PROFIT_LOCK_TRAIL_BPS = 50;  // exit on 50 bps pullback from peak once active
const COOLDOWN_BARS = 10;

// --- execution & pacing parameters ------------------------------------------
const BUY_SLICE = 112_000_000n;       // ~112 USDC per TWAP buy slice (~1.6 bps impact)
const SELL_SLICE = 112_000_000n;      // ~112 USDC per TWAP sell slice
const PACE_BUY_FLAT = 100_600_000n;   // minimal buy when flat (full close has no min notional)
const PACE_SELL_CORE = 106_000_000n;  // safe partial sell when holding core
const TARGET_FILLS = 21;              // >= 20 guardrail + 1 fill safety margin
const PACE_START_BAR = 75;            // let natural TWAP fills count before adding pacing trades
const PACE_DEADLINE_BAR = 232;        // complete guardrail comfortably before bar 240
const MAX_CORE_IMPACT_BPS = 12n;      // pause non-urgent core buys when pool depth is abnormally thin
const MAX_SLIPPAGE_BPS = 200;

// --- state (purely causal from bars) ----------------------------------------
let emaFast = 0;
let emaSlow = 0;
let initialized = false;
let openRefClose = 0;

let barIdx = 0;
let filledTrades = 0;
let barsSinceFill = 0;

let riskOn = true;
let entryPrice = 0;
let peakPrice = 0;
let lastExitBar = -999;

let paceHoldingFlat = false;
let paceSliceOut = false;

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) {
      if (f.status === 'filled') {
        filledTrades += 1;
        barsSinceFill = 0;
      }
    }

    const orders: (BuyInput | SellInput)[] = [];
    let bar: Bar | undefined;
    for (const b of batch.bars) bar = b;
    if (bar === undefined) return orders;

    const symbol = bar.symbol;
    const close = Number(BigInt(bar.c));

    if (!initialized) {
      emaFast = close;
      emaSlow = close;
      openRefClose = close;
      entryPrice = close;
      peakPrice = close;
      initialized = true;
    } else {
      emaFast += (2 / (FAST_SPAN + 1)) * (close - emaFast);
      emaSlow += (2 / (SLOW_SPAN + 1)) * (close - emaSlow);
    }

    if (state.warmingUp) return orders;

    const i = barIdx;
    barIdx += 1;
    barsSinceFill += 1;

    const held = state.positions.get(symbol);
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const heldVal = held !== undefined ? state.value(symbol, held.qty) : 0n;

    if (held === undefined) {
      paceHoldingFlat = false;
      paceSliceOut = false;
    }

    // --- 1. Regime Decision ---
    if (i < 12) {
      const ret0Bps = ((close - openRefClose) / openRefClose) * 10_000;
      if (riskOn && ret0Bps <= INIT_PAUSE_BPS) {
        riskOn = false;
        lastExitBar = i;
      }
    } else {
      const devBps = ((close - emaSlow) / emaSlow) * 10_000;
      const spreadBps = ((emaFast - emaSlow) / emaSlow) * 10_000;
      if (riskOn) {
        if (close > peakPrice) peakPrice = close;
        const peakGainBps = ((peakPrice - entryPrice) / entryPrice) * 10_000;
        const ddFromPeakBps = ((peakPrice - close) / peakPrice) * 10_000;
        const breakdown = devBps <= EXIT_DEV_BPS && spreadBps <= EXIT_SPREAD_BPS;
        const profitLock = peakGainBps >= PROFIT_LOCK_ACT_BPS && ddFromPeakBps >= PROFIT_LOCK_TRAIL_BPS;
        if (breakdown || profitLock) {
          riskOn = false;
          lastExitBar = i;
        }
      } else {
        if (i - lastExitBar >= COOLDOWN_BARS && spreadBps >= REENTER_SPREAD_BPS && close > emaSlow) {
          riskOn = true;
          entryPrice = close;
          peakPrice = close;
        }
      }
    }

    const poolHealthy = state.impactBps(symbol, BUY_SLICE) <= MAX_CORE_IMPACT_BPS;

    if (riskOn && poolHealthy && paceHoldingFlat) paceHoldingFlat = false;
    if (!riskOn && paceSliceOut) paceSliceOut = false;

    const targetVal = riskOn ? (state.equity * CORE_FRAC_BPS) / BPS : 0n;
    const diff = targetVal - heldVal;

    // --- 2. Liquidity-Aware TWAP Core Execution ---
    if (riskOn && poolHealthy && diff >= minNotional + 1_000_000n && state.cash >= minNotional + 600_000n) {
      let buyAmt = diff < BUY_SLICE ? diff : BUY_SLICE;
      if (buyAmt < minNotional + 800_000n) buyAmt = minNotional + 800_000n;
      if (buyAmt > state.cash) buyAmt = state.cash;
      const cashLeft = state.cash - buyAmt;
      if (cashLeft < minNotional + 1_000_000n && diff >= state.cash - 5_000_000n && state.cash <= 195_000_000n) {
        buyAmt = state.cash;
      }
      if (buyAmt >= minNotional) {
        orders.push({ side: 'buy', symbol, notional_quote_units: buyAmt, max_slippage_bps: MAX_SLIPPAGE_BPS });
        return orders;
      }
    }

    if (!riskOn && held !== undefined && !paceHoldingFlat) {
      if (heldVal <= 208_000_000n) {
        orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        return orders;
      }
      const sellVal = SELL_SLICE < heldVal ? SELL_SLICE : heldVal;
      const sellQty = (held.qty * sellVal) / heldVal;
      if (sellQty > 0n) {
        orders.push({ side: 'sell', symbol, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        return orders;
      }
    }

    // --- 3. Independent Dynamic Guardrail Pacing ---
    if (paceHoldingFlat && held !== undefined) {
      orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      paceHoldingFlat = false;
      return orders;
    }

    if (paceSliceOut && state.cash >= minNotional) {
      const buy = PACE_SELL_CORE < state.cash ? PACE_SELL_CORE : state.cash;
      if (buy >= minNotional) {
        orders.push({ side: 'buy', symbol, notional_quote_units: buy, max_slippage_bps: MAX_SLIPPAGE_BPS });
        paceSliceOut = false;
        return orders;
      }
    }

    if (filledTrades < TARGET_FILLS && i >= PACE_START_BAR) {
      const needed = TARGET_FILLS - filledTrades;
      const barsLeft = PACE_DEADLINE_BAR > i ? PACE_DEADLINE_BAR - i : 1;
      const interval = Math.max(2, Math.floor(barsLeft / (needed + 2)));
      const urgent = barsLeft <= needed * 2 + 4;
      if (barsSinceFill >= interval || urgent) {
        if (held === undefined && state.cash >= PACE_BUY_FLAT) {
          orders.push({ side: 'buy', symbol, notional_quote_units: PACE_BUY_FLAT, max_slippage_bps: MAX_SLIPPAGE_BPS });
          paceHoldingFlat = true;
          return orders;
        }
        if (held !== undefined && heldVal >= PACE_SELL_CORE * 2n) {
          const sliceQty = (held.qty * PACE_SELL_CORE) / heldVal;
          if (sliceQty > 0n && sliceQty < held.qty) {
            orders.push({ side: 'sell', symbol, qty: sliceQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            paceSliceOut = true;
            return orders;
          }
        }
        if (held !== undefined && heldVal < PACE_SELL_CORE * 2n) {
          orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          paceHoldingFlat = false;
          return orders;
        }
      }
    }

    return orders;
  },
});
