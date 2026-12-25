"""Run a command with .env.production loaded into its environment, without printing any value.

Usage (from the repo root): cd worker && uv run python ../scripts/with_prod_env.py -- <command> [args...]
Arguments may contain {NAME}; it is filled in here, never echoed.
"""
import os
import re
import subprocess
import sys
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    path = ROOT / ".env.production"
    if not path.exists():
        print(".env.production is missing (see NEEDS_YOU.md)", file=sys.stderr)
        return 2
    values = {k: v for k, v in dotenv_values(path).items() if v is not None}
    args = sys.argv[1:]
    if args[:1] == ["--"]:
        args = args[1:]
    if not args:
        print("usage: with_prod_env.py -- <command> [args...]", file=sys.stderr)
        return 2
    wanted = {name for a in args for name in re.findall(r"\{([A-Z0-9_]+)\}", a)}
    missing = sorted(wanted - values.keys())
    if missing:
        print(f"missing in .env.production: {', '.join(missing)}", file=sys.stderr)
        return 2
    filled = [re.sub(r"\{([A-Z0-9_]+)\}", lambda m: values[m.group(1)], a) for a in args]
    # Drop app settings inherited from the local .env (make exports them), so a key missing from
    # .env.production fails loudly instead of silently pointing at local services.
    app_prefixes = ("S3_", "SUPABASE_", "DATABASE_URL", "PUBLIC_APP_URL", "NEXT_PUBLIC_", "SMOKE_TEST_EMAIL")
    inherited = {k: v for k, v in os.environ.items() if not k.startswith(app_prefixes)}
    env = {**inherited, **values}
    return subprocess.run(filled, env=env, cwd=ROOT).returncode


if __name__ == "__main__":
    sys.exit(main())
