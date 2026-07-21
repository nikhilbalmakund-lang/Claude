# Aurum Desk — XAUUSD Quant Trading System

A complete, honest, rules-based research system for gold (XAUUSD): three backtested
strategies, a multi-factor model, a macro overlay, Monte Carlo stress tests, market-regime
detection, live conditional trade setups, and a responsive dashboard that works on phone
and laptop.

**Everything is computed from real market data** (COMEX gold futures OHLCV 2011–2026,
US 10-year yields, CPI) with a no-lookahead, cost-aware backtester. No number in the
dashboard is invented.

## Quick start

```bash
pip install pandas numpy
python3 run_all.py                    # runs all backtests -> results.json
python3 dashboard/build_dashboard.py  # injects results -> dashboard/index.html
```

Open `dashboard/index.html` in any browser — it is a single self-contained file
(dark/light theme, mobile-first) that can also be hosted anywhere or shared as a
Claude artifact.

## Repository layout

| Path | What it is |
|---|---|
| `data/` | Real market data snapshots (gold OHLCV, 10y yields, CPI, live quote) |
| `engine/indicators.py` | SMA/EMA/RSI/ATR/ADX/Bollinger/Donchian, no-lookahead |
| `engine/backtest.py` | Event-driven daily backtester (next-open fills, worst-case stop ordering, gap handling, 3 bps/side costs, fixed-fractional sizing) |
| `engine/strategies.py` | The 3 strategies, each in naive (v1) and optimized (v2) form |
| `engine/metrics.py` | CAGR, Sharpe, Sortino, max DD, drawdown episodes, trade stats |
| `engine/analysis.py` | Monte Carlo bootstrap, regime labeling/detection, edge scans |
| `engine/factors.py` | Multi-factor model + real-yield macro overlay |
| `engine/setups.py` | Conditional trade-setup generator from live levels |
| `run_all.py` | Orchestrates everything, writes `results.json` |
| `dashboard/` | Template + build script for the single-file dashboard |

## The strategies (all daily bars, $10,000 account, 1–2% risk per trade)

| | Trend Rider | Pullback Sniper | Squeeze Breakout |
|---|---|---|---|
| Style | Trend following | Dip-buying in uptrends | Volatility expansion |
| Entry | EMA50>EMA200 + 20-day-high break + ADX≥20 | Close>SMA200 + RSI(3)<15 | BB bandwidth lowest quartile + close above upper band |
| Stop | 2.5×ATR, chandelier trail 3×ATR | 2×ATR | 2×ATR, chandelier trail 2.5×ATR |
| Target | ride the trail | 3×ATR (1.5R) | ride the trail |
| Risk/trade | 1.5% | 1.5% | 1% |
| 10y CAGR / Sharpe / MaxDD | +2.0% / 0.56 / −5.8% | +0.6% / 0.22 / −10.4% | +0.6% / 0.27 / −5.0% |
| Win rate (n) | 50% (32) | 55% (49) | 38% (29) |
| Profit factor | 2.49 | 1.28 | 1.60 |

All sleeves are **long-only by evidence**: shorts lost −0.2 to −0.3R per trade in every
configuration tested across 2012–2026.

Combined book (inverse-vol weights + multi-factor sleeve): **CAGR +1.2%, Sharpe 0.49,
max drawdown −5.1%** vs buy-and-hold gold's **+11.7% CAGR, Sharpe 0.73, −25.6% max
drawdown** over the identical window. The system's product is the drawdown column and
the current stance (flat during the 2026 bear phase), not out-compounding a metal that
tripled. Idle cash (~2/3 of the time) can earn T-bill yield on top.

Monte Carlo (5,000 bootstrap paths): P(losing decade) ≈ 4.9%, 95th-percentile worst
drawdown −8.6% for the portfolio.

## Honesty notes (read before believing any backtest)

- Signals on close, fills next open; stops checked against daily high/low with the
  stop assumed to fill before the target on ambiguous bars; gaps fill at the open.
- 3 bps/side costs; Sharpe vs rf=0.
- Optimized configs were re-validated on 2012–2016 (a gold bear market outside the
  tuning window). Small-sample sleeves (squeeze: 29 trades) have wide uncertainty —
  trust the Monte Carlo bands, not point estimates.
- Daily bars cannot model intraday stop slippage or overnight gap risk beyond the
  gap-fill rule. Real spreads on retail XAUUSD CFDs are often worse than modeled.
- **This is an educational research tool, not financial advice. Backtested and
  hypothetical performance does not guarantee future results. Leveraged gold trading
  can lose more than your deposit.**

## Updating with fresh data

Data snapshots live in `data/*.csv`. Refresh them from any OHLCV source (keep the same
column layout), then re-run the two commands above — every table, chart, setup and
regime call recomputes from the new data.
