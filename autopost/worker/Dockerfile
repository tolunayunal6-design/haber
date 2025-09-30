FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir requests feedparser pillow sqlalchemy psycopg[binary]
COPY . /app
CMD ["python","worker.py"]
