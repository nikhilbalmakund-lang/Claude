"""Monte Carlo simulation, market-regime detection, and edge/anomaly scans."""
import numpy as np
import pandas as pd

from . import indicators as ta


# ------------------------------------------------------------- Monte Carlo

def monte_carlo(trades: list, n_paths: int = 5000, initial: float = 10_000.0,
                risk_pct: float = 0.01, seed: int = 42) -> dict:
    """Bootstrap the observed trade R-multiples.

    Each simulated path re-draws the same number of trades with replacement
    and compounds equity with fixed-fractional sizing (risk_pct per trade).
    """
    rs = np.array([t.r_multiple for t in trades])
    if len(rs) < 10:
        return dict(error="not enough trades")
    rng = np.random.default_rng(seed)
    n = len(rs)
    draws = rng.choice(rs, size=(n_paths, n), replace=True)
    growth = 1 + risk_pct * draws
    growth = np.clip(growth, 0.01, None)
    paths = initial * np.cumprod(growth, axis=1)
    finals = paths[:, -1]
    peaks = np.maximum.accumulate(paths, axis=1)
    max_dds = ((paths / peaks) - 1).min(axis=1)
    hist, edges = np.histogram(finals / initial - 1, bins=30)
    return dict(
        n_paths=n_paths,
        n_trades_per_path=int(n),
        p_loss=round(float((finals < initial).mean()), 4),
        p_ruin_20=round(float((max_dds < -0.20).mean()), 4),
        final_p5=round(float(np.percentile(finals, 5)), 0),
        final_p25=round(float(np.percentile(finals, 25)), 0),
        final_p50=round(float(np.percentile(finals, 50)), 0),
        final_p75=round(float(np.percentile(finals, 75)), 0),
        final_p95=round(float(np.percentile(finals, 95)), 0),
        worst_final=round(float(finals.min()), 0),
        best_final=round(float(finals.max()), 0),
        maxdd_p50=round(float(np.percentile(max_dds, 50)), 4),
        maxdd_p95=round(float(np.percentile(max_dds, 5)), 4),  # 5th pct = worse tail
        worst_maxdd=round(float(max_dds.min()), 4),
        return_hist=dict(
            counts=[int(x) for x in hist],
            edges=[round(float(x), 3) for x in edges],
        ),
    )


# ------------------------------------------------------- regime detection

def label_regimes(df: pd.DataFrame) -> pd.DataFrame:
    """Daily trend and volatility regime labels used for conditioning."""
    out = df.copy()
    out["sma50"] = ta.sma(out["close"], 50)
    out["sma200"] = ta.sma(out["close"], 200)
    out["slope50"] = out["sma50"].pct_change(20)
    out["atr_pct"] = ta.atr(out, 14) / out["close"]
    out["vol_rank"] = ta.pct_rank(out["atr_pct"], 252 * 3)

    def trend_of(r):
        if np.isnan(r["sma200"]):
            return "na"
        if r["close"] > r["sma200"] and r["sma50"] > r["sma200"] and r["slope50"] > 0:
            return "bull"
        if r["close"] < r["sma200"] and r["sma50"] < r["sma200"] and r["slope50"] < 0:
            return "bear"
        return "sideways"

    out["trend_regime"] = out.apply(trend_of, axis=1)
    out["vol_regime"] = pd.cut(
        out["vol_rank"], [0, 1 / 3, 2 / 3, 1.01], labels=["low", "normal", "high"]
    )
    return out


def current_regime(df: pd.DataFrame) -> dict:
    lab = label_regimes(df)
    r = lab.iloc[-1]
    close = float(r["close"])
    hi52 = float(df["high"].rolling(252).max().iloc[-1])
    lo52 = float(df["low"].rolling(252).min().iloc[-1])
    vol20 = float(df["volume"].rolling(20).mean().iloc[-1])
    vol252 = float(df["volume"].rolling(252).mean().iloc[-1])
    ret_1m = float(df["close"].pct_change(21).iloc[-1])
    ret_3m = float(df["close"].pct_change(63).iloc[-1])
    ret_12m = float(df["close"].pct_change(252).iloc[-1])
    rsi14 = float(ta.rsi(df["close"], 14).iloc[-1])
    return dict(
        as_of=str(df.index[-1].date()),
        close=round(close, 1),
        trend=str(r["trend_regime"]),
        sma50=round(float(r["sma50"]), 1),
        sma200=round(float(r["sma200"]), 1),
        pct_vs_sma200=round(close / float(r["sma200"]) - 1, 4),
        dist_from_52w_high=round(close / hi52 - 1, 4),
        dist_from_52w_low=round(close / lo52 - 1, 4),
        atr_pct=round(float(r["atr_pct"]), 4),
        vol_regime=str(r["vol_regime"]),
        vol_percentile_3y=round(float(r["vol_rank"]), 3),
        volume_20d_vs_1y=round(vol20 / vol252 - 1, 3),
        ret_1m=round(ret_1m, 4),
        ret_3m=round(ret_3m, 4),
        ret_12m=round(ret_12m, 4),
        rsi14=round(rsi14, 1),
    )


