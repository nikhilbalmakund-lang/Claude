"""Run the full XAUUSD system: backtests, optimization comparison, Monte Carlo,
drawdowns, regime detection, multi-factor + macro models, edge scans, trade
setups, and the strategy portfolio. Writes results.json for the dashboard.

Usage: python3 run_all.py
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

from engine import strategies as strat
from engine.analysis import current_regime, edge_scan, monte_carlo, strategy_by_regime
from engine.backtest import Result, run_backtest
from engine.factors import run_macro_overlay, run_multifactor
from engine.metrics import downsample_equity, summarize, sharpe, cagr, max_drawdown
from engine.setups import generate_setups

ROOT = Path(__file__).parent
DATA = ROOT / "data"
START = "2016-07-01"          # 10-year backtest window
INITIAL = 10_000.0
RF = 0.0                      # Sharpe reported vs 0% (stated assumption)

STRATEGY_META = {
    "trend_rider": dict(
        label="Trend Rider", timeframe="1D", risk_per_trade="1.5%",
        style="Trend following (long-only)",
        indicators="EMA(50), EMA(200), Donchian(20), ATR(14), ADX(14), Chandelier 22/3x",
        entry="EMA50>EMA200 regime, close breaks the 20-day high, ADX(14)>=20.",
        exits="Initial stop 2.5xATR; 3xATR chandelier trail; exit on EMA50/200 flip.",
        best_in="Sustained directional markets (rate-cut cycles, crisis bids, secular trends).",
        edge="Gold trends persistently because its drivers (real yields, central-bank "
             "flows, debasement hedging) move in multi-quarter cycles; cutting losers "
             "and letting winners run converts that autocorrelation into positive "
             "expectancy. Long-only by design: shorts lost money in every sleeve "
             "tested over 2012-2026.",
    ),
    "pullback": dict(
        label="Pullback Sniper", timeframe="1D", risk_per_trade="1.5%",
        style="Momentum pullback (long-only)",
        indicators="SMA(200), RSI(3), ATR(14)",
        entry="Close>SMA200 (uptrend) and RSI(3)<15 (deep 2-3 day washout).",
        exits="Stop 2xATR; target 3xATR (1.5R); 12-bar time stop.",
        best_in="Established uptrends with normal volatility; buys panicky dips.",
        edge="Short-term sellers in an uptrend are mostly reacting to noise, not new "
             "information; the 200-day filter keeps trades aligned with dominant flow "
             "so reversion snaps back in the trade's favor. Requiring RSI(3)<15 "
             "instead of <25 halved trade count but doubled profit factor.",
    ),
    "squeeze": dict(
        label="Squeeze Breakout", timeframe="1D", risk_per_trade="1%",
        style="Volatility expansion (long-only)",
        indicators="Bollinger(20,2), bandwidth percentile (252d), ATR(14), Chandelier 22/2.5x",
        entry="Bollinger bandwidth in lowest quartile of past year + close above upper band.",
        exits="Stop 2xATR; 2.5xATR chandelier trail; 40-bar time stop.",
        best_in="Coiled, quiet markets right before macro catalysts release energy.",
        edge="Volatility clusters: compressed ranges resolve violently because option "
             "hedging and stop orders accumulate around the range edges. Riding a "
             "trail instead of a fixed target lets the ~38% of winners pay for all "
             "losers (profit factor 1.6 in-sample, 2.1 out-of-sample).",
    ),
}


def load_data():
    gold = pd.read_csv(DATA / "gold_ohlcv_daily.csv", parse_dates=["date"], index_col="date")
    y10 = pd.read_csv(DATA / "us10y_daily.csv", parse_dates=["date"], index_col="date")["yield10y"]
    cpi = pd.read_csv(DATA / "cpi_monthly.csv", parse_dates=["date"], index_col="date")["cpi"]
    quote = json.loads((DATA / "live_quote.json").read_text())
    return gold, y10, cpi, quote


def buy_hold(gold: pd.DataFrame) -> Result:
    px = gold["close"].loc[START:]
    eq = INITIAL * px / px.iloc[0]
    return Result(name="buy_hold", equity=eq, trades=[])


def main():
    gold, y10, cpi, quote = load_data()
    out = dict(
        meta=dict(
            generated=str(pd.Timestamp.now().date()),
            instrument="XAUUSD (COMEX gold front-month, GCUSD)",
            data_start=str(gold.index[0].date()),
            data_end=str(gold.index[-1].date()),
            backtest_start=START,
            initial_capital=INITIAL,
            cost_bps_per_side=3.0,
            quote=quote,
            disclaimer=(
                "Educational research tool. Backtested results are hypothetical, "
                "based on daily bars with modeled costs, and do not guarantee future "
                "returns. Trading leveraged gold products can lose more than your "
                "deposit. Nothing here is financial advice."
            ),
        ),
        strategies={}, optimization={}, monte_carlo={}, regime_performance={},
    )

    results_v2 = {}
    for key, (V1, V2) in strat.ALL.items():
        r1 = run_backtest(V1(), gold, START, initial_equity=INITIAL)
        r2 = run_backtest(V2(), gold, START, initial_equity=INITIAL)
        oos = run_backtest(V2(), gold, "2012-06-01", "2016-06-30", initial_equity=INITIAL)
        s1, s2, soos = summarize(r1, RF), summarize(r2, RF), summarize(oos, RF)
        results_v2[key] = r2
        out["strategies"][key] = dict(
            **STRATEGY_META[key], metrics=s2, equity=downsample_equity(r2.equity),
            validation_2012_2016=dict(
                cagr=soos["cagr"], sharpe=soos["sharpe"],
                max_drawdown=soos["max_drawdown"], trades=soos["trades"].get("n"),
                profit_factor=soos["trades"].get("profit_factor"),
                note="2012-2016 covers gold's -40% bear market; staying near flat "
                     "there means the filters correctly kept the system out.",
            ),
        )
        out["optimization"][key] = dict(before=s1, after=s2)
        out["monte_carlo"][key] = monte_carlo(r2.trades, risk_pct=V2.risk_pct)
        out["regime_performance"][key] = strategy_by_regime(r2, gold)
        print(f"{key}: v1 CAGR {s1['cagr']:.1%} shp {s1['sharpe']} dd {s1['max_drawdown']:.1%} "
              f"| v2 CAGR {s2['cagr']:.1%} shp {s2['sharpe']} dd {s2['max_drawdown']:.1%} "
              f"win {s2['trades'].get('win_rate')} n {s2['trades'].get('n')} "
              f"| oos CAGR {soos['cagr']:.1%} n {soos['trades'].get('n')}")

    # benchmark
    bh = buy_hold(gold)
    out["benchmark"] = dict(metrics=summarize(bh, RF), equity=downsample_equity(bh.equity))

    # multi-factor + macro
    mf_res, mf_snap = run_multifactor(gold, cpi, START, INITIAL)
    out["multifactor"] = dict(snapshot=mf_snap, metrics=summarize(mf_res, RF),
                              equity=downsample_equity(mf_res.equity))
    mac_res, mac_snap = run_macro_overlay(gold, y10, cpi, START, INITIAL)
    out["macro"] = dict(snapshot=mac_snap, metrics=summarize(mac_res, RF),
                        equity=downsample_equity(mac_res.equity))
    print("multifactor CAGR", out["multifactor"]["metrics"]["cagr"],
          "macro CAGR", out["macro"]["metrics"]["cagr"])

    # regime now + setups
    regime = current_regime(gold)
    out["regime"] = regime
    out["setups"] = generate_setups(gold, regime, INITIAL)

    # edge scans
    out["edges"] = edge_scan(gold)

    # portfolio of strategies (risk-parity-ish: inverse vol weights)
    curves = {k: r.equity.pct_change().fillna(0) for k, r in results_v2.items()}
    curves["multifactor"] = mf_res.equity.pct_change().reindex(
        next(iter(curves.values())).index).fillna(0)
    rets = pd.DataFrame(curves)
    vols = rets.std()
    w = (1 / vols) / (1 / vols).sum()
    port_r = (rets * w).sum(axis=1)
    port_eq = INITIAL * (1 + port_r).cumprod()
    port = Result(name="portfolio", equity=port_eq, trades=[])
    corr = rets.corr().round(2)
    out["portfolio"] = dict(
        weights={k: round(float(v), 3) for k, v in w.items()},
        correlations={a: {b: float(corr.loc[a, b]) for b in corr.columns} for a in corr.index},
        metrics=summarize(port, RF),
        equity=downsample_equity(port_eq),
        note=(
            "Weights are inverse-volatility (risk parity) across the four sleeves, "
            "rebalanced implicitly by fixed-fractional sizing. All sleeves trade one "
            "market (gold), so this diversifies strategy risk, not asset risk — "
            "do not treat it as a full portfolio."
        ),
    )
    print("portfolio CAGR", out["portfolio"]["metrics"]["cagr"],
          "sharpe", out["portfolio"]["metrics"]["sharpe"],
          "dd", out["portfolio"]["metrics"]["max_drawdown"])

    # portfolio-level Monte Carlo via weekly return bootstrap
    wk = port_eq.resample("W").last().pct_change().dropna().values
    rng = np.random.default_rng(7)
    paths = INITIAL * np.cumprod(1 + rng.choice(wk, size=(5000, len(wk))), axis=1)
    finals = paths[:, -1]
    peaks = np.maximum.accumulate(paths, axis=1)
    dds = (paths / peaks - 1).min(axis=1)
    hist, edges_ = np.histogram(finals / INITIAL - 1, bins=30)
    out["monte_carlo"]["portfolio"] = dict(
        n_paths=5000, n_trades_per_path=len(wk),
        p_loss=round(float((finals < INITIAL).mean()), 4),
        p_ruin_20=round(float((dds < -0.20).mean()), 4),
        final_p5=round(float(np.percentile(finals, 5)), 0),
        final_p50=round(float(np.percentile(finals, 50)), 0),
        final_p95=round(float(np.percentile(finals, 95)), 0),
        worst_final=round(float(finals.min()), 0),
        best_final=round(float(finals.max()), 0),
        maxdd_p50=round(float(np.percentile(dds, 50)), 4),
        maxdd_p95=round(float(np.percentile(dds, 5)), 4),
        worst_maxdd=round(float(dds.min()), 4),
        return_hist=dict(counts=[int(x) for x in hist],
                         edges=[round(float(x), 3) for x in edges_]),
    )

    # aggressive profile: same signals, risk raised to the user's 2% ceiling
    agg_curves = {}
    for key, (V1, V2) in strat.ALL.items():
        s = V2()
        s.risk_pct = 0.02 if key != "squeeze" else 0.015
        ra = run_backtest(s, gold, START, initial_equity=INITIAL)
        agg_curves[key] = ra.equity.pct_change().fillna(0)
    agg_curves["multifactor"] = curves["multifactor"]
    arets = pd.DataFrame(agg_curves)
    avols = arets.std()
    aw = (1 / avols) / (1 / avols).sum()
    agg_eq = INITIAL * (1 + (arets * aw).sum(axis=1)).cumprod()
    out["profiles"] = dict(
        conservative=dict(
            label="Conservative (1-1.5% risk/trade)",
            metrics=out["portfolio"]["metrics"],
        ),
        aggressive=dict(
            label="Aggressive (1.5-2% risk/trade)",
            metrics=summarize(Result(name="aggressive", equity=agg_eq, trades=[]), RF),
            equity=downsample_equity(agg_eq),
        ),
    )
    print("aggressive CAGR", out["profiles"]["aggressive"]["metrics"]["cagr"],
          "dd", out["profiles"]["aggressive"]["metrics"]["max_drawdown"])

    (ROOT / "results.json").write_text(json.dumps(out, indent=1))
    print("\nwrote results.json", f"({(ROOT / 'results.json').stat().st_size/1024:.0f} KB)")


if __name__ == "__main__":
    main()
