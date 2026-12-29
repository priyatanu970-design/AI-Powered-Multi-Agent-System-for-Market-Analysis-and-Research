import datetime
import logging
from typing import Dict, Any, List, Optional
import yfinance as yf
import pandas as pd
import numpy as np
from app.agents.base_agent import BaseAgent
from app.services.market_data import resolve_symbol, validate_and_clean_ohlcv, fetch_yahoo_chart_bundle

logger = logging.getLogger(__name__)

SECTOR_RISK_MAP = {
    "Technology": [
        "Rapid AI/technology obsolescence cycles and intense global talent competition.",
        "Enterprise IT budget cyclicality and foreign-exchange (USD/INR or FX) revenue sensitivity.",
    ],
    "Financial Services": [
        "Net Interest Margin (NIM) compression from central bank interest rate shifts.",
        "Credit quality, NPA/delinquency cycles, and strict RBI/SEC capital adequacy regulations.",
    ],
    "Energy": [
        "High exposure to global crude oil, gas, and refining margin volatility.",
        "Long-term energy transition, carbon policy, and windfall/regulatory tax risk.",
    ],
    "Healthcare": [
        "Strict regulatory approval and inspection risks (FDA/CDSCO compliance).",
        "Patent cliffs, generic pricing pressure, and R&D pipeline execution risk.",
    ],
    "Consumer Cyclical": [
        "Discretionary spending slowdown during inflationary or high-rate cycles.",
        "Raw material cost inflation and intense omnichannel margin competition.",
    ],
    "Consumer Defensive": [
        "Rural/urban volume demand sensitivity and agricultural commodity inflation.",
        "Private-label competition limiting aggressive price pass-through.",
    ],
    "Industrials": [
        "Capex cycle dependency, supply-chain bottlenecks, and project execution delays.",
        "Input metal/freight cost fluctuations impacting operating margins.",
    ],
    "Basic Materials": [
        "Global commodity price cycles and China/industrial demand swings.",
        "Environmental compliance, mining/plant permits, and energy cost sensitivity.",
    ],
    "Communication Services": [
        "High spectrum/infrastructure capex and intense ARPU pricing competition.",
        "Digital advertising cyclicality and content/data privacy regulation.",
    ],
    "Utilities": [
        "Regulated tariff caps, high debt-funded capex, and interest-rate sensitivity.",
        "Fuel supply disruptions and renewable grid transition costs.",
    ],
}


