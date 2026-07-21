"""Generate conditional trade setups from the latest data.

Setups are level-based and conditional ("if price does X"), never
predictions. Every number is derived from current ATR, swing structure,
moving averages, and the live quote.
"""
import numpy as np
import pandas as pd

from . import indicators as ta


def _swings(df: pd.DataFrame, lookback: int = 60, wing: int = 5):
    """Simple swing highs/lows: local extremes with `wing` bars on each side."""
    win = df.tail(lookback + 2 * wing)
    highs, lows = [], []
    h, l = win["high"].values, win["low"].values
    for i in range(wing, len(win) - wing):
        if h[i] == max(h[i - wing:i + wing + 1]):
            highs.append(float(h[i]))
        if l[i] == min(l[i - wing:i + wing + 1]):
            lows.append(float(l[i]))
    return sorted(set(round(x, 1) for x in highs)), sorted(set(round(x, 1) for x in lows))


def generate_setups(df: pd.DataFrame, regime: dict, risk_capital: float = 10_000.0) -> list[dict]:
    atr = float(ta.atr(df, 14).iloc[-1])
    close = float(df["close"].iloc[-1])
    sma50 = float(ta.sma(df["close"], 50).iloc[-1])
    sma200 = float(ta.sma(df["close"], 200).iloc[-1])
    hi20 = float(df["high"].tail(20).max())
    lo20 = float(df["low"].tail(20).min())
    swing_highs, swing_lows = _swings(df)
    res_above = min([s for s in swing_highs if s > close], default=hi20)
    sup_below = max([s for s in swing_lows if s < close], default=lo20)

    bearish = regime["trend"] == "bear"

    def build(name, direction, trigger, entry, stop, target, logic, checklist):
        risk = abs(entry - stop)
        reward = abs(target - entry)
        rr = round(reward / risk, 2) if risk > 0 else None
        oz_1pct = round(risk_capital * 0.01 / risk, 3) if risk > 0 else None
        return dict(
            name=name, direction=direction, trigger=trigger,
            entry=round(entry, 1), stop=round(stop, 1), target=round(target, 1),
            rr=rr, size_oz_at_1pct_risk=oz_1pct,
            risk_usd=round(risk_capital * 0.01, 0), logic=logic, checklist=checklist,
        )

    setups = []

    if bearish:
        # 1. trend continuation short on breakdown
        entry = lo20 - 0.1 * atr
        setups.append(build(
            "Trend-continuation breakdown", "short",
            f"Sell stop if price breaks below the 20-day low ({lo20:,.0f})",
            entry, entry + 2.0 * atr, entry - 3.0 * atr,
            "Price is below both the 50/200-day averages with the 50 below the 200 "
            "— the dominant daily trend is down. A close below the 20-day low "
            "continues that trend; risk is capped above the breakdown level.",
            ["No entry if price first reclaims the 50-day average",
             "Skip within 24h of FOMC/CPI releases",
             "Cancel order if untriggered after 10 sessions"],
        ))
        # 2. mean-reversion long only at deep support
        entry = sup_below + 0.2 * atr
        setups.append(build(
            "Oversold bounce at major support", "long",
            f"Buy limit near tested support at {sup_below:,.0f} only if daily RSI(14) < 30 at the touch",
            entry, sup_below - 1.2 * atr, entry + 2.2 * atr,
            "Counter-trend, so it demands both a level that has already held "
            "and an oversold reading. Tight risk under the level, take profit "
            "before the trend resumes — do not marry the bounce.",
            ["Only valid with RSI(14) < 30 on the signal day",
             "Half normal size — counter-trend trades get half risk",
             "Exit immediately on a daily close below support"],
        ))
        # 3. trend-resumption short on pullback into resistance
        entry = min(res_above, sma50)
        setups.append(build(
            "Pullback-to-resistance fade", "short",
            f"Sell limit on a rally into {entry:,.0f} (nearest swing resistance / 50-day area)",
            entry, entry + 1.6 * atr, entry - 2.8 * atr,
            "In a downtrend, rallies into prior support-turned-resistance and the "
            "declining 50-day average tend to stall. Entering on the rally gives a "
            "tighter stop and better reward-to-risk than chasing weakness.",
            ["Confirm with a daily bearish close at the level before entry",
             "Invalid if price closes 2 consecutive days above the 50-day average",
             "Trail stop to breakeven after +1.5x ATR moves in favor"],
        ))
    else:
        entry = hi20 + 0.1 * atr
        setups.append(build(
            "Trend-continuation breakout", "long",
            f"Buy stop above the 20-day high ({hi20:,.0f})",
            entry, entry - 2.0 * atr, entry + 3.0 * atr,
            "With price above the major averages the path of least resistance is "
            "up; a 20-day-high breakout rejoins the trend with defined risk.",
            ["Volume on breakout day should exceed its 20-day average",
             "Skip within 24h of FOMC/CPI releases",
             "Cancel order if untriggered after 10 sessions"],
        ))
        entry = max(sup_below, sma50)
        setups.append(build(
            "Buy-the-dip at rising 50-day", "long",
            f"Buy limit on a pullback into {entry:,.0f} (50-day average / swing support)",
            entry, entry - 1.6 * atr, entry + 2.8 * atr,
            "Pullbacks to the rising 50-day average in an uptrend historically "
            "offer better entries than breakouts (see pullback strategy stats).",
            ["Require RSI(3) < 25 on the entry day",
             "Invalid if price closes below the 200-day average",
             "Trail stop after +1.5x ATR"],
        ))
        entry = res_above + 0.1 * atr
        setups.append(build(
            "Range-top breakout", "long",
            f"Buy stop above swing resistance at {res_above:,.0f}",
            entry, entry - 2.0 * atr, entry + 4.0 * atr,
            "Clearing a tested swing high forces short covering and triggers "
            "breakout systems; 2:1 reward-to-risk with ATR-defined stop.",
            ["Only if Bollinger bandwidth is in its lowest quartile (squeeze)",
             "Volume confirmation required",
             "Time-stop after 20 sessions"],
        ))

    for s in setups:
        s["context"] = dict(close=round(close, 1), atr14=round(atr, 1),
                            sma50=round(sma50, 1), sma200=round(sma200, 1),
                            high20=round(hi20, 1), low20=round(lo20, 1))
    return setups