def strategy_by_regime(result, df: pd.DataFrame) -> dict:
    """Annualized strategy return conditioned on the market's trend regime."""
    lab = label_regimes(df)["trend_regime"]
    rets = result.daily_returns
    lab = lab.reindex(rets.index)
    out = {}
    for regime in ["bull", "bear", "sideways"]:
        sel = rets[lab == regime]
        if len(sel) > 20:
            out[regime] = dict(
                ann_return=round(float(sel.mean() * 252), 4),
                sharpe=round(float(sel.mean() / sel.std() * np.sqrt(252)), 2)
                if sel.std() > 0 else 0.0,
                days=int(len(sel)),
            )
    return out


# ------------------------------------------------------------ edge scans

def edge_scan(df: pd.DataFrame) -> dict:
    """Test a set of behavioral/structural patterns on the actual data.

    Every stat is computed from the sample; t-stats reported so weak effects
    are visible as weak. No claim is made beyond what the data shows.
    """
    r = df["close"].pct_change().dropna()

    def tstat(x):
        x = x.dropna()
        return float(x.mean() / (x.std() / np.sqrt(len(x)))) if len(x) > 2 and x.std() > 0 else 0.0

    # 1. day-of-week
    dow = {}
    for d, name in enumerate(["Mon", "Tue", "Wed", "Thu", "Fri"]):
        sel = r[r.index.dayofweek == d]
        dow[name] = dict(mean_bps=round(float(sel.mean()) * 1e4, 2), t=round(tstat(sel), 2),
                         n=int(len(sel)))

    # 2. turn of month: last 2 + first 3 trading days
    df2 = df.copy()
    df2["ym"] = df2.index.to_period("M")
    pos = df2.groupby("ym").cumcount()
    cnt = df2.groupby("ym")["close"].transform("size")
    tom_mask = (pos < 3) | (pos >= cnt - 2)
    tom, rest = r[tom_mask.reindex(r.index).fillna(False)], r[~tom_mask.reindex(r.index).fillna(False)]
    turn_of_month = dict(
        tom_mean_bps=round(float(tom.mean()) * 1e4, 2), tom_t=round(tstat(tom), 2),
        rest_mean_bps=round(float(rest.mean()) * 1e4, 2), rest_t=round(tstat(rest), 2),
    )

    # 3. post-shock reversion: day after a <-2 sigma down day
    sigma = r.rolling(63).std()
    shock = (r < -2 * sigma).reindex(df.index, fill_value=False)
    fwd1 = r.reindex(df.index).shift(-1)[shock].dropna()
    fwd5 = df["close"].pct_change(5).shift(-5)[shock].dropna()
    post_shock = dict(
        n=int(shock.sum()),
        next_day_bps=round(float(fwd1.mean()) * 1e4, 2), next_day_t=round(tstat(fwd1), 2),
        next_5d_bps=round(float(fwd5.mean()) * 1e4, 2), next_5d_t=round(tstat(fwd5), 2),
        next_day_win=round(float((fwd1 > 0).mean()), 3),
    )

    # 4. short-term autocorrelation
    autocorr = {f"lag{k}": round(float(r.autocorr(k)), 3) for k in range(1, 6)}

    # 5. 12-1 momentum monthly IC (does last year's direction persist?)
    m = df["close"].resample("ME").last()
    mom = m.pct_change(12).shift(1)
    fwd = m.pct_change().shift(-0)
    aligned = pd.concat([mom, fwd], axis=1).dropna()
    mom_ic = round(float(aligned.corr().iloc[0, 1]), 3) if len(aligned) > 24 else None

    return dict(day_of_week=dow, turn_of_month=turn_of_month, post_shock=post_shock,
                autocorrelation=autocorr, momentum_12_1_monthly_ic=mom_ic)
