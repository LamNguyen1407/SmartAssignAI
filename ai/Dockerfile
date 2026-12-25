FROM python:3.12-slim

WORKDIR /srv/ai

# Chỉ COPY từng thư mục cần chạy: .env, data/private, tests/, spikes/ không bao giờ vào image.
COPY pyproject.toml ./
COPY app/ app/
COPY pipelines/ pipelines/
COPY jobs/ jobs/
COPY cpp/ cpp/
COPY runner/ runner/
COPY evaluation/ evaluation/
COPY contracts/ contracts/

RUN pip install --no-cache-dir .

RUN useradd --create-home --uid 10001 app
USER app

EXPOSE 8100

# ai-api. ai-worker chạy cùng image bằng: python -m jobs.worker
# Không dùng access log của uvicorn: nó in cả đường dẫn, mà `DELETE /v1/assessments/{id}` không được để
# lại id trong log. `RequestIdMiddleware` đã ghi `http_request`.
CMD ["uvicorn", "app.api:create_app", "--factory", "--host", "0.0.0.0", "--port", "8100", "--no-access-log"]
