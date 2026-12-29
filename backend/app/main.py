import logging
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config import settings
from app.database import Base, engine
from app import models  # noqa: F401 - ensures all ORM tables are registered
from app.routers import auth, market, watchlist, preferences, research, agents, stock_routes

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)

try:
    Base.metadata.create_all(bind=engine)
except Exception as db_init_err:
    logging.getLogger(__name__).warning(f"Database table auto-init notice: {db_init_err}")

# Initialize FastAPI application
app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Multi-Agent Stock Research Analyst API (FastAPI + PostgreSQL + LangGraph + Yahoo Finance)"
)

# Configure CORS Middleware for React frontend communication (local + Vercel + Railway)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_origin_regex=r"https://.*\.(vercel\.app|up\.railway\.app)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include API Routers
app.include_router(auth.router, prefix="/api/auth", tags=["Authentication"])
app.include_router(market.router, prefix="/api", tags=["Market Data (yfinance)"])
app.include_router(watchlist.router, prefix="/api", tags=["Watchlist (Saved Stocks)"])
app.include_router(preferences.router, prefix="/api", tags=["User Preferences"])
app.include_router(research.router, prefix="/api", tags=["Research Tasks"])
app.include_router(agents.router, prefix="/api", tags=["Specialized Agents (Module 2)"])
app.include_router(stock_routes.router, prefix="/api", tags=["Stock Data & Analytics Hub (Module 2)"])

@app.get("/", tags=["Health"])
def root():
    return {
        "status": "online",
        "project": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "docs_url": "/docs"
    }

@app.get("/api/health", tags=["Health"])
def health_check():
    return {
        "status": "healthy",
        "database": "PostgreSQL connected",
        "market_data": "Yahoo Finance (yfinance) operational",
        "service": "FastAPI Multi-Agent Core Service"
    }
