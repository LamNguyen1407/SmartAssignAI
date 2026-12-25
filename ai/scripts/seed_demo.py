"""Dựng dữ liệu demo qua API của NestJS; chạy lại không tạo thêm gì.

Đọc `DEMO_PASSWORD`, `MONGODB_URI`, `MONGODB_DB` từ môi trường; không in mật khẩu, cookie hay URI.
pymongo chỉ dùng để nâng vai trò tài khoản, vì đăng ký không cho tự chọn vai trò. Script tạo được
admin nên chỉ chạy với API và MongoDB trên chính máy này, database tên `…_demo` hoặc `…_e2e`.
"""

import argparse
import io
import json
import os
import re
import sys
import time
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from pymongo import MongoClient
from pymongo.collection import Collection
from pymongo.errors import PyMongoError
from pymongo.uri_parser import parse_uri

from evaluation.fixture_zips import FIXTURES_DIR, zip_dir

DEMO_ACCOUNTS = {
    "admin": "demo-admin@example.invalid",
    "lecture": "demo-lecturer@example.invalid",
    "lecture2": "demo-lecturer-2@example.invalid",
    "user": "demo-student@example.invalid",
}
DEMO_COURSE = "Kỹ thuật lập trình (demo)"
DEMO_ASSIGNMENT = "Trạm sạc xe điện (demo)"
DEMO_SECTIONS = {
    "T1": ["3.1", "3.2", "3.3"],
    "S1": [],
    "R1": ["3.2"],
    "R2": [],
    "R3": ["3.2", "3.3"],
}

_NAMES = {
    "admin": "Quản trị demo",
    "lecture": "Giảng viên demo",
    "lecture2": "Giảng viên demo 2",
    "user": "Sinh viên demo",
}
_ROLES = {"admin": "admin", "lecture": "lecture", "lecture2": "lecture", "user": "user"}
_COURSE_OUTCOMES = [
    {"code": "L.O.1", "description": "Viết chương trình có cấu trúc bằng hàm."},
    {"code": "L.O.2", "description": "Dùng kiểu dữ liệu có cấu trúc để giải bài toán."},
    {"code": "L.O.3", "description": "Đọc, kiểm tra và xử lý dữ liệu từ tệp."},
]
_SUBMIT_FILE = "charging.cpp"
_SELF_CHECK_FAULT = "out-peak-boundary"
# Đều biên dịch được và không chạm giới hạn thời gian.
_CLASS_FAULTS = {
    "SV-01": "out-peak-boundary",
    "SV-02": "out-crlf",
    "SV-03": "leak-normalize",
    "SV-04": "pat-cerr",
    "SV-05": "inc-sstream",
}
_LEFT_FOR_THE_PRESENTER = "SV-01"

_LOOPBACK = {"localhost", "127.0.0.1", "::1"}
_DEMO_DB = re.compile(r"_(demo|e2e)\Z")
_REQUIRED_ENV = ("DEMO_PASSWORD", "MONGODB_URI", "MONGODB_DB")
_POLL_S = 2.0


class SeedError(Exception):
    """Lỗi in thẳng cho người chạy: không chứa mật khẩu, cookie hay thân response."""


@dataclass
class SeedReport:
    assignment_id: str = ""
    created: list[str] = field(default_factory=list)
    reused: list[str] = field(default_factory=list)


def require_demo_target(uri: str, db: str) -> None:
    """Chỉ nhận MongoDB trên máy này và database demo; không in URI vì nó có thể có mật khẩu."""
    if not _is_local_mongo(uri):
        print("MONGODB_URI phải trỏ tới MongoDB trên máy này", file=sys.stderr)
        raise SystemExit(2)
    if not _DEMO_DB.search(db):
        print("MONGODB_DB phải kết thúc bằng _demo hoặc _e2e", file=sys.stderr)
        raise SystemExit(2)


def _is_local_mongo(uri: str) -> bool:
    # `mongodb+srv` bị loại trước: parse_uri sẽ tra DNS để tìm host.
    if not uri.startswith("mongodb://"):
        return False
    try:
        nodes = parse_uri(uri)["nodelist"]
    except (PyMongoError, ValueError):
        return False
    return all(host in _LOOPBACK for host, _ in nodes)


