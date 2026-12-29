from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, JSON
from sqlalchemy.orm import Mapped, mapped_column

from database import Base


REPORT_SECTION_KEYS = (
    "company_overview",
    "fundamental",
    "technical",
    "news",
    "risk",
    "conflicts",
    "sources",
    "limitations",
    "download",
)
REQUIRED_REPORT_SECTIONS = {"sources", "limitations", "download"}


def normalize_sections(value=None):
    """Return a complete, safe selection; required report features stay enabled."""
    value = value if isinstance(value, dict) else {}
    selected = {key: bool(value.get(key, True)) for key in REPORT_SECTION_KEYS}
    for key in REQUIRED_REPORT_SECTIONS:
        selected[key] = True
    return selected


class ResearchReportConfig(Base):
    __tablename__ = "research_report_configs"

    task_id: Mapped[int] = mapped_column(
        ForeignKey("research_tasks.task_id", ondelete="CASCADE"), primary_key=True
    )
    sections: Mapped[dict] = mapped_column(JSON, default=normalize_sections)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
