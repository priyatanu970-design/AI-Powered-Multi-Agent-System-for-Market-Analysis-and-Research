import os
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker
from app.config import settings

db_url = os.getenv("POSTGRES_URL") or os.getenv("DATABASE_URL") or settings.DATABASE_URL

# SQLAlchemy 2.0 requires 'postgresql://' instead of 'postgres://'
if db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql://", 1)

# On Vercel serverless without an external Postgres URL, use ephemeral /tmp SQLite instead of failing on localhost:5432
if os.getenv("VERCEL") and "localhost" in db_url:
    db_url = "sqlite:////tmp/stock_research.db"

connect_args = {"check_same_thread": False} if db_url.startswith("sqlite") else {}

engine = create_engine(
    db_url,
    connect_args=connect_args,
    pool_pre_ping=True,
    echo=False,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    """
    Dependency that creates a new database session for each request
    and ensures it is cleanly closed after the request completes.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
