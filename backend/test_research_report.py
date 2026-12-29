import unittest
from datetime import datetime, timezone
from types import SimpleNamespace

from research_report import build_report


class ResearchReportTests(unittest.TestCase):
    def render(self, outputs):
        now = datetime(2026, 11, 2, 9, 30, tzinfo=timezone.utc)
        task = SimpleNamespace(task_id=1, company_name="Test & Co", ticker="TEST.NS", market="NSE", created_at=now)
        steps = {name: {"result": result, "status": "completed" if result else "unavailable", "attempts": 1}
                 for name, result in outputs.items()}
        return build_report(task, SimpleNamespace(steps=steps, request=""), generated_at=now)

    def test_price_and_forecast_are_labeled_separately(self):
        report = self.render({
            "fundamental": {"classification": "Weak", "confidence": 0.75},
            "technical": {
                "currency": "INR", "indicators": {"Close": 100, "RSI_14": 0},
                "conditions": {"Overall_Trend": "Upward Trend"},
                "forecast": {"status": "ok", "horizon": 5, "model": "XGBoost",
                             "growth_percent": 2, "final_price": 102},
            },
        })
        self.assertIn("**Reported facts**", report)
        self.assertIn("**Calculated metrics**", report)
        self.assertIn("RSI (14) 0", report)
        self.assertIn("**AI interpretation · KNN**", report)
        self.assertIn("**AI model estimate · XGBoost**", report)
        self.assertIn("102 INR", report)
        self.assertIn("2026-11-02 09:30:00 UTC", report)
        self.assertIn("financial health was weak", report.lower())
        self.assertNotIn("```json", report)

    def test_partial_run_preserves_gaps_and_does_not_create_sentiment(self):
        report = self.render({"news": None, "risk": {"financial_risk": {}, "reliability": {"status": "limited"}}})
        self.assertIn("No usable findings", report)
        self.assertIn("outside this research request", report)
        self.assertNotIn("AI interpretation · Linear SVM", report)
        self.assertIn("too little directional evidence", report)

    def test_links_dates_and_official_items_remain_distinct(self):
        article = {"title": "Example\n## False heading", "url": "https://example.org/report(1)",
                   "source": "Daily", "sentiment": "positive", "published_at": "2026-11-01T10:30:00+05:30"}
        official = {"title": "Release", "url": "javascript:alert(1)", "source": "Issuer",
                    "updated_at": "2026-11-01T11:00:00Z", "sentiment": "negative"}
        report = self.render({"news": {"articles": [article], "official_announcements": [official],
                                      "overall_sentiment": "positive"}})
        self.assertIn("Positive 1 (100%)", report)
        self.assertIn("Negative 0 (0%)", report)
        self.assertIn("Published 2026-11-01 05:00:00 UTC", report)
        self.assertIn("Updated 2026-11-01 11:00:00 UTC", report)
        self.assertIn("https://example.org/report%281%29", report)
        self.assertNotIn("javascript:", report)
        self.assertNotIn("\n## False heading", report)

    def test_checklist_filters_optional_sections_and_keeps_required_sections(self):
        report = self.render({
            "fundamental": {"classification": "Strong", "confidence": 0.8},
            "technical": {"conditions": {"Overall_Trend": "Upward Trend"}, "indicators": {}},
        })
        filtered = build_report(
            SimpleNamespace(task_id=1, company_name="Test & Co", ticker="TEST.NS", market="NSE", created_at=datetime(2026, 11, 2, tzinfo=timezone.utc)),
            SimpleNamespace(steps={"fundamental": {"result": {"classification": "Strong", "confidence": 0.8}, "status": "completed", "attempts": 1}}, request=""),
            sections={"company_overview": False, "fundamental": True, "technical": False, "news": False, "risk": False, "conflicts": False, "sources": False, "limitations": False, "download": False},
        )
        self.assertIn("## Fundamental analysis", filtered)
        self.assertNotIn("## Company overview", filtered)
        self.assertNotIn("## Technical analysis", filtered)
        self.assertIn("## Sources and timestamps", filtered)
        self.assertIn("## Data limitations and uncertainty", filtered)

    def test_selected_sections_include_compact_charts(self):
        report = self.render({
            "technical": {"history": [{"date": "2026-01-01", "Close": 100}, {"date": "2026-01-02", "Close": 105}], "conditions": {}, "indicators": {}, "forecast": {}},
            "risk": {"market_risk": {"series": [{"date": "2026-01-01", "drawdown_pct": 0}, {"date": "2026-01-02", "drawdown_pct": -5}]}, "financial_risk": {}, "reliability": {"status": "available"}},
        })
        self.assertIn("### Price trend chart", report)
        self.assertIn("### Drawdown chart", report)
        self.assertIn("data:image/svg+xml;base64,", report)