class RiskAnalysisAgent(BaseAgent):
    """
    Module 6: Risk Analysis Agent
    - Historical volatility analysis (daily & annualized)
    - Maximum drawdown calculation & drawdown underwater series
    - Financial & sector-related risk identification
    - Cross-agent conflict detection (Fundamental vs Technical vs News Sentiment)
    - Missing or outdated information audit
    - Volatility-calibrated Bull / Base / Bear alternative scenarios
    - Reliability evaluation, uncertainty & limitations
    """

    def __init__(self):
        super().__init__(name="Risk Analysis Agent")

    def _get_sector_risks(self, sector: Optional[str]) -> List[str]:
        if not sector or sector in ("Unknown", "N/A"):
            return ["Sector classification unavailable; broader equity market beta and macro risks apply."]
        for key, risks in SECTOR_RISK_MAP.items():
            if key.lower() in sector.lower() or sector.lower() in key.lower():
                return [f"{sector} Sector Risk: {r}" for r in risks]
        return [
            f"{sector} Sector Risk: Exposed to industry-specific demand cycles, input cost shifts, and regulatory changes."
        ]

    def analyze(
        self,
        ticker: str,
        market: str = "NSE",
        period: str = "1y",
        fundamental_data: Optional[Dict[str, Any]] = None,
        technical_data: Optional[Dict[str, Any]] = None,
        sentiment_data: Optional[Dict[str, Any]] = None,
        **kwargs,
    ) -> Dict[str, Any]:
        resolved = resolve_symbol(ticker, market)
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        now_str = now_dt.isoformat()

        period_map = {
            "1 month": "1mo", "1m": "1mo", "1mo": "1mo",
            "3 months": "3mo", "3m": "3mo", "3mo": "3mo",
            "6 months": "6mo", "6m": "6mo", "6mo": "6mo",
            "1 year": "1y", "1y": "1y",
            "5 years": "5y", "5y": "5y",
        }
        yf_period = period_map.get(str(period).lower().strip(), "1y")

        # Auto-populate peer agent outputs if called standalone so cross-agent checks are real
        if fundamental_data is None:
            try:
                from app.agents.fundamental_agent import FundamentalAnalysisAgent
                fundamental_data = FundamentalAnalysisAgent().analyze(ticker=ticker, market=market, period=period)
            except Exception as exc:
                logger.warning(f"RiskAgent could not fetch fundamental context for {ticker}: {exc}")
                fundamental_data = {}

        if technical_data is None:
            try:
                from app.agents.technical_agent import TechnicalAnalysisAgent
                technical_data = TechnicalAnalysisAgent().analyze(ticker=ticker, market=market, period=period)
            except Exception as exc:
                logger.warning(f"RiskAgent could not fetch technical context for {ticker}: {exc}")
                technical_data = {}

        if sentiment_data is None:
            try:
                from app.agents.news_agent import NewsSentimentAgent
                sentiment_data = NewsSentimentAgent().analyze(ticker=ticker, market=market, period=period)
            except Exception as exc:
                logger.warning(f"RiskAgent could not fetch sentiment context for {ticker}: {exc}")
                sentiment_data = {}

        identified_risks: List[str] = []
        financial_risks: List[str] = []
        missing_or_outdated_info: List[str] = []

        current_price: Optional[float] = None
        period_high = 0.0
        period_low = 0.0
        period_return = 0.0
        max_dd = 0.0
        daily_vol = 0.0
        ann_vol = 0.0
        risk_level = "MODERATE"
        drawdown_series: Dict[str, Any] = {}
        sector: Optional[str] = fundamental_data.get("sector") if fundamental_data else None
        beta: Optional[float] = None
        hist_len = 0

        try:
            yf_ticker = yf.Ticker(resolved)
            try:
                info = yf_ticker.info or {}
                if not sector:
                    sector = info.get("sector")
                raw_beta = info.get("beta")
                if raw_beta is not None:
                    beta = round(float(raw_beta), 2)
            except Exception:
                info = {}

            hist_raw, _ = fetch_yahoo_chart_bundle(resolved, period=yf_period)
            hist, val_summary = validate_and_clean_ohlcv(hist_raw)
            hist_len = len(hist)

            if isinstance(val_summary, dict):
                if val_summary.get("duplicates_removed", 0) > 0:
                    missing_or_outdated_info.append(
                        f"Duplicate Market Dates Cleaned: {val_summary['duplicates_removed']} duplicate candle(s) removed."
                    )
                if val_summary.get("missing_values_dropped", 0) > 0:
                    missing_or_outdated_info.append(
                        f"Missing OHLCV Rows Dropped: {val_summary['missing_values_dropped']} incomplete candle(s) excluded."
                    )
                if val_summary.get("inconsistent_rows_dropped", 0) > 0:
                    missing_or_outdated_info.append(
                        f"Inconsistent OHLCV Rows Dropped: {val_summary['inconsistent_rows_dropped']} invalid candle(s) excluded."
                    )

            if not hist.empty and len(hist) >= 5:
                close = hist["Close"].astype(float)
                high = hist["High"].astype(float)
                low = hist["Low"].astype(float)

                current_price = round(float(close.iloc[-1]), 2)
                start_price = round(float(close.iloc[0]), 2)
                period_high = round(float(high.max()), 2)
                period_low = round(float(low.min()), 2)
                period_return = round(((current_price - start_price) / (start_price if start_price else 1.0)) * 100, 2)

                # 1. Maximum Drawdown Calculation
                peak = close.cummax()
                drawdowns = ((close - peak) / peak) * 100.0
                max_dd = round(float(drawdowns.min()), 2)

                # 2. Historical Volatility (Daily & Annualized)
                daily_returns = close.pct_change().dropna()
                daily_vol = round(float(daily_returns.std() * 100), 2) if len(daily_returns) > 1 else 0.0
                ann_vol = round(float((daily_returns.std() * np.sqrt(252)) * 100), 2) if len(daily_returns) > 1 else 0.0

                # Rolling 20-day annualized volatility
                rolling_vol = (daily_returns.rolling(window=20).std() * np.sqrt(252) * 100).reindex(hist.index)

                drawdown_series = {
                    "dates": [d.strftime("%Y-%m-%d") for d in hist.index],
                    "close": [round(float(v), 2) for v in close.values],
                    "drawdown_pct": [round(float(v), 2) for v in drawdowns.values],
                    "rolling_vol_pct": [round(float(v), 2) if not np.isnan(v) else None for v in rolling_vol.values],
                }

                # Check if quote data is stale (> 5 days old)
                last_dt = hist.index[-1]
                if hasattr(last_dt, "to_pydatetime"):
                    last_py = last_dt.to_pydatetime()
                    if last_py.tzinfo is None:
                        last_py = last_py.replace(tzinfo=datetime.timezone.utc)
                    age_days = (now_dt - last_py).days
                    if age_days > 5:
                        missing_or_outdated_info.append(
                            f"Outdated Price Feed: Latest market candle is {age_days} days old ({last_py.strftime('%Y-%m-%d')})."
                        )
            else:
                missing_or_outdated_info.append(
                    f"Missing Historical Prices: Insufficient live OHLCV candles returned for {resolved} over {period}."
                )
        except Exception as net_err:
            logger.warning(f"Live historical feed error for {ticker}: {net_err}")
            missing_or_outdated_info.append(f"Live Market Feed Error: {str(net_err)}")

        # 3. Risk Level Classification
        abs_dd = abs(max_dd)
        if hist_len < 5:
            risk_level = "UNVERIFIED"
        elif abs_dd > 30 or ann_vol > 40 or (beta is not None and beta > 1.6):
            risk_level = "HIGH"
        elif abs_dd > 15 or ann_vol > 22 or (beta is not None and beta > 1.15):
            risk_level = "MODERATE"
        else:
            risk_level = "LOW"

        if hist_len >= 5:
            if abs_dd > 20:
                identified_risks.append(
                    f"Historical Drawdown Risk: Suffered a peak-to-trough decline of {max_dd}% in the selected period."
                )
            else:
                identified_risks.append(
                    f"Drawdown Profile: Maximum peak-to-trough pullback was {max_dd}% in the selected period."
                )

            if ann_vol > 30:
                identified_risks.append(
                    f"Elevated Volatility Risk: Annualized volatility of {ann_vol}% (daily {daily_vol}%) signals wide price swings."
                )
            else:
                identified_risks.append(
                    f"Volatility Profile: Annualized volatility of {ann_vol}% (daily {daily_vol}%) reflects moderate-to-steady swings."
                )

        if beta is not None:
            if beta > 1.3:
                identified_risks.append(f"High Market Sensitivity (Beta {beta}): Stock amplifies broader index swings.")
            elif beta < 0.7:
                identified_risks.append(f"Defensive Beta ({beta}): Lower sensitivity to broad market fluctuations.")

        # 4. Financial & Sector-Related Risks
        val = fundamental_data.get("valuation_ratios", {}) if fundamental_data else {}
        prof = fundamental_data.get("profitability_metrics", {}) if fundamental_data else {}
        bs = fundamental_data.get("balance_sheet_stability", {}) if fundamental_data else {}
        growth = fundamental_data.get("growth_performance", {}) if fundamental_data else {}

        pe = val.get("pe_ratio")
        if pe is not None and pe > 40:
            financial_risks.append(f"Valuation Compression Risk: Trailing P/E of {pe}x requires sustained high earnings growth.")

        de = bs.get("debt_to_equity")
        if de is not None and de > 100:
            financial_risks.append(f"Leverage Risk: Debt-to-Equity of {de}% increases interest-rate and refinancing sensitivity.")

        cr = bs.get("current_ratio")
        if cr is not None and cr < 1.0:
            financial_risks.append(f"Short-Term Liquidity Risk: Current Ratio of {cr}x is below 1.0x.")

        rev_g = growth.get("revenue_growth_yoy")
        if rev_g is not None and rev_g < 0:
            financial_risks.append(f"Top-Line Contraction Risk: YoY revenue growth is negative ({rev_g}%).")

        net_margin = prof.get("net_profit_margin")
        roe = prof.get("roe")
        if (net_margin is not None and net_margin < 5) or (roe is not None and roe < 8):
            financial_risks.append(
                f"Profitability Pressure: Net margin ({net_margin if net_margin is not None else 'N/A'}%) / ROE ({roe if roe is not None else 'N/A'}%) indicates thin capital returns."
            )

        if not financial_risks:
            financial_risks.append("No acute balance-sheet leverage or negative-margin distress flagged from available metrics.")

        sector_risks = self._get_sector_risks(sector)
        identified_risks.extend(financial_risks[:2])
        identified_risks.extend(sector_risks[:1])

        # 5. Missing or Outdated Information Audit
        if fundamental_data:
            for dq in (fundamental_data.get("data_quality_issues") or [])[:4]:
                missing_or_outdated_info.append(f"Fundamental Data Gap: {dq}")
            hist_perf = fundamental_data.get("historical_performance") or []
            if not hist_perf:
                missing_or_outdated_info.append("Missing Multi-Year Financials: Annual historical statement comparison unavailable.")
            else:
                latest_fy = str(hist_perf[-1].get("year", ""))
                if latest_fy.isdigit() and (now_dt.year - int(latest_fy)) >= 2:
                    missing_or_outdated_info.append(
                        f"Aging Financial Statement: Latest annual fiscal figure on record is FY {latest_fy}."
                    )

        if sentiment_data:
            s_dist = sentiment_data.get("sentiment_distribution") or {}
            if s_dist.get("total_articles", 0) == 0:
                missing_or_outdated_info.append("Missing News Coverage: No recent articles retrieved to validate headline risk.")
            for u_item in (sentiment_data.get("uncertain_information") or [])[:2]:
                missing_or_outdated_info.append(f"News Uncertainty: {u_item}")

        # 6. Cross-Agent Conflicting Findings Detection (PDF Page 4 Example!)
        conflicting_findings: List[str] = []
        tech_trend = technical_data.get("trend_summary", "") if technical_data else ""
        fund_verdict = fundamental_data.get("verdict", "") if fundamental_data else ""
        news_sentiment = sentiment_data.get("overall_sentiment", "") if sentiment_data else ""

        has_declining_profit = (
            (rev_g is not None and rev_g < 0)
            or (net_margin is not None and net_margin < 5)
            or any(k in fund_verdict for k in ("Overextended", "Leveraged", "Premium", "Caution", "Weak"))
        )
        has_strong_fundamentals = any(k in fund_verdict for k in ("Attractive", "Quality", "Strong"))

        if "Bullish" in tech_trend and has_declining_profit:
            conflicting_findings.append(
                f"CONTRADICTION DETECTED: Technical analysis shows '{tech_trend}', but Fundamental analysis flags weak profitability/valuation ('{fund_verdict}')."
            )
        elif "Bearish" in tech_trend and has_strong_fundamentals:
            conflicting_findings.append(
                f"DIVERGENCE DETECTED: Technical trend is '{tech_trend}', while Fundamental analysis indicates '{fund_verdict}'."
            )

        if "Bullish" in tech_trend and "Bearish" in news_sentiment:
            conflicting_findings.append(
                f"SENTIMENT MISALIGNMENT: Technical momentum is '{tech_trend}' despite '{news_sentiment}' news coverage."
            )
        elif "Bearish" in tech_trend and "Bullish" in news_sentiment:
            conflicting_findings.append(
                f"SENTIMENT MISALIGNMENT: News sentiment is '{news_sentiment}', yet price action remains '{tech_trend}'."
            )

        if has_strong_fundamentals and "Bearish" in news_sentiment:
            conflicting_findings.append(
                f"FUNDAMENTAL VS NEWS CONFLICT: Fundamentals look healthy ('{fund_verdict}'), but recent headlines are '{news_sentiment}'."
            )

        if sentiment_data and sentiment_data.get("conflicting_reports"):
            conflicting_findings.append(
                f"INTERNAL NEWS CONFLICT: {sentiment_data['conflicting_reports'][0]}"
            )

        if not conflicting_findings:
            conflicting_findings.append(
                "CONVERGENT EVIDENCE: Fundamental metrics, technical trend, and news sentiment are broadly aligned with no major contradictions."
            )

        # 7. Volatility-Calibrated Alternative Scenarios
        base_anchor = current_price if (current_price and current_price > 0) else 0.0
        bull_pct = round(max(8.0, min(45.0, ann_vol * 0.75 if ann_vol > 0 else 15.0)), 1)
        base_pct = round(max(2.0, min(12.0, ann_vol * 0.25 if ann_vol > 0 else 5.0)), 1)
        bear_pct = round(-max(8.0, min(45.0, ann_vol * 0.75 if ann_vol > 0 else 15.0)), 1)

        scenarios = [
            {
                "scenario_name": "Bull Case (Upside Expansion)",
                "target_price": round(base_anchor * (1 + bull_pct / 100.0), 2) if base_anchor > 0 else 0.0,
                "implied_change": f"+{bull_pct}%",
                "rationale": f"Volatility-adjusted upside (+0.75σ of {ann_vol}% ann. vol) driven by earnings beat and positive re-rating.",
            },
            {
                "scenario_name": "Base Case (Trend Continuation)",
                "target_price": round(base_anchor * (1 + base_pct / 100.0), 2) if base_anchor > 0 else 0.0,
                "implied_change": f"+{base_pct}%",
                "rationale": "Steady execution in line with historical drift and consensus expectations.",
            },
            {
                "scenario_name": "Bear Case (Stress Drawdown)",
                "target_price": round(max(0.0, base_anchor * (1 + bear_pct / 100.0)), 2) if base_anchor > 0 else 0.0,
                "implied_change": f"{bear_pct}%",
                "rationale": f"Downside stress (-0.75σ of {ann_vol}% ann. vol) from margin compression, macro shock, or multiple derating.",
            },
        ]

        # 8. Combined Research Reliability Score (0-100)
        reliability = 100
        if hist_len < 60:
            reliability -= 25
        reliability -= min(30, len(missing_or_outdated_info) * 8)
        conflict_count = sum(1 for c in conflicting_findings if "CONVERGENT EVIDENCE" not in c)
        reliability -= min(25, conflict_count * 10)
        reliability = max(15, min(100, reliability))

        if reliability >= 80:
            reliability_label = "HIGH RELIABILITY"
        elif reliability >= 55:
            reliability_label = "MODERATE RELIABILITY"
        else:
            reliability_label = "LOW RELIABILITY (CAUTION)"

        limitations = (
            "Historical volatility and maximum drawdown measure past price dispersion and do not guarantee future risk bounds. "
            "Sudden macroeconomic shocks, regulatory rulings, earnings surprises, or liquidity gaps can exceed modeled Bull/Bear scenarios."
        )

        return {
            "ticker": ticker.upper(),
            "period": period,
            "current_price": current_price,
            "sector": sector,
            "beta": beta,
            "risk_level": risk_level,
            "historical_volatility": f"{ann_vol}%",
            "daily_volatility": f"{daily_vol}%",
            "max_drawdown": f"{max_dd}%",
            "period_high": period_high,
            "period_low": period_low,
            "period_return": f"{period_return:+.2f}%",
            "reliability_score": reliability,
            "reliability_label": reliability_label,
            "identified_risks": identified_risks,
            "financial_risks": financial_risks,
            "sector_risks": sector_risks,
            "conflicting_findings": conflicting_findings,
            "missing_or_outdated_info": missing_or_outdated_info,
            "scenarios": scenarios,
            "drawdown_series": drawdown_series,
            "limitations_and_uncertainty": limitations,
            "data_source": "Yahoo Finance (yfinance)",
            "disclaimer": "Risk metrics reflect historical price behavior and scenario stress-tests, not guaranteed future outcomes.",
            "timestamp": now_str,
        }