class DemoSeeder:
    """Mỗi bước tìm theo tên hoặc email trước, thiếu mới tạo."""

    def __init__(
        self,
        api: httpx.Client,
        users: Collection,
        *,
        password: str,
        fixtures: Path,
        wait_s: float = 300.0,
    ) -> None:
        self._api = api
        self._users = users
        self._password = password
        self._wait_s = wait_s
        self._sample_dir = fixtures / "sample-spec"
        self._solutions_dir = fixtures / "sample-solutions"
        self._config_dir = self._sample_dir / "assessment"
        self._config = json.loads((self._config_dir / "config.json").read_text("utf-8"))
        self._cookies: dict[str, str] = {}
        self._report = SeedReport()

    def run(self) -> SeedReport:
        self._report = SeedReport()
        self.ensure_accounts()
        course_id = self._ensure_course()
        assignment = self._ensure_assignment(course_id)
        self._report.assignment_id = assignment
        self._ensure_spec(assignment)
        self._ensure_check_config(assignment)
        self._ensure_criteria(assignment, self._ensure_test_groups(assignment))
        self._open(assignment)

        self._ensure_consent("user")
        self_check = self._ensure_self_check(assignment)
        own = self._ensure_student_assessment(assignment)
        bulk = self._ensure_class(assignment)
        self._wait_done([self_check, own, *bulk.values()])
        for label, submission in bulk.items():
            if label != _LEFT_FOR_THE_PRESENTER:
                self._ensure_reviewed(submission)
        self._ensure_reviewed(own)
        return self._report

    # ---- tài khoản ----------------------------------------------------------

    def ensure_accounts(self) -> None:
        for account, email in DEMO_ACCOUNTS.items():
            user = self._find_user(email)
            self._note(email, created=user is None)
            if user is None:
                self._call(
                    None,
                    "POST",
                    "/auth/signup",
                    json={
                        "name": _NAMES[account],
                        "username": email.partition("@")[0].replace("-", "_"),
                        "email": email,
                        "password": self._password,
                        "gender": "other",
                    },
                )
                user = self._find_user(email)
                if user is None:
                    raise _other_database(
                        f"; tài khoản {email} vừa được tạo ở database đó, hãy xoá"
                    )
            # Trước khi đăng nhập: vai trò nằm trong JWT.
            if user.get("role") != _ROLES[account]:
                self._users.update_one({"email": email}, {"$set": {"role": _ROLES[account]}})
            self._login(account, email, str(user["_id"]))

    def _find_user(self, email: str) -> dict[str, Any] | None:
        return self._users.find_one({"email": email}, {"role": 1})

    def _login(self, account: str, email: str, user_id: str) -> None:
        body = {"identifier": email, "password": self._password}
        response = self._send(None, "POST", "/auth/login", json=body)
        # Bốn tài khoản dùng chung một client nên cookie được gửi tay, không để trong client.
        self._api.cookies.clear()
        token = response.cookies.get("accessToken")
        if not token:
            raise SeedError("POST /auth/login: response không có cookie accessToken")
        if response.json()["data"]["_id"] != user_id:
            raise _other_database()
        self._cookies[account] = f"accessToken={token}"

    def _ensure_consent(self, account: str) -> None:
        # Tải đề và nộp bài đánh giá đều đòi đồng ý gửi dữ liệu cho nhà cung cấp LLM.
        if self._call(account, "GET", "/me/llm-consent")["consentedAt"] is None:
            self._call(account, "POST", "/me/llm-consent")

    # ---- môn, bài tập lớn, đề -------------------------------------------------

    def _ensure_course(self) -> str:
        courses = self._call("admin", "GET", "/course")
        course = next((c for c in courses if c["name"] == DEMO_COURSE), None)
        self._note(DEMO_COURSE, created=course is None)
        if course is None:
            course = self._call(
                "admin", "POST", "/course", json={"name": DEMO_COURSE, "id": "DEMO-KTLT"}
            )
        merged = _with_missing(course.get("outcomes", []), _COURSE_OUTCOMES)
        if merged is not None:
            self._call(
                "admin",
                "PUT",
                f"/course/{course['_id']}/outcomes",
                json={"outcomes": merged, "revision": course.get("outcomesRevision", 0)},
            )
        return course["_id"]

    def _ensure_assignment(self, course_id: str) -> str:
        found = self._call("lecture", "GET", "/assignments", params={"courseId": course_id})
        assignment = next((a for a in found if a["title"] == DEMO_ASSIGNMENT), None)
        self._note(DEMO_ASSIGNMENT, created=assignment is None)
        if assignment is None:
            assignment = self._call(
                "lecture",
                "POST",
                "/assignments",
                json={
                    "courseId": course_id,
                    "semester": "HK251",
                    "index": 1,
                    "title": DEMO_ASSIGNMENT,
                },
            )
        return assignment["id"]

    def _ensure_spec(self, assignment: str) -> None:
        name = "đề spec.md"
        base = f"/assignments/{assignment}"
        if self._call("lecture", "GET", base)["currentSpecId"]:
            self._note(name, created=False)
            return
        versions = self._call("lecture", "GET", f"{base}/spec-versions")
        spec = next((v for v in versions if v["ingestStatus"] != "failed"), None)
        self._note(name, created=spec is None)
        if spec is None:
            self._ensure_consent("lecture")
            content = (self._sample_dir / "spec.md").read_bytes()
            spec = self._call(
                "lecture",
                "POST",
                f"{base}/spec-versions",
                files={"file": ("spec.md", content, "text/markdown")},
                data={"language": "vi"},
            )
        path = f"{base}/spec-versions/{spec['documentId']}"

        def ready() -> bool:
            nonlocal spec
            spec = self._call("lecture", "GET", path)
            if spec["ingestStatus"] == "failed":
                raise SeedError(f"nạp đề thất bại: {spec['ingestError']['code']}")
            return spec["ingestStatus"] == "ready"

        self._wait("đợi nạp đề", ready)
        identifiers = spec["ingestSummary"]["suggestedProtectedIdentifiers"]
        self._call("lecture", "POST", f"{path}/confirm", json={"protectedIdentifiers": identifiers})

    def _open(self, assignment: str) -> None:
        path = f"/assignments/{assignment}"
        if self._call("lecture", "GET", path)["status"] != "open":
            self._call("lecture", "PATCH", path, json={"status": "open"})

    # ---- cấu hình chấm --------------------------------------------------------

    def _ensure_check_config(self, assignment: str) -> None:
        base = f"/assignments/{assignment}"
        config = self._call("lecture", "GET", f"{base}/check-config")
        self._note("cấu hình kiểm tra", created=not config["ready"])
        if not config["ready"]:
            body = {key: self._config[key] for key in ("compileCommand", "submitFiles", "rules")}
            self._call("lecture", "PUT", f"{base}/check-config", json=body)
        self._note("file khung", created=config["starter"] is None)
        if config["starter"] is None:
            starter = zip_dir(self._config_dir / self._config["starterDir"])
            self._call("lecture", "PUT", f"{base}/starter", files=_zip_file("initial.zip", starter))

    def _ensure_test_groups(self, assignment: str) -> dict[str, str]:
        """Tên nhóm trong config → id."""
        path = f"/assignments/{assignment}/test-groups"
        ids = {group["name"]: group["id"] for group in self._call("lecture", "GET", path)}
        for group in self._config["groups"]:
            name = group["name"]
            self._note(f"nhóm test {name}", created=name not in ids)
            if name in ids:
                continue
            data = {key: group[key] for key in ("name", "visibility", "kind", "compare")}
            # Bỏ trống thì nhóm theo lệnh của bài.
            if group["compileCommand"] != self._config["compileCommand"]:
                data["compileCommand"] = group["compileCommand"]
            content = zip_dir(self._config_dir / group["directory"])
            files = _zip_file(f"{name}.zip", content)
            ids[name] = self._call("lecture", "POST", path, files=files, data=data)["id"]
        return ids

    def _ensure_criteria(self, assignment: str, group_ids: dict[str, str]) -> None:
        base = f"/assignments/{assignment}"
        current = self._call("lecture", "GET", f"{base}/outcomes")
        merged = _with_missing(current["outcomes"], self._config["outcomes"])
        if merged is not None:
            self._call(
                "lecture",
                "PUT",
                f"{base}/outcomes",
                json={
                    "outcomes": merged,
                    "outcomeThreshold": self._config["outcomeThreshold"],
                    "revision": current["revision"],
                },
            )
        existing = {c["code"] for c in self._call("lecture", "GET", f"{base}/criteria")}
        for criterion in self._config["criteria"]:
            code = criterion["code"]
            self._note(f"tiêu chí {code}", created=code not in existing)
            if code in existing:
                continue
            config = criterion["config"]
            if criterion["evidence"] == "tests":
                config = {**config, "groups": [group_ids[name] for name in config["groups"]]}
            body = {**criterion, "config": config, "specSections": DEMO_SECTIONS[code]}
            self._call("lecture", "POST", f"{base}/criteria", json=body)

    # ---- bài nộp ----------------------------------------------------------------

    def _ensure_self_check(self, assignment: str) -> str:
        own = self._own_submissions(assignment, "self_check")
        usable = next((s["id"] for s in own if s["status"] != "failed"), None)
        solution = self._solutions_dir / "faults" / _SELF_CHECK_FAULT
        return self._submit_unless(usable, assignment, "self_check", solution)

    def _ensure_student_assessment(self, assignment: str) -> str:
        # Sinh viên không thấy bài của mình hỏng hay chưa, nên trạng thái đọc bằng giảng viên.
        own = self._own_submissions(assignment, "assessment")
        latest = own[0]["id"] if own else None
        if latest and self._submission(latest)["status"] == "failed":
            latest = None
        return self._submit_unless(
            latest, assignment, "assessment", self._solutions_dir / "reference"
        )

    def _own_submissions(self, assignment: str, mode: str) -> list[dict[str, Any]]:
        params = {"mode": mode, "mine": "true"}
        return self._call("user", "GET", f"/assignments/{assignment}/submissions", params=params)

    def _submit_unless(
        self, existing: str | None, assignment: str, mode: str, solution: Path
    ) -> str:
        self._note(f"bài {mode} của sinh viên", created=existing is None)
        if existing is not None:
            return existing
        content = (solution / _SUBMIT_FILE).read_bytes()
        submission = self._call(
            "user",
            "POST",
            f"/assignments/{assignment}/submissions",
            files={"files": (_SUBMIT_FILE, content, "text/plain")},
            data={"mode": mode},
        )
        return submission["id"]

    def _ensure_class(self, assignment: str) -> dict[str, str]:
        """Nhãn SV-0n → id bài nộp; chỉ tải những bài còn thiếu hoặc đã hỏng."""
        found = self._class_submissions(assignment)
        missing = {label: f for label, f in _CLASS_FAULTS.items() if label not in found}
        for label in _CLASS_FAULTS:
            self._note(f"bài {label}", created=label in missing)
        if missing:
            result = self._call(
                "lecture",
                "POST",
                f"/assignments/{assignment}/submissions/bulk",
                files=_zip_file("lop-demo.zip", self._class_zip(missing)),
                # Vắng mặt nghĩa là không cho AI nhận xét: tiêu chí review sẽ không có mức.
                data={"llmReviewAllowed": "true"},
            )
            if result["skipped"]:
                raise SeedError(f"zip lớp bị bỏ qua {len(result['skipped'])} thư mục")
            found = self._class_submissions(assignment)
        return {label: found[label] for label in _CLASS_FAULTS}

    def _class_submissions(self, assignment: str) -> dict[str, str]:
        params = {"mode": "assessment", "source": "bulk", "latestOnly": "true", "limit": "500"}
        path = f"/assignments/{assignment}/submissions"
        found: dict[str, str] = {}
        for item in self._call("lecture", "GET", path, params=params):
            if item["status"] != "failed":
                found.setdefault(item["studentLabel"], item["id"])
        return found

    def _class_zip(self, faults: dict[str, str]) -> bytes:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            for label, fault in faults.items():
                content = (self._solutions_dir / "faults" / fault / _SUBMIT_FILE).read_bytes()
                archive.writestr(f"{label}/{_SUBMIT_FILE}", content)
        return buffer.getvalue()

    def _submission(self, submission_id: str) -> dict[str, Any]:
        return self._call("lecture", "GET", f"/submissions/{submission_id}")

    def _wait_done(self, submission_ids: list[str]) -> None:
        pending = list(submission_ids)

        def done() -> bool:
            for submission_id in list(pending):
                submission = self._submission(submission_id)
                if submission["status"] == "failed":
                    raise SeedError(f"chấm bài thất bại: {submission['error']['code']}")
                if submission["status"] == "done":
                    pending.remove(submission_id)
            return not pending

        self._wait("đợi chấm bài", done)

    def _ensure_reviewed(self, submission_id: str) -> None:
        submission = self._submission(submission_id)
        if submission["assessmentStatus"] != "draft":
            return
        path = f"/assessments/{submission['assessmentId']}"
        revision = self._call("lecture", "GET", path)["revision"]
        self._call("lecture", "POST", f"{path}/review", json={"revision": revision})

    # ---- dùng chung ----------------------------------------------------------

    def _note(self, name: str, *, created: bool) -> None:
        (self._report.created if created else self._report.reused).append(name)

    def _wait(self, step: str, ready: Callable[[], bool]) -> None:
        deadline = time.monotonic() + self._wait_s
        while not ready():
            if time.monotonic() >= deadline:
                raise SeedError(f"{step}: chưa xong sau {self._wait_s:g} s")
            time.sleep(_POLL_S)

    def _call(self, account: str | None, method: str, path: str, **kwargs: Any) -> Any:
        return self._send(account, method, path, **kwargs).json()

    def _send(self, account: str | None, method: str, path: str, **kwargs: Any) -> httpx.Response:
        headers = {"Cookie": self._cookies[account]} if account else {}
        response = self._api.request(method, path, headers=headers, **kwargs)
        if not response.is_success:
            # Không chép thân lỗi: nó có thể lặp lại dữ liệu đã gửi. `code` là mã cố định.
            raise SeedError(
                f"{method} {path} → HTTP {response.status_code} {_error_code(response)}"
            )
        return response


