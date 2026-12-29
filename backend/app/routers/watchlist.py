"""Saved stocks (watchlist)."""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, get_provider
from app.market_data.base import MarketDataProvider, ProviderError, TickerNotFoundError
from app.market_data.markets import AnalysisPeriod, InvalidTickerError, Market, normalize_ticker
from app.market_data.validation import validate_price_history
from app.models import SavedStock, User
from app.schemas import SavedStockCreate, SavedStockOut

router = APIRouter(prefix="/api/watchlist", tags=["watchlist"])


@router.get("", response_model=list[SavedStockOut])
def list_saved(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[SavedStock]:
    return list(
        db.scalars(select(SavedStock).where(SavedStock.user_id == user.user_id).order_by(SavedStock.created_at.desc()))
    )


@router.get("/sectors")
def watchlist_sectors(user: User = Depends(get_current_user), db: Session = Depends(get_db),
                      provider: MarketDataProvider = Depends(get_provider)) -> dict:
    """The dashboard's sector heatmap: each saved stock's sector (company profile) and its last day's % change (last two closes).
    A stock whose data cannot be fetched is returned with the reason and no numbers."""
    rows = list(db.scalars(select(SavedStock).where(SavedStock.user_id == user.user_id).order_by(SavedStock.created_at)))
    out = []
    for s in rows:
        item: dict = {"saved_stock_id": s.saved_stock_id, "ticker": s.ticker, "market": s.market, "company_name": s.company_name,
                      "sector": None, "day_change": None, "last_close": None, "last_date": None, "currency": None, "reason": None}
        market = Market(s.market)
        try:
            p = provider.get_profile(s.ticker, market)
            item["sector"] = p.sector
            item["company_name"] = p.name or s.company_name
        except Exception as exc:  # the price change can still be shown
            item["reason"] = f"profile unavailable: {exc}"
        try:
            cleaned, _ = validate_price_history(provider.get_price_history(s.ticker, market, AnalysisPeriod.ONE_MONTH))
            bars = [b for b in cleaned.bars if b.close is not None]
            if len(bars) >= 2 and bars[-2].close:
                item.update(day_change=bars[-1].close / bars[-2].close - 1, last_close=bars[-1].close, last_date=bars[-1].date,
                            currency=cleaned.currency)
            else:
                item["reason"] = "fewer than two daily closes"
        except Exception as exc:
            item["reason"] = f"prices unavailable: {exc}"
        out.append(item)
    return {"stocks": out, "count": len(out)}


@router.post("", response_model=SavedStockOut, status_code=status.HTTP_201_CREATED)
def add_saved(
    body: SavedStockCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    provider: MarketDataProvider = Depends(get_provider),
) -> SavedStock:
    try:
        ticker = normalize_ticker(body.ticker, body.market)
    except InvalidTickerError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    existing = db.scalar(
        select(SavedStock).where(
            SavedStock.user_id == user.user_id, SavedStock.ticker == ticker, SavedStock.market == body.market.value
        )
    )
    if existing:
        raise HTTPException(status_code=409, detail=f"{ticker} is already in your watchlist")

    # Confirm the ticker exists on the chosen market before saving it
    try:
        profile = provider.get_profile(ticker, body.market)
    except TickerNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"{ticker} was not found on {body.market.value}") from exc
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=f"Could not verify ticker right now: {exc}") from exc

    saved = SavedStock(user_id=user.user_id, ticker=ticker, market=body.market.value, company_name=profile.name)
    db.add(saved)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"{ticker} is already in your watchlist")
    db.refresh(saved)
    return saved


@router.delete("/{saved_stock_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_saved(saved_stock_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> Response:
    saved = db.scalar(
        select(SavedStock).where(SavedStock.saved_stock_id == saved_stock_id, SavedStock.user_id == user.user_id)
    )
    if saved is None:
        raise HTTPException(status_code=404, detail="Saved stock not found")
    db.delete(saved)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
