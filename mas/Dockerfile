FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    MCP_SERVER_URL=http://backend:8080/sse \
    POLL_INTERVAL=2.0

RUN groupadd --system astra && useradd --system --gid astra --create-home astra

WORKDIR /app

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY --chown=astra:astra . /app/mas/

USER astra

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD ["python", "-c", "import sys; data = open('/proc/1/cmdline', 'rb').read(); sys.exit(0 if b'mas.main' in data else 1)"]

CMD ["python", "-m", "mas.main"]
