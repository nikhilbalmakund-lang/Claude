"""Performance and risk metrics from equity curves and trade lists."""
import numpy as np
import pandas as pd


def cagr(equity: pd.Series) -> float:
    years = (equity.index[-1] - equity.index[0]).days / 365.25
    if years <= 0 or equity.iloc[0] <= 0:
        return 0.0
    return (equity.iloc[-1] / equity.iloc[0]) ** (1 / years) - 1


def sharpe(equity: pd.Series, rf_annual: float = 0.0) -> float:
    r = equity.pct_change().dropna()
    if r.std() == 0:
        return 0.0
    excess = r - rf_annual / 252
    return float(excess.mean() / r.std() * np.sqrt(252))


def sortino(equity: pd.Series) -> float:
    r = equity.pct_change().dropna()
    downside = r[r < 0].std()
    if not downside or np.isnan(downside):
        return 0.0
    return float(r.mean() / downside * np.sqrt(252))


def drawdown_series(equity: pd.Series) -> pd.Series:
    peak = equity.cummax()
    return equity / peak - 1


def max_drawdown(equity: pd.Series) -> float:
    return float(drawdown_series(equity).min())


def drawdown_episodes(equity: pd.Series, min_depth: float = 0.02) -> list[dict]:
    """Peak -> trough -> recovery episodes deeper than min_depth."""
    dd = drawdown_series(equity)
    episodes = []
    in_dd = False
    peak_date = trough_date = None
    trough = 0.0
    for date, v in dd.items():
        if not in_dd and v < 0:
            in_dd, peak_date, trough, trough_date = True, date, v, date
        elif in_dd:
            if v < trough:
                trough, trough_date = v, date
            if v == 0:
                if trough <= -min_depth:
                    episodes.append(
                        dict(
                            peak=str(peak_date.date()),
                            trough=str(trough_date.date()),
                            recovered=str(date.date()),
                            depth=round(float(trough), 4),
                            days_down=(trough_date - peak_date).days,
                            days_recover=(date - trough_date).days,
                        )
                    )
                in_dd = False
    if in_dd and trough <= -min_depth:  # still underwater at end
        episodes.append(
            dict(
                peak=str(peak_date.date()),
                trough=str(trough_date.date()),
                recovered=None,
                depth=round(float(trough), 4),
                days_down=(trough_date - peak_date).days,
                days_recover=None,
            )
        )
    episodes.sort(key=lambda e: e["depth"])
    return episodes


def yearly_returns(equity: pd.Series) -> dict[str, float]:
    yearly = equity.resample("YE").last()
    prev = equity.iloc[0]
    out = {}
    for date, v in yearly.items():
        out[str(date.year)] = round(float(v / prev - 1), 4)
        prev = v
    return out


def trade_stats(trades: list) -> dict:
    if not trades:
        return dict(n=0)
    pnls = np.array([t.pnl for t in trades])
    rs = np.array([t.r_multiple for t in trades])
    wins, losses = pnls[pnls > 0], pnls[pnls <= 0]
    gross_win, gross_loss = wins.sum(), abs(losses.sum())
    return dict(
        n=len(trades),
        win_rate=round(float(len(wins) / len(trades)), 4),
        profit_factor=round(float(gross_win / gross_loss), 2) if gross_loss > 0 else None,
        avg_r=round(float(rs.mean()), 3),
        avg_win_r=round(float(rs[rs > 0].mean()), 3) if (rs > 0).any() else 0.0,
        avg_loss_r=round(float(rs[rs <= 0].mean()), 3) if (rs <= 0).any() else 0.0,
        best_r=round(float(rs.max()), 2),
        worst_r=round(float(rs.min()), 2),
        avg_bars=round(float(np.mean([t.bars for t in trades])), 1),
        long_share=round(float(np.mean([t.direction == "long" for t in trades])), 3),
    )


def summarize(result, rf_annual: float = 0.0) -> dict:
    eq = result.equity
    underwater = drawdown_series(eq)
    episodes = drawdown_episodes(eq)
    recoveries = [e["days_recover"] for e in episodes if e["days_recover"] is not None]
    return dict(
        start=str(eq.index[0].date()),
        end=str(eq.index[-1].date()),
        final_equity=round(float(eq.iloc[-1]), 2),
        total_return=round(float(eq.iloc[-1] / eq.iloc[0] - 1), 4),
        cagr=round(float(cagr(eq)), 4),
        sharpe=round(sharpe(eq, rf_annual), 2),
        sortino=round(sortino(eq), 2),
        max_drawdown=round(max_drawdown(eq), 4),
        avg_recovery_days=round(float(np.mean(recoveries)), 0) if recoveries else None,
        pct_time_underwater=round(float((underwater < -0.001).mean()), 3),
        exposure=round(float(sum(t.bars for t in result.trades) / max(len(eq), 1)), 3)
        if result.trades else None,
        yearly=yearly_returns(eq),
        trades=trade_stats(result.trades),
        top_drawdowns=episodes[:5],
    )


def downsample_equity(equity: pd.Series, freq: str = "W") -> list:
    ds = equity.resample(freq).last().dropna()
    return [[str(d.date()), round(float(v), 2)] for d, v in ds.items()]
