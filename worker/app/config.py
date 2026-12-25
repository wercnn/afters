"""Worker settings, read from the environment (.env at the repo root)."""
import os
from pathlib import Path

from dotenv import load_dotenv

# Name lives here and in web/lib/config.ts only.
APP_NAME = "Afters"

load_dotenv(Path(__file__).resolve().parents[2] / ".env")


def env(name: str, default: str | None = None) -> str:
    value = os.environ.get(name, default)
    if value is None:
        raise RuntimeError(f"Missing environment variable {name}")
    return value
