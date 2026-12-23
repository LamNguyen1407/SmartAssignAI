# Image của bước S4: image biên dịch đã ghim, thêm cppcheck. Người dùng, khoá và giới hạn do
# `DockerSandbox` đặt. Build (từ gốc repo; không cần file nào trong thư mục này):
#   docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner
FROM gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779
RUN apt-get update && apt-get install -y --no-install-recommends cppcheck=2.17.1-2 && rm -rf /var/lib/apt/lists/*
