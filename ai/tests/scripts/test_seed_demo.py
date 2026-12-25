"""Seed demo: chạy lại không nhân đôi, không chạm database khác, không lộ mật khẩu (M6g Task 1)."""

import dataclasses
import io
import json
import re
import uuid
import zipfile
from email import message_from_bytes
from functools import partial
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Self

import httpx
import pytest
from bson import ObjectId
from pymongo import MongoClient

from scripts import seed_demo
from scripts.seed_demo import DEMO_ACCOUNTS, DEMO_ASSIGNMENT, DEMO_COURSE, DEMO_SECTIONS, DemoSeeder

PASSWORD = "Gia-Mat-Khau-1!"
COOKIE = "cookie-gia-"
FIXTURES = Path(__file__).resolve().parents[2] / "evaluation" / "fixtures"
SAFE_URI = "mongodb://127.0.0.1:27017/?directConnection=true"
LABELS = [f"SV-0{n}" for n in range(1, 6)]
CREATE_ROUTES = re.compile(
    r"^/(auth/signup|course|assignments|me/llm-consent"
    r"|assignments/\w+/(spec-versions|test-groups|criteria|submissions|submissions/bulk))$"
)


@dataclasses.dataclass
class Call:
    method: str
    path: str
    role: str | None
    form: dict[str, Any]


class FakeUsers:
    """Collection `users` chung với NestJS giả."""

    def __init__(self) -> None:
        self.docs: list[dict[str, Any]] = []
        self.updates: list[tuple[dict, dict]] = []

    def find_one(self, query: dict, _projection: dict | None = None) -> dict | None:
        return next((d for d in self.docs if d["email"] == query["email"]), None)

    def update_one(self, query: dict, update: dict) -> None:
        self.updates.append((query, update))
        self.find_one(query).update(update["$set"])


