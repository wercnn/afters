# Worker image for Railway (ADR-0008). Railway builds this from the `worker` root directory.
FROM python:3.12-slim

# uv from its official image, pinned, so builds are reproducible.
COPY --from=ghcr.io/astral-sh/uv:0.12.23 /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PYTHONUNBUFFERED=1 \
    PATH=/app/.venv/bin:$PATH

WORKDIR /app

# Dependencies first, so code changes don't reinstall them. Dev dependencies (pytest) stay out.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY app ./app

# Run as an unprivileged user.
RUN useradd --system --no-create-home worker
USER worker

# Settings come from Railway's service variables; there is no .env file in the image.
CMD ["python", "-m", "app.main"]
