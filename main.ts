// btc-race-24h-bot-20261201-1800 — a long-only cbBTC trend bot for make.fun's
// "Race a BTC trading bot live for 24 hours" (btc-race-24h-20261201-1800).
//
// Paper money only: $1,000 starting capital, one 1-minute bar at a time,
// filled at the next minute's open against real Orca Whirlpool prices.
// No shorts, no leverage, no network, no clock, no randomness.
//
// How it trades — a slow moving-average filter with a wide hysteresis band:
//   * The signal is the latest close against its trailing 360-minute
//     simple moving average (6 hours). This dev window dips early (about
//     $58.8k down to $57.8k) and then rallies to $61.4k, so fast signals
//     bleed on the chop: EMA crosses lost $11–$107 here, 15–30-minute
//     momentum scalps lost $10–$25, and Bollinger mean-reversion lost
//     $10–$40. The slow filter sits out the dip and takes the one
//     sustained rally instead.
//   * Hysteresis (50 bps each way): buy only above the average x 1.0050,
//     sell only below the average x 0.9950. The band is positive across
//     the whole slow plateau — windows 240–420 minutes and bands 40–90 bps
//     all clear the gate — so the choice sits in the middle of a broad
//     region, not on a tuned spike.
//   * Full size: 100% of cash on entry, full exit on signal. A round
//     trip costs ~26 bps (4 bps fee + 2 bps slippage + price impact),
//     so partial sizing would only dilute the winners, not the cost.
//   * Stop-loss: exit if the close falls 1.2% below the entry fill
//     price. It never fired on the dev window; it is insurance for a
//     sharp drop on the unseen race window.
//   * Trailing stop: once the position has been in profit (its highest
//     close since entry above the entry fill), exit if the close gives
//     back 80 bps from that high. It locks in most of a rally's top
//     without choking on ordinary 1-minute noise — a 60 bps trail
//     whipsawed into 4 trades on the dev window, a 150 bps trail never
//     fired at all, and 80–100 bps both improve on the plain version.
//
// Dev-window result (official kit scorer, grade-local): +$17.64 net PnL,
// 1 round trip, 1.12% maximum drawdown — the gate is cleared by the one
// late rally trade (bought 00:01 UTC at $59,639, sold 13:23 UTC at
// $60,739 on the trailing stop, just off the day's $61.4k high).
//
// Every comparison is exact BigInt arithmetic on the raw price units the
// harness sends (price_scale 5). Two runs on the same data produce
// byte-identical orders.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Trailing 1-minute closes the moving average covers (6 hours).
const WINDOW_BARS = 360;
// Hysteresis band around the average, in basis points.
const BAND_BPS = 50;
// Stop-loss below the entry fill price, in basis points.
const STOP_BPS = 120;
// Trailing stop: once the position has been in profit (its highest close
// since entry above the entry fill), exit if the close gives back this
// many basis points from that high. 80 bps locks in most of a rally's
// top without choking on ordinary 1-minute noise — 60 bps whipsawed
// into 4 trades on the dev window, 150 bps never fired at all.
const TRAIL_BPS = 80;
// Bars to stay flat after an exit before a new entry.
const COOLDOWN_BARS = 15;
// An order is rejected only by a violent 1-minute gap above this.
const MAX_SLIPPAGE_BPS = 200;
// Minimum buy notional: 1 USDC, in quote units (quote_scale 6).
const MIN_NOTIONAL_QUOTE = 1_000_000n;

const BPS = 10_000n;

/**
 * Trailing closes as a ring buffer with a running sum, so the average is
 * always exact BigInt arithmetic and never a float. `add` returns true
 * once the window is full and the average is meaningful.
 */
class TrendWindow {
  readonly size: number;
  readonly buf: bigint[];
  head = 0;
  filled = 0;
  total = 0n;

  constructor(size: number) {
    this.size = size;
    this.buf = new Array<bigint>(size).fill(0n);
  }

  add(close: bigint): boolean {
    this.total += close - this.buf[this.head];
    this.buf[this.head] = close;
    this.head = (this.head + 1) % this.size;
    if (this.filled < this.size) this.filled++;
    return this.filled === this.size;
  }

  /** Is `close` above the average by more than `bandBps` basis points? */
  above(close: bigint, bandBps: number): boolean {
    // close > mean x (10000 + band) / 10000
    //   <=> close x size x 10000 > total x (10000 + band)
    return close * BigInt(this.size) * BPS > this.total * (BPS + BigInt(bandBps));
  }

  /** Is `close` below the average by more than `bandBps` basis points? */
  below(close: bigint, bandBps: number): boolean {
    return close * BigInt(this.size) * BPS < this.total * (BPS - BigInt(bandBps));
  }
}

/** Everything the bot remembers between batches. */
class Book {
  window = new TrendWindow(WINDOW_BARS);
  // Fill price of the open position (raw price units), or null when flat.
  entryFill: bigint | null = null;
  // Highest close since the entry fill (raw price units), or null when flat.
  peakClose: bigint | null = null;
  // Seq of the batch that reported the last exit fill, for the cooldown.
  exitedSeq = -1_000_000;

  /**
   * Learn from the fills of the orders decided on the previous batch.
   * Returns true when a buy fill opened a position on this batch, so
   * the caller can seed the trailing peak with this batch's close.
   */
  learn(batch: Batch): boolean {
    let opened = false;
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        this.entryFill = BigInt(fill.price);
        this.peakClose = null;
        opened = true;
      }
      if (fill.side === 'sell') {
        this.entryFill = null;
        this.peakClose = null;
        this.exitedSeq = batch.seq;
      }
    }
    return opened;
  }
}

const book = new Book();

/** One batch's decision: at most one order, buy or sell. */
function decide(state: BarsState, batch: Batch): OrderInput[] {
  const opened = book.learn(batch);
  if (state.warmingUp) return [];
  const bar = batch.bars.find((b) => b.symbol === SYMBOL);
  if (bar === undefined) return [];

  const close = BigInt(bar.c);
  if (!book.window.add(close)) return [];

  const held = state.positions.get(SYMBOL)?.qty ?? 0n;

  if (held === 0n) {
    // Flat: enter only on a confirmed break above the slow average,
    // and only once the post-exit cooldown has run out.
    if (!book.window.above(close, BAND_BPS)) return [];
    if (batch.seq - book.exitedSeq < COOLDOWN_BARS) return [];
    if (state.cash < MIN_NOTIONAL_QUOTE) return [];
    return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  }

  // Long: keep the trailing peak current — the fill bar's close seeds it.
  if (opened || book.peakClose === null) book.peakClose = close;
  else if (close > book.peakClose) book.peakClose = close;

  // Exit on the cross back below the average, on the stop, or on the
  // trailing stop once the position has been in profit.
  const stopped =
    book.entryFill !== null && close * BPS <= book.entryFill * (BPS - BigInt(STOP_BPS));
  const trailed =
    book.entryFill !== null &&
    book.peakClose !== null &&
    book.peakClose > book.entryFill &&
    close * BPS < book.peakClose * (BPS - BigInt(TRAIL_BPS));
  if (book.window.below(close, BAND_BPS) || stopped || trailed) {
    return [{ side: 'sell', symbol: SYMBOL, qty: held, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  }
  return [];
}

await runBars({ onBatch: decide });
