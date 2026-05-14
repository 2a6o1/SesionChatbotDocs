import sys
import os
from pathlib import Path

# Add the project root to the Python path
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.append(str(PROJECT_ROOT))

# Load environment variables
from dotenv import load_dotenv
load_dotenv()

# Create the engine with ABSOLUTE path
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
DB_PATH = PROJECT_ROOT / "app.db"
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DB_PATH}")
engine = create_engine(DATABASE_URL)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Import Base metadata
try:
    from app.models import Base
except Exception as e:
    raise Exception("Failed to import Base from app.models") from e

def init_db():
    """Create all tables defined in Base.metadata."""
    Base.metadata.create_all(bind=engine)
    print("Database tables created successfully.")

if __name__ == "__main__":
    init_db()