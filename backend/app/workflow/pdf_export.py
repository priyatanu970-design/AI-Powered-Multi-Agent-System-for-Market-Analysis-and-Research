"""The PDF downloads of a research task: the full detailed report (cover + every section + charts) and the simple summary.

Both are built from what the task stored: the Markdown report, the Report Generation Agent's structured output and the agents'
outputs (for the charts). Nothing is recomputed or estimated here.
"""

from __future__ import annotations

import re
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.platypus import HRFlowable, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.models import ResearchTask
from app.workflow.pdf_charts import build_charts
from app.workflow.pdf_report import GREY, LIME, LINE, PAGE_W, SHADE, _bullets, _clean, _inline, _styles, build_pdf, chart_flowables, cover_flowables

MODE_NAMES = {"full": "Full analysis", "focus": "Focused analysis", "comparison": "Comparison"}
SIMPLE_NOTE = ("Simple summary: plain-language explanations, key numbers and charts. The full detailed report (every table, method, "
               "citation and source detail) is the other PDF download.")


def task_outputs(task: ResearchTask) -> dict[str, dict | None]:
    return {a.agent_name: a.output_json for a in task.agent_results if a.status == "completed" and a.output_json}


def task_roles(task: ResearchTask) -> tuple[str, dict[str, str]]:
    plan = (task.request.plan if task.request else None) or {}
    roles = {s.get("step"): s.get("role") or "requested" for s in plan.get("steps") or []}
    return plan.get("mode") or "full", roles


def cover_data(task: ResearchTask, report: dict | None, outputs: dict, mode: str) -> dict:
    risk = outputs.get("risk_analysis") if not mode == "comparison" else None
    status = (report or {}).get("report_status") or (task.request.report_status if task.request else None) or str(task.status.value if hasattr(task.status, "value") else task.status)
    companies = ((report or {}).get("overview") or {}).get("companies") or []
    if mode == "comparison" and len(companies) > 1:
        company = " vs ".join(c.get("fields", {}).get("name") or c.get("ticker") for c in companies)
        subtitle = " vs ".join(c.get("ticker") for c in companies) + f"  |  {task.market}  |  {task.requested_period}"
    else:
        company = task.company_name or task.ticker
        subtitle = f"{task.ticker}  |  {task.market}  |  {task.requested_period}"
    when = (task.report.created_at if task.report and task.report.created_at else task.created_at)
    keys = [((k.get("topic") or k.get("section") or "").strip(), _strip_cites(k.get("text") or "")) for k in (report or {}).get("executive_summary") or []][:4]
    return {
        "company": company, "subtitle": subtitle, "ticker": task.ticker,
        "routing": ((report or {}).get("scope") or MODE_NAMES.get(mode, mode)),
        "date": f"{when:%Y-%m-%d}" if when else None,
        "status": status,
        "risk_level": (risk or {}).get("overall_risk", {}).get("level") if risk else "not assessed (risk analysis not run for this request)",
        "reliability": (risk or {}).get("reliability", {}).get("level") if risk else "not assessed",
        "key_numbers": keys,
        "note": None if keys else "This report has no structured executive summary (it was generated before Module 8).",
        "disclaimer": (report or {}).get("disclaimer"),
    }


def _strip_cites(text: str) -> str:
    return re.sub(r"\s*\[S\d+\](?:\[S\d+\])*", "", text).strip()


def full_pdf(task: ResearchTask) -> bytes:
    outputs = task_outputs(task)
    report = outputs.get("report_agent")
    mode, roles = task_roles(task)
    charts = build_charts(outputs, mode, roles)
    return build_pdf(task.report.report_content, task.report.summary, charts=charts, cover=cover_data(task, report, outputs, mode))


# ------------------------------------------------------------------------------------------------ simple summary PDF
def _plain(text: str) -> list[tuple[str, list[str]]]:
    """A block's Markdown as paragraphs and bullet lists, without tables or citation markers."""
    out: list[tuple[str, list[str]]] = []
    para: list[str] = []
    bullets: list[str] = []
    for line in text.splitlines():
        s = _strip_cites(line.strip())
        if s.startswith("|"):
            continue
        if s.startswith("- "):
            if para:
                out.append(("p", [" ".join(para)]))
                para = []
            bullets.append(s[2:])
        elif s:
            if bullets:
                out.append(("ul", bullets))
                bullets = []
            para.append(s)
    if para:
        out.append(("p", [" ".join(para)]))
    if bullets:
        out.append(("ul", bullets))
    return out


