"""Placeholder worker loop. The real job loop arrives in task 1.4."""
import time

from app.config import APP_NAME


def main() -> None:
    print(f"{APP_NAME} worker started (placeholder loop)", flush=True)
    while True:
        time.sleep(3)


if __name__ == "__main__":
    main()