def _error_code(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ""
    return str(body.get("code", "")) if isinstance(body, dict) else ""


def _other_database(leftover: str = "") -> SeedError:
    return SeedError(f"API ở --base không dùng database trong MONGODB_DB{leftover}")


def _with_missing(current: list[dict], wanted: list[dict]) -> list[dict] | None:
    """Danh sách hiện có cộng mục còn thiếu theo `code`; None khi đã đủ."""
    codes = {item["code"] for item in current}
    missing = [item for item in wanted if item["code"] not in codes]
    return [*current, *missing] if missing else None


def _zip_file(name: str, content: bytes) -> dict[str, tuple[str, bytes, str]]:
    return {"file": (name, content, "application/zip")}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, help="vd http://127.0.0.1:8080/api")
    parser.add_argument("--fixtures", type=Path, default=FIXTURES_DIR)
    args = parser.parse_args(argv)

    missing = [name for name in _REQUIRED_ENV if not os.environ.get(name, "").strip()]
    if missing:
        print(f"Thiếu biến môi trường: {', '.join(missing)}", file=sys.stderr)
        return 2
    uri, db = os.environ["MONGODB_URI"].strip(), os.environ["MONGODB_DB"].strip()
    require_demo_target(uri, db)
    if urlsplit(args.base).hostname not in _LOOPBACK:
        print("--base phải là API trên máy này", file=sys.stderr)
        return 2

    try:
        with (
            MongoClient(uri, serverSelectionTimeoutMS=5000) as mongo,
            httpx.Client(base_url=args.base, timeout=60) as api,
        ):
            report = DemoSeeder(
                api,
                mongo[db]["users"],
                password=os.environ["DEMO_PASSWORD"],
                fixtures=args.fixtures,
            ).run()
    except SeedError as error:
        print(f"Seed dừng: {error}", file=sys.stderr)
        return 1
    except (httpx.HTTPError, PyMongoError) as error:
        # Chỉ tên lỗi: thông báo của pymongo có thể chép lại URI.
        print(f"Seed dừng: {type(error).__name__}", file=sys.stderr)
        return 1
    print(f"Bài tập lớn: {report.assignment_id}")
    print(f"Tạo mới: {', '.join(report.created) or '(không có)'}")
    print(f"Dùng lại: {', '.join(report.reused) or '(không có)'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