class FakeNest:
    """NestJS trong bộ nhớ: giữ đúng các luật mà seed phải tuân (quyền, revision, thứ tự)."""

    def __init__(self) -> None:
        self.users = FakeUsers()
        self.api_users = self.users.docs
        self.calls: list[Call] = []
        self.courses: list[dict] = []
        self.assignment: dict | None = None
        self.outcomes = {"outcomes": [], "revision": 0}
        self.config = {"compileCommand": None, "submitFiles": [], "starter": None, "ready": False}
        self.specs: list[dict] = []
        self.groups: list[dict] = []
        self.criteria: list[dict] = []
        self.submissions: list[dict] = []
        self.assessments: dict[str, dict] = {}
        self.consented: set[str] = set()
        self.ingest = "ready"
        self.check = "done"

    def client(self) -> httpx.Client:
        return httpx.Client(
            base_url="http://127.0.0.1:8080/api", transport=httpx.MockTransport(self.handle)
        )

    def handle(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix("/api")
        email = request.headers.get("cookie", "").partition(COOKIE)[2]
        user = next((d for d in self.api_users if d["email"] == email), None)
        form = _form(request)
        self.calls.append(Call(request.method, path, user and user["role"], form))
        if path == "/auth/signup":
            # Luật của `UserSignUpDto` ở backend.
            if not re.fullmatch(r"[a-zA-Z0-9_]{4,20}", form["username"]):
                return httpx.Response(400, json={"message": ["username"]})
            if any(d["email"] == form["email"] for d in self.api_users):
                return httpx.Response(400, json={"message": "exists"})
            self.api_users.append({"_id": ObjectId(), "role": "user", **form})
            return httpx.Response(201, json={})
        if path == "/auth/login":
            found = next((d for d in self.api_users if d["email"] == form["identifier"]), None)
            if not found or found["password"] != form["password"]:
                return httpx.Response(400, json={"message": "Invalid password"})
            return httpx.Response(
                201,
                json={"data": {"_id": str(found["_id"])}},
                headers={"set-cookie": f"accessToken={COOKIE}{found['email']}; Path=/; HttpOnly"},
            )
        if user is None:
            return httpx.Response(401, json={})
        for method, pattern, role, handler in self._routes():
            match = re.fullmatch(pattern, path)
            if request.method == method and match:
                if role and user["role"] not in role:
                    return httpx.Response(403, json={"message": "Forbidden"})
                status, body = handler(user, form, request.url.params, *match.groups())
                return httpx.Response(status, json=body)
        return httpx.Response(404, json={"message": path})

    def _routes(self) -> list[tuple]:
        staff = ("lecture", "admin")
        a = r"/assignments/\w+"
        return [
            ("GET", "/course", None, lambda *_: (200, self.courses)),
            ("POST", "/course", ("admin",), self._create_course),
            ("PUT", r"/course/\w+/outcomes", staff, self._put_course_outcomes),
            ("GET", "/me/llm-consent", None, self._consent_status),
            ("POST", "/me/llm-consent", None, self._consent),
            ("GET", "/assignments", None, self._list_assignments),
            ("POST", "/assignments", staff, self._create_assignment),
            ("GET", a, None, lambda *_: (200, self.assignment)),
            ("PATCH", a, staff, self._patch_assignment),
            ("GET", f"{a}/spec-versions", staff, lambda *_: (200, self.specs)),
            ("POST", f"{a}/spec-versions", staff, self._upload_spec),
            ("GET", rf"{a}/spec-versions/(\w+)", staff, self._get_spec),
            ("POST", rf"{a}/spec-versions/(\w+)/confirm", staff, self._confirm_spec),
            ("GET", f"{a}/outcomes", staff, lambda *_: (200, self.outcomes)),
            ("PUT", f"{a}/outcomes", staff, self._put_outcomes),
            ("GET", f"{a}/check-config", None, lambda *_: (200, self.config)),
            ("PUT", f"{a}/check-config", staff, self._put_config),
            ("PUT", f"{a}/starter", staff, self._put_starter),
            ("GET", f"{a}/test-groups", None, lambda *_: (200, self.groups)),
            ("POST", f"{a}/test-groups", staff, self._create_group),
            ("GET", f"{a}/criteria", staff, lambda *_: (200, self.criteria)),
            ("POST", f"{a}/criteria", staff, self._create_criterion),
            ("GET", f"{a}/submissions", None, self._list_submissions),
            ("POST", f"{a}/submissions", ("user",), self._submit),
            ("POST", f"{a}/submissions/bulk", staff, self._bulk),
            ("GET", r"/submissions/(\w+)", None, self._get_submission),
            ("GET", r"/assessments/(\w+)", staff, lambda *a: (200, self.assessments[a[3]])),
            ("POST", r"/assessments/(\w+)/review", staff, self._review),
        ]

    def _create_course(self, _user, form, _q):
        course = {"_id": str(ObjectId()), "outcomes": [], "outcomesRevision": 0, **form}
        self.courses.append(course)
        return 201, course

    def _put_course_outcomes(self, _user, form, _q):
        course = self.courses[0]
        if form.get("revision") != course["outcomesRevision"]:
            return 409, {"code": "edit_conflict"}
        course["outcomes"] = form["outcomes"]
        course["outcomesRevision"] += 1
        return 200, course

    def _consent_status(self, user, _form, _q):
        return 200, {"consentedAt": "x" if user["email"] in self.consented else None}

    def _consent(self, user, _form, _q):
        self.consented.add(user["email"])
        return 200, {}

    def _list_assignments(self, _user, _form, _q):
        return 200, [self.assignment] if self.assignment else []

    def _create_assignment(self, user, form, _q):
        self.assignment = {
            "id": str(ObjectId()),
            "status": "draft",
            "currentSpecId": None,
            "lecturerIds": [str(user["_id"])],
            **form,
        }
        return 201, self.assignment

    def _patch_assignment(self, _user, form, _q):
        if not self.assignment["currentSpecId"]:
            return 409, {"code": "spec_not_confirmed"}
        self.assignment.update(form)
        return 200, self.assignment

    def _upload_spec(self, user, form, _q):
        if user["email"] not in self.consented:
            return 409, {"code": "llm_consent_required"}
        assert form["file"][0] == "spec.md"
        spec = {"documentId": str(ObjectId()), "ingestStatus": "queued", "ingestError": None}
        self.specs.insert(0, spec)
        return 201, spec

    def _get_spec(self, _user, _form, _q, document_id):
        spec = next(s for s in self.specs if s["documentId"] == document_id)
        spec["ingestStatus"] = self.ingest
        if self.ingest == "failed":
            spec["ingestError"] = {"code": "no_text", "message": ""}
        spec["ingestSummary"] = {"suggestedProtectedIdentifiers": ["calculateFee"]}
        return 200, spec

    def _confirm_spec(self, _user, form, _q, document_id):
        assert form["protectedIdentifiers"] == ["calculateFee"]
        self.assignment["currentSpecId"] = document_id
        return 200, self.assignment

    def _put_outcomes(self, _user, form, _q):
        if form.get("revision") != self.outcomes["revision"]:
            return 409, {"code": "edit_conflict"}
        known = {o["code"] for o in self.courses[0]["outcomes"]}
        if not {c for o in form["outcomes"] for c in o["courseOutcomeCodes"]} <= known:
            return 400, {"code": "unknown_course_outcome"}
        self.outcomes = {**form, "revision": form["revision"] + 1}
        return 200, self.outcomes

    def _put_config(self, _user, form, _q):
        self.config.update(form, ready=True)
        return 200, self.config

    def _put_starter(self, _user, form, _q):
        assert "charging.h" in _names(form["file"][1])
        self.config["starter"] = {"filename": form["file"][0]}
        return 200, self.config["starter"]

    def _create_group(self, _user, form, _q):
        if form["kind"] == "driver" and not form.get("compileCommand"):
            return 400, {"code": "invalid_test_group"}
        group = {"id": str(ObjectId()), **{k: v for k, v in form.items() if k != "file"}}
        self.groups.append(group)
        return 201, group

    def _create_criterion(self, _user, form, _q):
        if any(c["code"] == form["code"] for c in self.criteria):
            return 409, {"code": "criterion_exists"}
        if not set(form["outcomeCodes"]) <= {o["code"] for o in self.outcomes["outcomes"]}:
            return 400, {"code": "unknown_outcome"}
        if not set(form["config"].get("groups", [])) <= {g["id"] for g in self.groups}:
            return 400, {"code": "unknown_test_group"}
        self.criteria.append(form)
        return 201, form

    def _add_submission(self, mode: str, source: str, owner: str, content: bytes) -> dict:
        item = {
            "id": str(ObjectId()),
            "mode": mode,
            "source": source,
            "status": "queued",
            "studentLabel": owner,
            "content": content,
            "assessmentId": None,
            "assessmentStatus": None,
            "error": None,
        }
        self.submissions.insert(0, item)
        return item

    def _submit(self, user, form, _q):
        if self.assignment["status"] != "open":
            return 404, {}
        if form["mode"] == "assessment" and user["email"] not in self.consented:
            return 409, {"code": "llm_consent_required"}
        name, content = form["files"]
        assert name == "charging.cpp"
        return 201, _public(self._add_submission(form["mode"], "student", user["email"], content))

    def _bulk(self, _user, form, _q):
        if len(self.criteria) != len(DEMO_SECTIONS):
            return 409, {"code": "assessment_not_ready"}
        with zipfile.ZipFile(io.BytesIO(form["file"][1])) as archive:
            for name in archive.namelist():
                label, file = name.split("/")
                assert file == "charging.cpp"
                self._add_submission("assessment", "bulk", label, archive.read(name))
        return 201, {"skipped": []}

    def _list_submissions(self, user, _form, query):
        items = [s for s in self.submissions if s["mode"] == query["mode"]]
        if query.get("mine") == "true":
            items = [s for s in items if s["studentLabel"] == user["email"]]
        if query.get("source"):
            items = [s for s in items if s["source"] == query["source"]]
        items = [_public(s) for s in items]
        if user["role"] == "user" and query["mode"] == "assessment":  # che như D54
            items = [{**s, "status": "queued", "assessmentStatus": "pending"} for s in items]
        return 200, items

    def _get_submission(self, _user, _form, _q, submission_id):
        item = next(s for s in self.submissions if s["id"] == submission_id)
        if item["status"] == "queued":
            item["status"] = self.check
            if self.check == "failed":
                item["error"] = {"code": "internal_error", "message": ""}
            elif self.check == "done" and item["mode"] == "assessment":
                assessment = {"id": str(ObjectId()), "status": "draft", "revision": 0}
                self.assessments[assessment["id"]] = assessment
                item["assessmentId"] = assessment["id"]
        if item["assessmentId"]:
            item["assessmentStatus"] = self.assessments[item["assessmentId"]]["status"]
        return 200, _public(item)

    def _review(self, _user, form, _q, assessment_id):
        assessment = self.assessments[assessment_id]
        if form.get("revision") != assessment["revision"]:
            return 409, {"code": "assessment_conflict"}
        if assessment["status"] == "released":
            return 409, {"code": "assessment_released"}
        assessment.update(status="reviewed", revision=assessment["revision"] + 1)
        return 200, assessment

    def assessment_of(self, label: str) -> dict:
        [item] = [
            s for s in self.submissions if s["studentLabel"] == label and s["mode"] == "assessment"
        ]
        return self.assessments[item["assessmentId"]]


def _public(item: dict) -> dict:
    return {key: value for key, value in item.items() if key != "content"}


def _names(data: bytes) -> list[str]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return archive.namelist()


def _form(request: httpx.Request) -> dict[str, Any]:
    body, content_type = request.read(), request.headers.get("content-type", "")
    if content_type.startswith("application/json"):
        return json.loads(body)
    if not content_type.startswith("multipart/"):
        return {}
    parts = message_from_bytes(b"Content-Type: " + content_type.encode() + b"\r\n\r\n" + body)
    form: dict[str, Any] = {}
    for part in parts.get_payload():
        name = part.get_param("name", header="content-disposition")
        content = part.get_payload(decode=True)
        form[name] = (part.get_filename(), content) if part.get_filename() else content.decode()
    return form


class FakeClock:
    def __init__(self) -> None:
        self.now = 0.0

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> FakeClock:
    fake = FakeClock()
    monkeypatch.setattr(
        seed_demo, "time", SimpleNamespace(monotonic=fake.monotonic, sleep=fake.sleep)
    )
    return fake


@pytest.fixture
def nest() -> FakeNest:
    return FakeNest()


def seed(nest: FakeNest, *, wait_s: float = 300.0) -> seed_demo.SeedReport:
    with nest.client() as api:
        return DemoSeeder(
            api, nest.users, password=PASSWORD, fixtures=FIXTURES, wait_s=wait_s
        ).run()


@pytest.fixture
def run_main(nest: FakeNest, monkeypatch: pytest.MonkeyPatch) -> Any:
    monkeypatch.setenv("DEMO_PASSWORD", PASSWORD)
    monkeypatch.setenv("MONGODB_URI", SAFE_URI)
    monkeypatch.setenv("MONGODB_DB", "smartassign_demo")
    transport = httpx.MockTransport(nest.handle)
    monkeypatch.setattr(seed_demo.httpx, "Client", partial(httpx.Client, transport=transport))
    monkeypatch.setattr(
        seed_demo, "MongoClient", lambda *_, **__: _FakeMongo({"users": nest.users})
    )
    return lambda base="http://127.0.0.1:8080/api": seed_demo.main(["--base", base])


class _FakeMongo:
    def __init__(self, collections: dict) -> None:
        self._collections = collections

    def __getitem__(self, _name: str) -> dict:
        return self._collections

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None


def test_seed_creates_everything_once(nest: FakeNest) -> None:
    report = seed(nest)

    assert report.assignment_id == nest.assignment["id"]
    assert {*DEMO_ACCOUNTS.values(), DEMO_COURSE, DEMO_ASSIGNMENT, "đề spec.md"} <= set(
        report.created
    )
    assert report.reused == []
    assert {d["email"]: d["role"] for d in nest.users.docs} == {
        DEMO_ACCOUNTS["admin"]: "admin",
        DEMO_ACCOUNTS["lecture"]: "lecture",
        DEMO_ACCOUNTS["lecture2"]: "lecture",
        DEMO_ACCOUNTS["user"]: "user",
    }
    assert len(nest.users.updates) == 3
    lecturer = nest.users.find_one({"email": DEMO_ACCOUNTS["lecture"]})
    assert nest.assignment["lecturerIds"] == [str(lecturer["_id"])]
    assert nest.assignment["status"] == "open"
    assert [o["code"] for o in nest.courses[0]["outcomes"]] == ["L.O.1", "L.O.2", "L.O.3"]
    assert {c["code"]: c["specSections"] for c in nest.criteria} == DEMO_SECTIONS
    assert any("3.2" in c["specSections"] for c in nest.criteria)
    [tests] = [c for c in nest.criteria if c["evidence"] == "tests"]
    assert tests["config"] == {"groups": [g["id"] for g in nest.groups]}
    assert [g["visibility"] for g in nest.groups] == ["public", "public", "hidden"]
    by_student = {
        s["mode"]: s["content"]
        for s in nest.submissions
        if s["studentLabel"] == DEMO_ACCOUNTS["user"]
    }
    solutions = FIXTURES / "sample-solutions"
    assert by_student["assessment"] == (solutions / "reference" / "charging.cpp").read_bytes()
    assert by_student["self_check"] != by_student["assessment"]


def test_seed_is_idempotent(nest: FakeNest) -> None:
    first = seed(nest)
    nest.calls.clear()
    nest.users.updates.clear()

    second = seed(nest)

    writes = {(c.method, c.path) for c in nest.calls if c.method != "GET"}
    assert writes == {("POST", "/auth/login")}
    assert second.created == []
    assert nest.users.updates == []
    assert second.assignment_id == first.assignment_id
    assert set(second.reused) == set(first.created)


def test_seed_resumes_an_interrupted_run(nest: FakeNest) -> None:
    nest.ingest = "running"
    with pytest.raises(seed_demo.SeedError):
        seed(nest, wait_s=5)
    nest.ingest = "ready"
    nest.check = "failed"
    with pytest.raises(seed_demo.SeedError, match="internal_error"):
        seed(nest)
    nest.check = "done"

    seed(nest)

    assert len(nest.specs) == 1
    assert len(nest.courses) == 1
    assert len(nest.criteria) == len(DEMO_SECTIONS)
    done = [s["studentLabel"] for s in nest.submissions if s["status"] == "done"]
    assert sorted(done) == sorted([*LABELS, *[DEMO_ACCOUNTS["user"]] * 2])


def test_bulk_upload_allows_the_llm_review(nest: FakeNest) -> None:
    seed(nest)

    [upload] = [c for c in nest.calls if c.path.endswith("/bulk")]
    assert upload.role == "lecture"
    assert upload.form["llmReviewAllowed"] == "true"
    faults = FIXTURES / "sample-solutions" / "faults"
    with zipfile.ZipFile(io.BytesIO(upload.form["file"][1])) as archive:
        contents = {name: archive.read(name) for name in archive.namelist()}
    assert contents == {
        f"{label}/charging.cpp": (faults / fault / "charging.cpp").read_bytes()
        for label, fault in zip(
            LABELS,
            ["out-peak-boundary", "out-crlf", "leak-normalize", "pat-cerr", "inc-sstream"],
            strict=True,
        )
    }


def test_seed_leaves_five_reviewed(nest: FakeNest) -> None:
    seed(nest)
    reviewed = [*LABELS[1:], DEMO_ACCOUNTS["user"]]
    assert [nest.assessment_of(label)["status"] for label in reviewed] == ["reviewed"] * 5
    assert nest.assessment_of("SV-01")["status"] == "draft"

    student = nest.assessment_of(DEMO_ACCOUNTS["user"])
    student.update(status="released", revision=7)
    seed(nest)

    assert (student["status"], student["revision"]) == ("released", 7)


@pytest.mark.parametrize(
    ("uri", "db", "variable"),
    [
        ("mongodb+srv://u:bimat@cluster.example.net", "smartassign_demo", "MONGODB_URI"),
        ("mongodb://u:bimat@db.example.net:27017", "smartassign_demo", "MONGODB_URI"),
        ("mongodb://u:bimat@127.0.0.1,db.example.net", "smartassign_demo", "MONGODB_URI"),
        ("mongodb://127.0.0.1:bimat", "smartassign_demo", "MONGODB_URI"),
        ("bimat", "smartassign_demo", "MONGODB_URI"),
        (SAFE_URI, "smartassign", "MONGODB_DB"),
        (SAFE_URI, "smartassign_demo2", "MONGODB_DB"),
        (SAFE_URI, "smartassign_demo\n", "MONGODB_DB"),
    ],
)
def test_seed_refuses_other_databases(
    nest: FakeNest,
    run_main: Any,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    uri: str,
    db: str,
    variable: str,
) -> None:
    with pytest.raises(SystemExit) as refused:
        seed_demo.require_demo_target(uri, db)
    assert refused.value.code == 2

    monkeypatch.setenv("MONGODB_URI", uri)
    # Khoảng trắng ở đầu, cuối biến bị cắt như mọi script khác.
    if db == db.strip():
        monkeypatch.setenv("MONGODB_DB", db)
        with pytest.raises(SystemExit) as refused:
            run_main()
        assert refused.value.code == 2
    assert nest.calls == []
    assert nest.users.updates == []
    output = "".join(capsys.readouterr())
    assert variable in output
    assert uri not in output and "bimat" not in output and "example.net" not in output


@pytest.mark.parametrize("db", ["smartassign_demo", "smartassign_e2e"])
@pytest.mark.parametrize("host", ["127.0.0.1:27017", "localhost", "[::1]:27017"])
def test_seed_accepts_local_demo_databases(host: str, db: str) -> None:
    seed_demo.require_demo_target(f"mongodb://{host}/?directConnection=true", db)


def test_seed_refuses_a_remote_api(
    nest: FakeNest, run_main: Any, capsys: pytest.CaptureFixture[str]
) -> None:
    assert run_main("https://demo.example.net/api") == 2
    assert nest.calls == []
    assert "--base" in capsys.readouterr().err


def test_seed_stops_when_the_api_uses_another_database(nest: FakeNest) -> None:
    nest.api_users = []
    with pytest.raises(seed_demo.SeedError, match="MONGODB_DB") as refused:
        seed(nest)
    assert len(nest.api_users) == 1  # dừng sau tài khoản đầu, chưa ai được nâng quyền
    # Tài khoản đó nằm lại ở database kia: người chạy phải biết để xoá.
    assert DEMO_ACCOUNTS["admin"] in str(refused.value)
    assert nest.users.updates == []

    # Hai database cùng có tài khoản demo: id khác nhau.
    nest = FakeNest()
    seed(nest)
    nest.api_users = [{**doc, "_id": ObjectId()} for doc in nest.users.docs]
    with pytest.raises(seed_demo.SeedError, match="MONGODB_DB"):
        seed(nest)


def test_seed_never_prints_password(
    nest: FakeNest, run_main: Any, capsys: pytest.CaptureFixture[str]
) -> None:
    assert run_main() == 0
    printed = capsys.readouterr()
    assert nest.assignment["id"] in printed.out and DEMO_COURSE in printed.out

    nest.users.docs[0]["password"] = "mat-khau-cu"
    assert run_main() == 1
    failed = capsys.readouterr()
    assert "/auth/login" in failed.err

    output = printed.out + printed.err + failed.out + failed.err
    assert PASSWORD not in output and "mat-khau-cu" not in output and COOKIE not in output


@pytest.mark.parametrize("name", ["DEMO_PASSWORD", "MONGODB_URI", "MONGODB_DB"])
def test_seed_missing_env_exit_2(
    nest: FakeNest,
    run_main: Any,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    name: str,
) -> None:
    monkeypatch.delenv(name)
    assert run_main() == 2
    assert name in capsys.readouterr().err
    assert nest.calls == []


def test_seed_times_out_waiting_for_ingestion(nest: FakeNest, clock: FakeClock) -> None:
    nest.ingest = "queued"
    with pytest.raises(seed_demo.SeedError, match="đợi nạp đề"):
        seed(nest, wait_s=5)
    assert 5 <= clock.now < 10


def test_seed_reports_a_failed_ingestion(nest: FakeNest) -> None:
    nest.ingest = "failed"
    with pytest.raises(seed_demo.SeedError, match="no_text"):
        seed(nest)


@pytest.mark.mongo
def test_role_promotion_on_real_mongo(mongo_uri: str) -> None:
    nest = FakeNest()
    with MongoClient(mongo_uri) as client:
        name = f"t_{uuid.uuid4().hex[:12]}_demo"
        users = client[name]["users"]
        users.insert_one({"email": "khac@example.invalid", "role": "user"})

        class Signups(list):
            """NestJS giả ghi tài khoản thẳng vào MongoDB thật."""

            def append(self, doc: dict) -> None:
                super().append(doc)
                users.insert_one(dict(doc))

        nest.api_users = Signups()
        try:
            with nest.client() as api:
                seeder = DemoSeeder(api, users, password=PASSWORD, fixtures=FIXTURES)
                assert seeder.ensure_accounts() is None
                seeder.ensure_accounts()
            roles = {doc["email"]: doc["role"] for doc in users.find()}
        finally:
            client.drop_database(name)
    assert roles == {
        "khac@example.invalid": "user",
        DEMO_ACCOUNTS["admin"]: "admin",
        DEMO_ACCOUNTS["lecture"]: "lecture",
        DEMO_ACCOUNTS["lecture2"]: "lecture",
        DEMO_ACCOUNTS["user"]: "user",
    }