def simple_pdf(task: ResearchTask) -> bytes:
    outputs = task_outputs(task)
    report = outputs.get("report_agent")
    mode, roles = task_roles(task)
    st = _styles()
    flow: list = cover_flowables(cover_data(task, report, outputs, mode), st)
    charts = build_charts(outputs, mode, roles)
    by_section: dict[str, list] = {}
    for c in charts:
        by_section.setdefault(c.section, []).append(c)

    flow += [Paragraph("Simple summary", st["h2"]), HRFlowable(width="100%", thickness=1.2, color=LIME, spaceAfter=6),
             Paragraph(_inline(SIMPLE_NOTE), st["small"]), Spacer(1, 6)]
    summary = (report or {}).get("summary") or (task.report.summary if task.report else "") or ""
    if summary:
        box = Table([[Paragraph("IN SHORT", st["label"])], [Paragraph(_inline(_strip_cites(summary)), st["body"])]], colWidths=[PAGE_W])
        box.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), SHADE), ("LINEBEFORE", (0, 0), (0, -1), 3, LIME), ("LEFTPADDING", (0, 0), (-1, -1), 12),
                                 ("TOPPADDING", (0, 0), (-1, 0), 8), ("BOTTOMPADDING", (0, -1), (-1, -1), 8)]))
        flow.append(box)

    if report:
        findings: dict[str, list[dict]] = {}
        for k in report.get("executive_summary") or []:
            findings.setdefault(k.get("section"), []).append(k)
        for sec in report.get("sections") or []:
            if sec.get("status") != "present" or sec.get("id") in ("process", "limitations"):
                continue
            flow.append(KeepTogether([Paragraph(_inline(sec["title"]), st["h2"]), HRFlowable(width="100%", thickness=1.2, color=LIME, spaceAfter=4)]))
            if sec.get("author_name"):
                flow.append(Paragraph(_inline(f"Prepared by: {sec['author_name']}"), st["prepared"]))
            keys = findings.get(sec["id"], [])[:5]
            if keys:
                flow.append(Paragraph("KEY NUMBERS", st["label"]))
                flow.append(_bullets([f"**{k.get('topic')}:** {_strip_cites(k.get('text') or '')}" for k in keys], st))
            interp = [b for b in sec.get("blocks") or [] if b.get("label") == "interpretation"] or (sec.get("blocks") or [])[:1]
            for b in interp[:3]:
                for kind, parts in _plain(b.get("text") or ""):
                    flow.append(Paragraph(_inline(parts[0]), st["body"]) if kind == "p" else _bullets(parts[:6], st))
            for c in by_section.pop(sec["id"], []):
                flow.extend(chart_flowables(c, st))
            flow.append(Paragraph("Sources: see the list at the end.", st["small"]))
        lim = report.get("limitations") or []
        if lim:
            flow += [Paragraph("Data limitations", st["h2"]), HRFlowable(width="100%", thickness=1.2, color=LIME, spaceAfter=4),
                     _bullets([_strip_cites(x) for x in lim[:6]], st)]
    for cs in by_section.values():  # charts of sections the structured report does not have (older reports)
        for c in cs:
            flow.extend(chart_flowables(c, st))

    sources = (report or {}).get("sources") or []
    flow += [Paragraph("Sources", st["h2"]), HRFlowable(width="100%", thickness=1.2, color=LIME, spaceAfter=4)]
    if sources:
        rows = [["ID", "Type", "Title / publisher", "Date"]]
        for s in sources:
            day = (s.get("published_at") or s.get("data_as_of") or s.get("retrieved_at") or "")[:10]
            rows.append([s.get("id", ""), s.get("type_label") or s.get("source_type", ""), f"{s.get('title', '')} ({s.get('publisher') or 'n/a'})", day])
        t = Table([[Paragraph(_inline(c), st["cellh"] if r == 0 else st["cell"]) for c in row] for r, row in enumerate(rows)],
                  colWidths=[1.1 * cm, 3.2 * cm, PAGE_W - 6.6 * cm, 2.3 * cm], repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0A0A0A")), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, SHADE]),
                               ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        flow.append(t)
    else:
        flow.append(Paragraph("This report has no numbered source list (it was generated before Module 8); the detailed PDF lists its sources.", st["body"]))
    flow += [Spacer(1, 10), Paragraph(_inline((report or {}).get("disclaimer") or "For research and education only; not investment advice."), st["small"])]

    title = _clean(f"{task.ticker} - simple summary")

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(GREY)
        if doc.page > 1:
            canvas.drawString(1.8 * cm, A4[1] - 1.0 * cm, _clean(f"StockIT simple summary  |  {task.ticker}"))
            canvas.drawRightString(A4[0] - 1.8 * cm, A4[1] - 1.0 * cm, "The detailed PDF has every table, method and citation")
        canvas.drawRightString(A4[0] - 1.8 * cm, 1.1 * cm, f"Page {doc.page}")
        canvas.restoreState()

    buf = BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=1.8 * cm, rightMargin=1.8 * cm, topMargin=1.8 * cm, bottomMargin=1.8 * cm,
                      title=title, author="StockIT").build(flow, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()
