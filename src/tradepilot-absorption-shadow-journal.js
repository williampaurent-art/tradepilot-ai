import { buildAbsorptionSimilaritySignal } from "./tradepilot-absorption-similarity.js";

export const ABSORPTION_SHADOW_JOURNAL_SCHEMA = "TRADEPILOT_ABSORPTION_SHADOW_JOURNAL_V1";
const SPREAD = 0.20;
const TP_DISTANCE = 5;
const SL_DISTANCE = 5;
const MAX_HOLD_BARS = 240;

const validBar = (bar) => bar && Number.isFinite(bar.ts) &&
  [bar.o, bar.h, bar.l, bar.c].every(Number.isFinite) &&
  bar.h >= Math.max(bar.o, bar.c, bar.l) &&
  bar.l <= Math.min(bar.o, bar.c, bar.h);

export function createAbsorptionShadowJournal() {
  return {
    schema: ABSORPTION_SHADOW_JOURNAL_SCHEMA,
    strategy: "VOLATILITY_EXHAUSTION_15M_PRESSURE_GATE_V1",
    execution: "PAPER_ONLY",
    lastProcessedBarTs: null,
    lastBidClose: null,
    openTrade: null,
    trades: []
  };
}

/**
 * Consume newly closed M1 Bid candles into a deterministic paper journal.
 * The caller must persist the returned journal between polls.
 * A signal is evaluated on the previous closed M1 candle and entered at the
 * next contiguous M1 Bid open + the fixed $0.20 spread.
 */
export function updateAbsorptionShadowJournal({
  journal = createAbsorptionShadowJournal(),
  bars = [],
  signalBuilder = buildAbsorptionSimilaritySignal
} = {}) {
  if (!journal || journal.schema !== ABSORPTION_SHADOW_JOURNAL_SCHEMA ||
      !Array.isArray(journal.trades) || !Array.isArray(bars) ||
      typeof signalBuilder !== "function") {
    throw new TypeError("Invalid shadow journal, bars, or signal builder.");
  }

  const next = structuredClone(journal);
  const ordered = [...bars].filter(validBar).sort((a, b) => a.ts - b.ts);
  if (ordered.length !== bars.length) throw new TypeError("Every M1 bar must contain valid Bid OHLC and timestamp fields.");
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i].ts <= ordered[i - 1].ts) throw new TypeError("M1 bars must have unique increasing timestamps.");
  }

  const seen = new Set(next.trades.map(trade => trade.signalTs));
  for (let i = 0; i < ordered.length; i += 1) {
    const bar = ordered[i];
    if (next.lastProcessedBarTs !== null && bar.ts <= next.lastProcessedBarTs) continue;

    const expectedTs = next.lastProcessedBarTs === null ? null : next.lastProcessedBarTs + 60;
    const isGap = expectedTs !== null && bar.ts !== expectedTs;

    if (isGap) {
      if (next.openTrade) {
        const trade = next.openTrade;
        trade.status = "CLOSED";
        trade.outcome = "GAP";
        trade.exitTs = next.lastProcessedBarTs;
        trade.exitBid = next.lastBidClose;
        trade.pnl = Number((next.lastBidClose - trade.entryAsk).toFixed(5));
        trade.gapDetectedAt = bar.ts;
        next.trades.push(trade);
        next.openTrade = null;
      }
      next.lastProcessedBarTs = bar.ts;
      next.lastBidClose = bar.c;
      continue;
    }

    if (next.openTrade) {
      const trade = next.openTrade;
      trade.holdBars += 1;
      const stopTouched = bar.l <= trade.stopBid;
      const targetTouched = bar.h >= trade.targetBid;
      if (stopTouched || targetTouched) {
        const outcome = stopTouched ? "SL" : "TP";
        const exitBid = stopTouched ? Math.min(trade.stopBid, bar.o) : trade.targetBid;
        trade.status = "CLOSED";
        trade.outcome = outcome;
        trade.exitTs = bar.ts;
        trade.exitBid = exitBid;
        trade.pnl = Number((exitBid - trade.entryAsk).toFixed(5));
        next.trades.push(trade);
        next.openTrade = null;
      } else if (trade.holdBars >= MAX_HOLD_BARS) {
        trade.status = "CLOSED";
        trade.outcome = "TIMEOUT";
        trade.exitTs = bar.ts;
        trade.exitBid = bar.c;
        trade.pnl = Number((bar.c - trade.entryAsk).toFixed(5));
        next.trades.push(trade);
        next.openTrade = null;
      }
    } else if (i >= 200) {
      const signalBars = ordered.slice(i - 200, i);
      const signal = signalBuilder(signalBars);
      if (signal?.action === "BUY" && signal?.status === "SHADOW_ONLY") {
        const signalBar = signalBars[signalBars.length - 1];
        if (!seen.has(signalBar.ts)) {
          const entryAsk = bar.o + SPREAD;
          next.openTrade = {
            signalTs: signalBar.ts,
            entryTs: bar.ts,
            entryAsk,
            targetBid: entryAsk + TP_DISTANCE,
            stopBid: entryAsk - SL_DISTANCE,
            tpDistance: TP_DISTANCE,
            slDistance: SL_DISTANCE,
            spread: SPREAD,
            status: "OPEN",
            outcome: null,
            holdBars: 1,
            strategy: "VOLATILITY_EXHAUSTION_15M_PRESSURE_GATE_V1",
            signalFeatures: signal.features ?? null
          };
          seen.add(signalBar.ts);

          // The entry candle itself is part of the 240-bar outcome horizon.
          const stopTouched = bar.l <= next.openTrade.stopBid;
          const targetTouched = bar.h >= next.openTrade.targetBid;
          if (stopTouched || targetTouched) {
            const trade = next.openTrade;
            const outcome = stopTouched ? "SL" : "TP";
            const exitBid = stopTouched ? Math.min(trade.stopBid, bar.o) : trade.targetBid;
            trade.status = "CLOSED";
            trade.outcome = outcome;
            trade.exitTs = bar.ts;
            trade.exitBid = exitBid;
            trade.pnl = Number((exitBid - trade.entryAsk).toFixed(5));
            next.trades.push(trade);
            next.openTrade = null;
          }
        }
      }
    }

    next.lastProcessedBarTs = bar.ts;
    next.lastBidClose = bar.c;
  }

  return next;
}

