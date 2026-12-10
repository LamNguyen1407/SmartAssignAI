# Service embed cũ (test.py) cho môi trường dev. Build với context là gốc repo:
#   docker compose -f deploy/compose.dev.yml build embed
FROM python:3.11-slim

WORKDIR /app

COPY deploy/embed/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# test.py chỉ import nltk.tokenize.sent_tokenize (lời gọi nằm trong comment) nên không cần tải dữ liệu nltk.
COPY test.py .

# Model MiniLM được tải ở lần chạy đầu và cache vào volume hf-cache.
EXPOSE 8000
CMD ["uvicorn", "test:app", "--host", "0.0.0.0", "--port", "8000"]
