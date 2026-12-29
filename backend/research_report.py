"""Render a research snapshot as Markdown. All analysis comes from the saved run."""

import base64
import html
import math
import re
from collections import Counter
from datetime import datetime, timezone
from urllib.parse import quote, urlsplit

from historical_analysis import consecutive_years
from news_agent.sources import FEED_URLS
from report_config import normalize_sections

HEADINGS = {
    "fundamental": "Fundamental analysis",
    "technical": "Technical analysis",
    "news": "News and sentiment summary",
    "risk": "Risk assessment",
}
MISSING = "Unavailable"
VERSION = "<!-- research-report-v2 -->"


def plain(value):
    """Keep external text in a single literal Markdown field, including in tables."""
    if value is None:
        return MISSING
    value = " ".join(str(value).split())
    return re.sub(r"([\\`*_{}[\]<>|!#~&])", r"\\\1", value) or MISSING


def link(label, url):
    label = plain(label)
    try:
        parsed = urlsplit(url or "")
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username:
            return label
        target = quote(url, safe="/:?#=&%+;,.-_~")
    except (ValueError, TypeError):
        return label
    return f"[{label}]({target})"


def timestamp(value):
    if not value:
        return MISSING
    try:
        moment = datetime.fromisoformat(value) if isinstance(value, str) else value
        if moment.tzinfo:
            return moment.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    except (TypeError, ValueError, AttributeError):
        pass
    return plain(value)


def num(value, unit=""):
    if not isinstance(value, (int, float)) or not math.isfinite(value):
        return MISSING
    return f"{value:,.2f}".rstrip("0").rstrip(".") + unit


def table(headers, rows):
    yield "| " + " | ".join(headers) + " |"
    yield "| " + " | ".join("---" for _ in headers) + " |"
    for row in rows:
        yield "| " + " | ".join(row) + " |"
    yield ""


