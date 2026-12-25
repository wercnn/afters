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
    # Production values override anything inherited (e.g. local .env vars exported by make).
    env = {**os.environ, **values}
    return subprocess.run(filled, env=env, cwd=ROOT).returncode


if __name__ == "__main__":
    sys.exit(main())
