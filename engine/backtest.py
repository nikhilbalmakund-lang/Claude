"""Event-driven daily backtester for XAUUSD strategies.

Execution model (conservative, no lookahead):
- Signals are computed on the close of day t; entries fill at the open of day t+1.
- Stops/targets are checked against each day's high/low. If a bar touches both
  the stop and the target, the STOP is assumed to fill first (worst case).
- If price gaps through a stop/target at the open, the fill is at the open.
- Rule-based exits (regime flip, time stop) fill at the next day's open.
- Costs: `cost_bps` per side of traded notional (spread + slippage).

Position sizing: fixed-fractional risk. Ounces = (equity * risk_pct) / stop
distance, capped so notional <= leverage_cap * equity.
"""
from dataclasses import dataclass, field
import numpy as np
import pandas as pd


@dataclass
class Trade:
    direction: str
    entry_date: pd.Timestamp
    entry: float
    size: float
    stop: float
    target: float | None
    exit_date: pd.Timestamp | None = None
    exit: float | None = None
    reason: str = ""
    bars: int = 0
    pnl: float = 0.0
    r_multiple: float = 0.0

    @property
    def risk_per_oz(self) -> float:
        return abs(self.entry - self.stop)


@dataclass
class Result:
    name: str
    equity: pd.Series = field(default_factory=pd.Series)
    trades: list = field(default_factory=list)

    @property
    def daily_returns(self) -> pd.Series:
        return self.equity.pct_change().fillna(0.0)


class Strategy:
    """Subclass and override. All row access is to the signal bar (t-1)."""

    name = "base"
    risk_pct = 0.01
    max_bars = None  # time stop

    def prepare(self, df: pd.DataFrame) -> pd.DataFrame:
        return df

    def entry_signal(self, row: pd.Series) -> str | None:
        return None

    def initial_stop(self, direction: str, entry: float, row: pd.Series) -> float:
        raise NotImplementedError

    def initial_target(self, direction: str, entry: float, row: pd.Series) -> float | None:
        return None

    def trail_stop(self, trade: Trade, row: pd.Series) -> float:
        return trade.stop

    def exit_signal(self, trade: Trade, row: pd.Series) -> bool:
        return False


def run_backtest(
    strategy: Strategy,
    df: pd.DataFrame,
    start: str,
    end: str | None = None,
    initial_equity: float = 10_000.0,
    cost_bps: float = 3.0,
    leverage_cap: float = 5.0,
) -> Result:
    data = strategy.prepare(df.copy())
    window = data.loc[start:end] if end else data.loc[start:]
    idx = window.index

    equity = initial_equity
    curve = pd.Series(np.nan, index=idx, dtype=float)
    open_trade: Trade | None = None
    trades: list[Trade] = []
    cost = cost_bps / 10_000.0

    for i in range(1, len(idx)):
        today = idx[i]
        sig_row = window.iloc[i - 1]  # information as of yesterday's close
        o, h, l, c = window.loc[today, ["open", "high", "low", "close"]]

        if open_trade is not None:
            t = open_trade
            t.bars += 1
            exit_px, reason = None, None
            if t.direction == "long":
                if o <= t.stop:
                    exit_px, reason = o, "stop_gap"
                elif l <= t.stop:
                    exit_px, reason = t.stop, "stop"
                elif t.target is not None and o >= t.target:
                    exit_px, reason = o, "target_gap"
                elif t.target is not None and h >= t.target:
                    exit_px, reason = t.target, "target"
            else:
                if o >= t.stop:
                    exit_px, reason = o, "stop_gap"
                elif h >= t.stop:
                    exit_px, reason = t.stop, "stop"
                elif t.target is not None and o <= t.target:
                    exit_px, reason = o, "target_gap"
                elif t.target is not None and l <= t.target:
                    exit_px, reason = t.target, "target"

            # rule exits decided on yesterday's close fill at today's open
            if exit_px is None and (
                strategy.exit_signal(t, sig_row)
                or (strategy.max_bars is not None and t.bars >= strategy.max_bars)
            ):
                exit_px, reason = o, "rule"

            if exit_px is not None:
                sign = 1 if t.direction == "long" else -1
                gross = sign * (exit_px - t.entry) * t.size
                fees = cost * t.size * (t.entry + exit_px)
                t.exit_date, t.exit, t.reason = today, float(exit_px), reason
                t.pnl = gross - fees
                t.r_multiple = t.pnl / (t.risk_per_oz * t.size)
                equity += t.pnl
                trades.append(t)
                open_trade = None
            else:
                t.stop = strategy.trail_stop(t, sig_row)

        if open_trade is None:
            direction = strategy.entry_signal(sig_row)
            if direction is not None:
                entry = float(o)
                stop = float(strategy.initial_stop(direction, entry, sig_row))
                dist = abs(entry - stop)
                if dist > 1e-9 and equity > 0:
                    size = equity * strategy.risk_pct / dist
                    size = min(size, leverage_cap * equity / entry)
                    target = strategy.initial_target(direction, entry, sig_row)
                    open_trade = Trade(
                        direction=direction,
                        entry_date=today,
                        entry=entry,
                        size=size,
                        stop=stop,
                        target=float(target) if target is not None else None,
                    )

        # mark to market
        mtm = equity
        if open_trade is not None:
            sign = 1 if open_trade.direction == "long" else -1
            mtm += sign * (c - open_trade.entry) * open_trade.size
        curve.loc[today] = mtm

    curve.iloc[0] = initial_equity
    return Result(name=strategy.name, equity=curve.ffill(), trades=trades)