def chart_image(title, points, value_key, color, suffix=""):
    """Create a small self-contained SVG so the Markdown preview/PDF needs no chart service."""
    values = [(item.get("date"), item.get(value_key)) for item in points]
    values = [(date, float(value)) for date, value in values
              if isinstance(value, (int, float)) and math.isfinite(value)]
    if len(values) < 2:
        return None
    values = values[-120:]
    width, height, left, top, right, bottom = 720, 260, 58, 24, 18, 42
    low, high = min(value for _, value in values), max(value for _, value in values)
    if low == high:
        low, high = low - 1, high + 1
    def x(index):
        return left + index * (width - left - right) / (len(values) - 1)
    def y(value):
        return top + (high - value) * (height - top - bottom) / (high - low)
    polyline = " ".join(f"{x(i):.1f},{y(value):.1f}" for i, (_, value) in enumerate(values))
    first, last = html.escape(values[0][0]), html.escape(values[-1][0])
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
<rect width="100%" height="100%" fill="#ffffff"/><text x="{left}" y="17" font-family="Arial" font-size="15" font-weight="bold" fill="#172033">{html.escape(title)}</text>
<line x1="{left}" y1="{height-bottom}" x2="{width-right}" y2="{height-bottom}" stroke="#cbd5e1"/><line x1="{left}" y1="{top}" x2="{left}" y2="{height-bottom}" stroke="#cbd5e1"/>
<polyline fill="none" stroke="{color}" stroke-width="2.5" points="{polyline}"/>
<text x="{left}" y="{height-14}" font-family="Arial" font-size="11" fill="#64748b">{first}</text><text x="{width-right}" y="{height-14}" text-anchor="end" font-family="Arial" font-size="11" fill="#64748b">{last}</text>
<text x="{left-7}" y="{top+5}" text-anchor="end" font-family="Arial" font-size="11" fill="#64748b">{high:.2f}{html.escape(suffix)}</text><text x="{left-7}" y="{height-bottom+4}" text-anchor="end" font-family="Arial" font-size="11" fill="#64748b">{low:.2f}{html.escape(suffix)}</text></svg>'''
    encoded = base64.b64encode(svg.encode("utf-8")).decode("ascii")
    return f"![{plain(title)}](data:image/svg+xml;base64,{encoded})"


def overview(task, profile, risk, base):
    yield "## Company overview"
    yield ""
    yield "**Reported facts**"
    yield ""
    yield f"{plain(task.company_name)} trades on {plain(task.market)} under {plain(task.ticker)}."
    yield ""
    if profile.get("description"):
        yield plain(profile["description"])
        yield ""
    fields = [
        ("Sector", plain(profile.get("sector") or risk.get("sector"))),
        ("Industry", plain(profile.get("industry") or risk.get("industry"))),
        ("Country", plain(profile.get("country"))),
        ("Trading currency", plain(profile.get("currency"))),
        ("Market capitalization", num(profile.get("market_cap"), " " + plain(profile.get("currency"))) if profile.get("currency") else MISSING),
        ("Company website", link(profile.get("website"), profile.get("website"))),
    ]
    yield from table(["Company detail", "Reported value"], fields)
    if not profile:
        yield "The company description and complete profile were unavailable in this snapshot."
        yield ""
    yield f"Source · {link('Yahoo Finance company profile', base + 'profile/')} · Retrieved {timestamp(profile.get('retrieved_at') or risk.get('retrieved_at'))}"
    yield ""


def fundamentals(data):
    history = data.get("historical") or {}
    records = history.get("records", [])
    currency = plain(history.get("currency"))
    if records:
        yield f"**Reported facts** · Annual amounts in {currency}, in original units."
        yield ""
        yield from table(
            ["Year ended", "Revenue", "Net income", "Operating cash flow", "Total debt"],
            [(plain(row.get("period")), *(num(row.get(key)) for key in
              ("revenue", "net_income", "operating_cash_flow", "total_debt"))) for row in records],
        )
        yield "**Calculated metrics**"
        yield ""
        yield from table(
            ["Year ended", "Revenue growth", "Net margin", "Debt / equity"],
            [(plain(row.get("period")), num(row.get("revenue_growth"), "%"), num(row.get("net_margin"), "%"),
              num(row.get("debt_equity"), "×")) for row in records],
        )
    else:
        yield "Annual statement history is unavailable."
    ratios = data.get("ratios") or {}
    if ratios:
        yield f"**Calculated metrics** · P/E {num(ratios.get('pe_ratio'), '×')} · P/B {num(ratios.get('pb_ratio'), '×')} · Return on equity {num(ratios.get('roe'), '%')}"
    if data.get("classification"):
        yield ""
        yield f"**AI interpretation · KNN** · Financial health is classified as **{plain(data['classification'])}**."
        if data.get("confidence") is not None:
            yield f"The winning class received {num(data['confidence'] * 100, '%')} of the KNN vote. This measures similarity to training examples."
        yield ""
        for key in ("profitability", "cash_flow", "liquidity", "leverage"):
            explanation = (data.get("explanation") or {}).get(key)
            if explanation:
                yield "- " + plain(explanation)
    else:
        yield "Financial health classification unavailable."
        for reason in data.get("reasons", []):
            yield "- " + plain(reason.get("message"))
    yield ""


def technicals(data):
    indicators = data.get("indicators") or {}
    currency = plain(data.get("currency"))
    yield f"**Reported facts** · Trading session {plain(data.get('as_of'))} · Currency {currency} · Volume {num(indicators.get('Volume'))} shares"
    yield ""
    price_label = "Adjusted close" if data.get("adjusted_prices") else "Close"
    yield f"**Calculated metrics** · {price_label} {num(indicators.get('Close'))} · RSI (14) {num(indicators.get('RSI_14'))} · MACD {num(indicators.get('MACD'))}"
    yield ""
    returns = data.get("historical_returns", {})
    if returns:
        yield from table(["Trading sessions", "Historical return"],
                         [(plain(window), num(value, "%")) for window, value in returns.items()])
    price_chart = chart_image("Price trend (saved trading sessions)", data.get("history", []), "Close", "#2563eb", "")
    if price_chart:
        yield "### Price trend chart"
        yield ""
        yield price_chart
        yield ""
    yield "**Rule-based interpretation** · " + plain(data.get("conditions", {}).get("Overall_Trend"))
    forecast = data.get("forecast") or {}
    if forecast.get("status") == "ok":
        yield ""
        yield f"**AI model estimate · {plain(forecast.get('model'))}** · Over {plain(forecast.get('horizon'))} trading sessions, the estimated change is {num(forecast.get('growth_percent'), '%')}, giving an estimated closing price of {num(forecast.get('final_price'))} {currency}."
        if forecast.get("points"):
            last = forecast["points"][-1]
            yield f"Empirical range for {plain(last.get('date'))} · {num(last.get('lower'))} to {num(last.get('upper'))} {currency}."
        yield plain(forecast.get("warning") or "The forecast is experimental and uncertain.")
    else:
        yield ""
        yield "Forecast unavailable. " + plain(forecast.get("reason") or "The model supplied no estimate.")
    yield ""


def news_summary(data):
    media, official = data.get("articles", []), data.get("official_announcements", [])
    yield f"**Retrieved evidence** · {len(media)} media reports and {len(official)} official announcements."
    yield ""
    if media:
        counts = Counter(item.get("sentiment") for item in media)
        yield "**Calculated metrics** · " + " · ".join(
            f"{label.title()} {counts[label]} ({num(100 * counts[label] / len(media), '%')})"
            for label in ("positive", "neutral", "negative")
        )
        yield ""
        yield f"**AI interpretation · Linear SVM** · Media headline sentiment was **{plain(data.get('overall_sentiment'))}** based on the largest class, with ties marked mixed. The counts exclude official announcements."
        events = Counter(item.get("event") for item in media if item.get("event"))
        if events:
            yield ""
            yield "**Rule-based topics** · " + " · ".join(f"{plain(event)} ({count})" for event, count in events.most_common())
    else:
        yield "Media sentiment is unavailable because no media headlines were retrieved."
    yield ""
    if not official:
        yield "Official announcements · " + plain(data.get("official_availability", "unavailable").replace("_", " "))
        yield ""
def article_sources(data):
    for heading, items in (("Official announcements", data.get("official_announcements", [])), ("Media reports", data.get("articles", []))):
        if not items:
            continue
        yield f"### {heading}"
        yield ""
        for item in items:
            when = "Published " + timestamp(item.get("published_at"))
            if not item.get("published_at") and item.get("updated_at"):
                when = "Updated " + timestamp(item["updated_at"]) + " · Publication time unavailable"
            yield f"- {link(item.get('title'), item.get('url'))} — {plain(item.get('source'))} · {when}"
            if item.get("summary") and item["summary"] != item.get("title"):
                yield "  - Feed excerpt · " + plain(item["summary"])
            if item.get("sentiment"):
                yield "  - AI headline label · " + plain(item["sentiment"])
            if item.get("investor_relevance"):
                yield "  - Event context (rule-based) · " + plain(item["investor_relevance"])
            for flag in item.get("uncertainty", []):
                yield "  - " + plain(flag)
        yield ""


def risk_assessment(data):
    market = data.get("market_risk") or {}
    financial = data.get("financial_risk") or {}
    reliability = data.get("reliability") or {}
    yield f"**Evidence coverage** · {plain(reliability.get('status'))} · Market data through {plain(market.get('as_of'))}"
    yield ""
    yield f"Saved news used for comparison · {plain(data.get('evidence', {}).get('news_article_count'))} dated reports from {plain(data.get('evidence', {}).get('news_window_start'))} through {plain(data.get('evidence', {}).get('news_window_end'))}."
    yield ""
    if market:
        yield f"**Calculated metrics** · Across {plain(market.get('sessions'))} sessions, annualized volatility was {num(market.get('annualized_volatility_pct'), '%')} and maximum drawdown was {num(market.get('max_drawdown_pct'), '%')}."
        if market.get("peak_date"):
            yield f"The drawdown ran from the peak on {plain(market['peak_date'])} to the trough on {plain(market.get('trough_date'))}."
        if market.get("scenarios"):
            yield ""
            yield "Historical 21-session scenarios using overlapping observations. Percentiles describe the sample and carry no assigned future probability."
            yield ""
            yield from table(["Scenario", "Percentile", "Return"], [
                (plain(row["name"]), plain(row["percentile"]), num(row["change_pct"], "%")) for row in market["scenarios"]
            ])
        drawdown_chart = chart_image("Drawdown from prior peak", market.get("series", []), "drawdown_pct", "#be123c", "%")
        if drawdown_chart:
            yield "### Drawdown chart"
            yield ""
            yield drawdown_chart
            yield ""
    else:
        yield "Price-based risk metrics are unavailable."
    if financial.get("checks"):
        yield ""
        yield f"**Rule-based financial screening** · Annual period ended {plain(financial.get('period'))} · Statement currency {plain(data.get('financial_currency') or (data.get('company_profile') or {}).get('financial_currency'))}"
        yield ""
        yield from table(["Check", "Value", "Flag if", "Result"], [
            (plain(check["name"]), num(check["value"]), f"{plain(check['direction'])} {num(check['threshold'])}",
             plain(check["status"].replace("_", " "))) for check in financial["checks"]
        ])
        for check in financial["checks"]:
            if check["status"] == "flagged":
                yield "- " + plain(check["explanation"])
    if data.get("sector_exposure"):
        yield ""
        yield f"**Sector context · {plain(data.get('sector'))}** · {plain(data['sector_exposure'])}"
    yield ""


def review_outputs(steps):
    fundamental = steps.get("fundamental", {}).get("result") or {}
    technical = steps.get("technical", {}).get("result") or {}
    news = steps.get("news", {}).get("result") or {}
    risk = (steps.get("risk", {}).get("result") or {}).get("evidence", {})
    comparisons = risk.get("comparisons", [])
    divergences = [" · ".join(f"{agent} {finding}" for agent, finding in zip(row["agents"], row["findings"]))
                   for row in comparisons if row["status"] == "divergent"]
    classification = fundamental.get("classification")
    trend = technical.get("conditions", {}).get("Overall_Trend")
    if (classification, trend) in {("Weak", "Upward Trend"), ("Strong", "Downward Trend")}:
        divergences.append(f"Annual financial health was {classification.lower()} while the technical indicators showed a {trend.lower()}.")
    sentiment = news.get("overall_sentiment") if len(news.get("articles", [])) >= 3 else None
    if (trend, sentiment) in {("Upward Trend", "negative"), ("Downward Trend", "positive")}:
        divergences.append(f"Technical indicators showed a {trend.lower()} while media sentiment was {sentiment}.")
    annual = fundamental.get("historical", {}).get("records", [])
    if trend == "Upward Trend" and len(annual) >= 2:
        previous, current = annual[-2:]
        old_margin, new_margin = previous.get("net_margin"), current.get("net_margin")
        if old_margin is not None and new_margin is not None and new_margin < old_margin and consecutive_years(previous["period"], current["period"]):
            divergences.append(f"Prices trended up while annual net margin fell from {old_margin}% ({previous['period']}) to {new_margin}% ({current['period']}).")
    reviewed = any(row["status"] in ("aligned", "divergent") for row in comparisons)
    return divergences, reviewed or bool(trend in ("Upward Trend", "Downward Trend") and (
        classification in ("Strong", "Weak") or sentiment in ("negative", "positive")
    ))


def conflicts(steps):
    findings, reviewed = review_outputs(steps)
    news = steps.get("news", {}).get("result") or {}
    yield "## Conflicting findings"
    yield ""
    yield "**Rule-based comparisons** · A short-term price move can differ from annual financial health or recent headlines because their time windows and measurements differ."
    yield ""
    for finding in findings:
        yield "- " + plain(finding)
    if not findings:
        yield "The available comparisons raised no opposing signals." if reviewed else "There was too little directional evidence to compare agents."
    yield ""
    seen = set()
    for article in news.get("articles", []) + news.get("official_announcements", []):
        for other in article.get("conflicts", []):
            pair = frozenset((article["url"], other["url"]))
            if pair not in seen:
                seen.add(pair)
                yield f"- Possible conflicting reports · {link(article['title'], article['url'])} and {link(other['title'], other['url'])}. Check the publication sequence and wording."
    yield ""


def limitations(steps):
    yield "## Data limitations and uncertainty"
    yield ""
    for name, title in HEADINGS.items():
        step = steps.get(name)
        if step is None:
            yield f"- {title} was outside this research request."
        elif step.get("message") or step["status"] != "completed":
            yield f"- {title} · {plain(step.get('message') or step['status'])}"
    fundamental = steps.get("fundamental", {}).get("result") or {}
    risk = steps.get("risk", {}).get("result") or {}
    evidence = risk.get("evidence", {})
    issues = [issue["message"] for issue in fundamental.get("data_quality", {}).get("issues", [])]
    issues.extend(issue["message"] for issue in evidence.get("issues", []))
    issues.extend(fundamental.get("ratio_reasons", {}).values())
    for message in dict.fromkeys(issues):
        yield "- " + plain(message)
    if risk:
        yield "- The risk agent also checks saved coverage for this ticker. Its date window and report count can differ from this run’s news results."
    for limitation in evidence.get("limitations", []):
        yield "- " + plain(limitation)
    yield "- Model outputs depend on historical samples. Headline sentiment can miss context, and a forecast can differ from the realized price."
    yield ""


def highlights(steps, selected):
    """Keep model labels separate from deterministic measurements in the opening summary."""
    fundamental = steps.get("fundamental", {}).get("result") or {}
    technical = steps.get("technical", {}).get("result") or {}
    news = steps.get("news", {}).get("result") or {}
    risk = steps.get("risk", {}).get("result") or {}
    rows = []
    if selected["fundamental"] and fundamental.get("classification"):
        rows.append(("AI interpretation", "Financial health", plain(fundamental["classification"])))
    if selected["technical"] and technical.get("conditions", {}).get("Overall_Trend"):
        rows.append(("Indicator rules", "Price trend", plain(technical["conditions"]["Overall_Trend"])))
    if selected["news"] and news.get("articles") and news.get("overall_sentiment"):
        counts = len(news["articles"])
        rows.append(("AI labels and counts", "Media sentiment", f"{plain(news['overall_sentiment'])} across {counts} reports"))
    market = risk.get("market_risk") or {}
    if selected["risk"] and market.get("max_drawdown_pct") is not None:
        rows.append(("Calculated metric", "Maximum drawdown", num(market["max_drawdown_pct"], "%")))
    if rows:
        yield from table(["Evidence type", "Finding", "Result"], rows)


def build_report(task, run, *, generated_at=None, profile=None, sections=None):
    selected = normalize_sections(sections)
    steps = run.steps
    risk = steps.get("risk", {}).get("result") or {}
    profile = profile or risk.get("company_profile") or {}
    base = "https://finance.yahoo.com/quote/" + quote(task.ticker, safe="") + "/"
    lines = [f"# {plain(task.company_name)} ({plain(task.ticker)})", "", VERSION, "",
             f"Research run {task.task_id} · Requested {timestamp(task.created_at)}",
             f" · Generated {timestamp(generated_at)}" if generated_at else " · Reconstructed from saved agent results. Original generation time unavailable.",
             "", f"**Research request** · {plain(run.request or 'Full stock research')}", "",
             "Reported facts come from the cited providers. Calculated metrics use those inputs. AI interpretations and model estimates come from the trained agents. Screening rules and cross-agent comparisons are labeled separately.", ""]
    lines.extend(highlights(steps, selected))
    if selected["company_overview"]:
        lines.extend(overview(task, profile, risk, base))
    sections = {"fundamental": fundamentals, "technical": technicals, "news": news_summary, "risk": risk_assessment}
    for name, title in HEADINGS.items():
        step = steps.get(name)
        if not step or not selected[name]:
            continue
        result = step.get("result") or {}
        lines.extend([f"## {title}", "", f"Agent status · {plain(step['status'])} · Attempts {step['attempts']}", ""])
        if result:
            lines.extend(sections[name](result))
        else:
            lines.extend(["No usable findings were saved for this step.", ""])
    if selected["conflicts"]:
        lines.extend(conflicts(steps))
    lines.extend(limitations(steps))
    lines.extend(["## Sources and timestamps", "", "Provider links open the latest available pages. Figures above use the saved research snapshot.", ""])
    source_rows = []
    for name, path in (("fundamental", "financials/"), ("technical", "history/"), ("risk", "history/")):
        if not selected[name]:
            continue
        result = steps.get(name, {}).get("result")
        if result:
            source_rows.append((HEADINGS[name], link("Yahoo Finance", base + path), timestamp(result.get("retrieved_at"))))
            if name in ("fundamental", "risk"):
                source_rows.append(("Balance sheet", link("Yahoo Finance", base + "balance-sheet/"), timestamp(result.get("retrieved_at"))))
                source_rows.append(("Cash flow", link("Yahoo Finance", base + "cash-flow/"), timestamp(result.get("retrieved_at"))))
    news = steps.get("news", {}).get("result") or {}
    for provider, state in (news.get("sources", {}).items() if selected["news"] else []):
        source_rows.append((f"News · {plain(state.get('status'))}", link(provider, FEED_URLS.get(provider)), timestamp(news.get("retrieved_at"))))
    if source_rows:
        lines.extend(table(["Evidence", "Provider", "Retrieval time"], source_rows))
    else:
        lines.append("No agent source timestamps were saved.")
    if selected["news"]:
        lines.extend(article_sources(news))
    return "\n".join(lines).rstrip() + "\n"
