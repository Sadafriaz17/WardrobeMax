import os
from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

# Load variables from .env file
load_dotenv()

# Read full DATABASE_URL directly from .env
DATABASE_URL = os.getenv(
    "DATABASE_URL", 
    "mysql+pymysql://root:SQL%23%212345@localhost:3306/wardrobe_max"
)

# Create SQLAlchemy Engine
engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,  # Automatically check & reconnect if connection drops
    pool_recycle=3600
)

# Session factory for handling DB sessions in API endpoints
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Base class for database models
Base = declarative_base()

# Dependency function to get DB session in FastAPI routes
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()