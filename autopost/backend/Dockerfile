FROM python:3.12-slim

WORKDIR /app

# Pillow ile metin çizebilmek için font kuralım
RUN apt-get update && apt-get install -y --no-install-recommends \
    fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

# Gerekli Python paketleri (Pillow + boto3 dahil)
RUN pip install --no-cache-dir \
    fastapi uvicorn[standard] requests feedparser pillow boto3 \
    sqlalchemy psycopg[binary] pydantic-settings

COPY . /app

EXPOSE 8000
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000"]


RUN pip install --no-cache-dir \
    fastapi uvicorn[standard] requests feedparser pillow boto3 python-multipart \
    sqlalchemy psycopg[binary] pydantic-settings