export function summarizeAbsorptionShadowJournal(journal) {
  if (!journal || journal.schema !== ABSORPTION_SHADOW_JOURNAL_SCHEMA) {
    throw new TypeError("Invalid absorption shadow journal.");
  }
  const closed = journal.trades.filter(trade => trade.status === "CLOSED");
  const wins = closed.filter(trade => trade.outcome === "TP").length;
  const losses = closed.filter(trade => trade.outcome === "SL").length;
  const grossProfit = closed.reduce((sum, trade) => sum + Math.max(0, trade.pnl), 0);
  const grossLoss = closed.reduce((sum, trade) => sum + Math.max(0, -trade.pnl), 0);
  return Object.freeze({
    strategy: journal.strategy,
    mode: "PAPER_ONLY",
    closedTrades: closed.length,
    openTrade: journal.openTrade ? { signalTs: journal.openTrade.signalTs, entryTs: journal.openTrade.entryTs } : null,
    tp: wins,
    sl: losses,
    timeout: closed.filter(trade => trade.outcome === "TIMEOUT").length,
    gap: closed.filter(trade => trade.outcome === "GAP").length,
    tpFirstPct: wins + losses ? Number((100 * wins / (wins + losses)).toFixed(2)) : null,
    netPnl: Number(closed.reduce((sum, trade) => sum + trade.pnl, 0).toFixed(5)),
    profitFactor: grossLoss ? Number((grossProfit / grossLoss).toFixed(3)) : grossProfit ? null : 0
  });
}
