"""Đẩy một file đề vào GridFS rồi nhờ `ai-api` nạp; in `{documentId, assignmentId, jobId, status}`.

Dùng cho runbook trên máy (chỉ cần mongo + ai-api + ai-worker). Đọc `AI_SERVICE_TOKEN`,
`MONGODB_URI`, `MONGODB_DB` từ môi trường; không in token hay URI.
"""

import argparse
import json
import os
import sys
import time
import uuid
from pathlib import Path

import httpx
from bson import ObjectId
from gridfs import GridFSBucket
from pymongo import MongoClient

WAIT_S = 120
REQUIRED_ENV = ("AI_SERVICE_TOKEN", "MONGODB_URI", "MONGODB_DB")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8100")
    parser.add_argument("--file", required=True, type=Path)
    parser.add_argument("--format", required=True, choices=["md", "pdf", "docx", "txt"])
    parser.add_argument("--course-name", default="Môn học thử")
    parser.add_argument("--assignment-title", default="Bài tập thử")
    args = parser.parse_args(argv)

    missing = [name for name in REQUIRED_ENV if not os.environ.get(name, "").strip()]
    if missing:
        print(f"Thiếu biến môi trường: {', '.join(missing)}", file=sys.stderr)
        return 2
    token = os.environ["AI_SERVICE_TOKEN"].strip()

    client = MongoClient(os.environ["MONGODB_URI"].strip(), serverSelectionTimeoutMS=5000)
    try:
        bucket = GridFSBucket(client[os.environ["MONGODB_DB"].strip()], bucket_name="documents")
        storage_id = bucket.upload_from_stream(args.file.name, args.file.read_bytes())
    finally:
        client.close()

    document_id, assignment_id, course_id = (str(ObjectId()) for _ in range(3))
    body = {
        "kind": "spec",
        "documentId": document_id,
        "assignmentId": assignment_id,
        "courseId": course_id,
        "storageId": str(storage_id),
        "version": 1,
        "format": args.format,
        "filename": args.file.name,
        "language": "vi",
        "context": {"courseName": args.course_name, "assignmentTitle": args.assignment_title},
    }
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Request-Id": f"dev-ingest-{uuid.uuid4().hex[:12]}",
    }
    with httpx.Client(base_url=args.base_url, headers=headers, timeout=30) as http:
        accepted = http.post("/v1/ingestions", json=body)
        accepted.raise_for_status()
        job_id = accepted.json()["jobId"]
        deadline = time.monotonic() + WAIT_S
        status = "queued"
        while time.monotonic() < deadline:
            job = http.get(f"/v1/jobs/{job_id}")
            job.raise_for_status()
            status = job.json()["status"]
            if status in ("succeeded", "failed"):
                break
            time.sleep(1)
    print(
        json.dumps(
            {
                "documentId": document_id,
                "assignmentId": assignment_id,
                "jobId": job_id,
                "status": status,
            }
        )
    )
    return 0 if status == "succeeded" else 1


if __name__ == "__main__":
    raise SystemExit(main())
