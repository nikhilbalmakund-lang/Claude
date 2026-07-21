"""Multi-factor model (momentum / trend / value / volatility) and the
macro real-yield overlay. Both rebalance monthly and are backtested on the
same daily gold series as the technical strategies."""
import numpy as np
import pandas as pd

from . import indicators as ta
from .backtest import Result


FACTOR_WEIGHTS = {"momentum": 0.30, "trend": 0.30, "value": 0.20, "volatility": 0.20}


def _zscore(s: pd.Series, window: int) -> pd.Series:
    mu = s.rolling(window).mean()
    sd = s.rolling(window).std()
    return ((s - mu) / sd).clip(-2, 2)


def factor_frame(df: pd.DataFrame, cpi: pd.Series) -> pd.DataFrame:
    """Daily frame of factor scores in [-1, 1] plus the vol-target scalar."""
    out = pd.DataFrame(index=df.index)
    close = df["close"]

    # momentum: 12-1 month return squashed to [-1, 1]
    mom = close.pct_change(252) - close.pct_change(21)
    out["momentum"] = np.tanh(mom / 0.15).fillna(0)

    # trend: price vs SMA200 and SMA50 vs SMA200
    sma50, sma200 = ta.sma(close, 50), ta.sma(close, 200)
    out["trend"] = ((np.sign(close - sma200) + np.sign(sma50 - sma200)) / 2).fillna(0)

    # value: real (CPI-deflated) price vs its 3y mean; expensive => negative
    cpi_d = cpi.reindex(df.index).ffill()
    real = close / cpi_d
    out["value"] = (-_zscore(real / real.rolling(756).mean() - 1, 756) / 2).fillna(0)

    # volatility: vol-target scalar (15% target / realized), capped
    rv = ta.realized_vol(close, 20)
    out["vol_scalar"] = (0.15 / rv).clip(0.25, 1.5)
    return out


def run_multifactor(df: pd.DataFrame, cpi: pd.Series, start: str,
                    initial: float = 10_000.0, cost_bps: float = 3.0) -> tuple[Result, dict]:
    f = factor_frame(df, cpi)
    w = FACTOR_WEIGHTS
    core = (w["momentum"] * f["momentum"] + w["trend"] * f["trend"]
            + w["value"] * f["value"]) / (w["momentum"] + w["trend"] + w["value"])
    position = (core.clip(-1, 1) * f["vol_scalar"]).clip(-1.25, 1.25)

    # rebalance on the last trading day of each month, hold intra-month
    month_end = position.groupby(position.index.to_period("M")).tail(1)
    held = month_end.reindex(df.index).ffill().shift()  # applied from next day

    r = df["close"].pct_change().fillna(0)
    strat_r = held * r - (held.diff().abs().fillna(0)) * cost_bps / 10_000
    strat_r = strat_r.loc[start:]
    equity = initial * (1 + strat_r).cumprod()
    equity.index.name = "date"

    latest = f.iloc[-1]
    snapshot = dict(
        as_of=str(f.index[-1].date()),
        scores=dict(momentum=round(float(latest["momentum"]), 3),
                    trend=round(float(latest["trend"]), 3),
                    value=round(float(latest["value"]), 3),
                    vol_scalar=round(float(latest["vol_scalar"]), 3)),
        weights=w,
        target_position=round(float(position.iloc[-1]), 3),
    )
    return Result(name="multifactor", equity=equity, trades=[]), snapshot


# ------------------------------------------------------------- macro model

def macro_series(y10: pd.Series, cpi: pd.Series) -> pd.DataFrame:
    """Monthly real-yield frame: nominal 10y minus CPI YoY inflation."""
    infl = (cpi / cpi.shift(12) - 1) * 100
    m = pd.DataFrame({
        "y10": y10.resample("ME").last(),
        "infl_yoy": infl.resample("ME").last().ffill(),
    }).dropna()
    m["real_yield"] = m["y10"] - m["infl_yoy"]
    m["real_yield_chg_3m"] = m["real_yield"].diff(3)
    return m


def run_macro_overlay(df: pd.DataFrame, y10: pd.Series, cpi: pd.Series, start: str,
                      initial: float = 10_000.0) -> tuple[Result, dict]:
    """Long gold while the 3m change in the real 10y yield is negative
    (falling real rates lower the opportunity cost of holding gold);
    flat when real yields are rising. Signal lagged one month."""
    m = macro_series(y10, cpi)
    signal = (m["real_yield_chg_3m"] < 0).astype(float).shift()  # act next month

    # hold the monthly signal on the daily grid so risk metrics annualize correctly
    pos_daily = signal.reindex(df.index, method="ffill").fillna(0)
    strat_r = (pos_daily * df["close"].pct_change().fillna(0)).loc[start:]
    equity = initial * (1 + strat_r).cumprod()

    gold_m = df["close"].resample("ME").last().pct_change()
    gm = gold_m.reindex(m.index)
    corr = float(pd.concat([m["real_yield"].diff(), gm], axis=1).dropna().corr().iloc[0, 1])
    latest = m.iloc[-1]
    snapshot = dict(
        as_of=str(m.index[-1].date()),
        nominal_10y=round(float(latest["y10"]), 2),
        inflation_yoy=round(float(latest["infl_yoy"]), 2),
        real_yield=round(float(latest["real_yield"]), 2),
        real_yield_chg_3m=round(float(latest["real_yield_chg_3m"]), 2),
        signal_now="long" if latest["real_yield_chg_3m"] < 0 else "flat",
        corr_realyield_chg_vs_gold=round(corr, 3),
    )
    return Result(name="macro_overlay", equity=equity.dropna(), trades=[]), snapshot
