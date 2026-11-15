# syntax=docker/dockerfile:1
# Hub API image built with uv (https://docs.astral.sh/uv/guides/integration/docker/).
FROM python:3.14-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.8 /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev --no-install-project
COPY src ./src
COPY migrations ./migrations
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev

FROM python:3.14-slim
RUN useradd --create-home --uid 10001 ghostrelay
WORKDIR /app
COPY --from=build --chown=ghostrelay:ghostrelay /app /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
USER ghostrelay
EXPOSE 8000
CMD ["ghostrelay-api", "serve"]
