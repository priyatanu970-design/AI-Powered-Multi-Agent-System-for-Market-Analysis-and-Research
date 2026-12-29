"""Evaluation API (Module 10). Sign-in required; everything is limited to the signed-in user's own tasks."""

from fastapi import APIRouter, Body, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user
from app.evaluation import links as link_mod
from app.evaluation import service
from app.evaluation.validation import calculation_accuracy
from app.models import ResearchTask, User

router = APIRouter(prefix="/api/evaluation", tags=["evaluation"])


class LinkCheckRequest(BaseModel):
    task_id: int | None = None  # only this task's links; default: the user's newest links


@router.get("/summary", response_model=service.EvaluationSummary)
def summary(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Completion, timing, cost, citation quality and link health over the user's newest 100 tasks."""
    return service.user_summary(db, user.user_id)


@router.get("/tasks/{task_id}", response_model=service.EvaluationSummary)
def task(task_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The same evaluation for one task, with every correctness check listed. Another user's task is a 404."""
    result = service.task_summary(db, user.user_id, task_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Research task not found")
    return result


@router.get("/calculations")
def calculations(_: User = Depends(get_current_user)) -> dict:
    """The calculation accuracy card: results the validation notebooks wrote (05 risk, 03 trend, 04 sentiment)."""
    return calculation_accuracy()


@router.post("/links/check")
def check_links(body: LinkCheckRequest | None = Body(default=None), user: User = Depends(get_current_user),
                db: Session = Depends(get_db)) -> dict:
    """Live check of up to 50 of the user's source links (results cached 24 h). Once per 10 minutes per user."""
    task_id = body.task_id if body else None
    if task_id is not None and db.scalar(select(ResearchTask.task_id).where(ResearchTask.task_id == task_id,
                                                                            ResearchTask.user_id == user.user_id)) is None:
        raise HTTPException(status_code=404, detail="Research task not found")
    try:
        link_mod.claim_slot(user.user_id)
    except link_mod.RateLimited as exc:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc),
                            headers={"Retry-After": str(exc.retry_after)}) from exc
    urls = service.user_links(db, user.user_id, task_id)[:link_mod.MAX_LINKS]
    results = link_mod.check_links(db, urls)
    return {**link_mod.link_health(results, len(urls)), "results": results}
