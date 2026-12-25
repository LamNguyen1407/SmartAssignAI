"""Cổng kiểm trước khi mở công khai: chỉ qua khi thấy đúng điều phải thấy (M6f Task 4, F16)."""

import threading
import time
from collections import Counter
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler

import httpx
import pytest
from local_http import reply, serve

from scripts import public_gate

PASSWORD = "Gia-Mat-Khau-1!"
BASE = "https://demo.example.test/api"
SECURE = "Path=/; HttpOnly; Secure; SameSite=Strict"
COOKIES = (
    ("Set-Cookie", f"accessToken=cookie-gia; {SECURE}"),
    ("Set-Cookie", f"refreshToken=cookie-gia; {SECURE}"),
)
LIMITED = {"statusCode": 429, "code": "auth_rate_limited", "message": "Thử lại sau"}


class ToLocalServer(httpx.HTTPTransport):
    """Đưa mọi tên máy về máy chủ của test; scheme gốc đi trong một header."""

    def __init__(self, port: int) -> None:
        super().__init__()
        self._port = port

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        request.headers["X-Test-Scheme"] = request.url.scheme
        request.url = request.url.copy_with(scheme="http", host="127.0.0.1", port=self._port)
        return super().handle_request(request)


class PublicSite:
    """Caddy và NestJS cấu hình đúng; mỗi test làm hỏng một chỗ."""

    account_limit = 10
    ip_limit = 120
    window_s = 60.0
    delay_s = 0.0
    trusts_forwarded = False
    account_key_has_ip = False
    cookies = COOKIES
    limited: tuple[int, object] = (429, LIMITED)
    unknown_account: tuple[int, object] = (400, {"message": "Invalid username or email"})
    login_page = False
    redirect: tuple[int, str] | None = (308, "https://demo.example.test/")

    def __init__(self) -> None:
        self.accounts: Counter[str] = Counter()
        self.ips: dict[str, list[float]] = {}
        self.lock = threading.Lock()
        self.passwords_over_http = 0
        self.logins = 0

    def handle(self, request: BaseHTTPRequestHandler, body: dict) -> None:
        if request.headers["X-Test-Scheme"] == "http":
            self.passwords_over_http += "password" in body
            if self.redirect is None:
                reply(request, 200, {})
            else:
                status, location = self.redirect
                reply(request, status, {}, headers=(("Location", location),))
            return
        if self.login_page:
            headers = (("Location", "https://login.example.test/"), *self.cookies)
            reply(request, 302, "<html>", headers=headers, content_type="text/html")
            return
        assert request.path == "/api/auth/login"
        time.sleep(self.delay_s)
        with self.lock:
            self._login(request, body)

    def _login(self, request: BaseHTTPRequestHandler, body: dict) -> None:
        self.logins += 1
        forwarded = request.headers.get("X-Forwarded-For", "")
        ip = forwarded if self.trusts_forwarded and forwarded else "that"
        account = body["identifier"] + (forwarded if self.account_key_has_ip else "")
        now = time.monotonic()
        hits = [at for at in self.ips.get(ip, []) if at > now - self.window_s]
        self.ips[ip] = [*hits, now]
        self.accounts[account] += 1
        if len(self.ips[ip]) > self.ip_limit or self.accounts[account] > self.account_limit:
            reply(request, *self.limited)
        elif (body["identifier"], body["password"]) == ("demo", PASSWORD):
            reply(request, 201, {"message": "Login successful"}, headers=self.cookies)
        else:
            reply(request, *self.unknown_account)


@pytest.fixture(autouse=True)
def smoke_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SMOKE_IDENTIFIER", "demo")
    monkeypatch.setenv("SMOKE_PASSWORD", PASSWORD)


@contextmanager
def running(site: PublicSite):
    with serve(site.handle) as port:
        yield ToLocalServer(port)


def gate(site: PublicSite, capsys: pytest.CaptureFixture[str], base: str = BASE):
    """Mã thoát và số thứ tự các kiểm hỏng."""
    with running(site) as transport:
        code = public_gate.main(["--base", base], transport=transport)
    output = "".join(capsys.readouterr())
    assert PASSWORD not in output and "cookie-gia" not in output
    lines = output.splitlines()
    assert [line.split(".")[0] for line in lines] == ["1", "2", "3", "4"], output
    assert all(("đạt" in line) != ("hỏng" in line) for line in lines), output
    return code, [int(line[0]) for line in lines if "hỏng" in line]


def test_a_correct_site_passes(capsys: pytest.CaptureFixture[str]) -> None:
    assert gate(PublicSite(), capsys) == (0, [])


def test_a_slow_network_still_reaches_the_ip_limit(capsys: pytest.CaptureFixture[str]) -> None:
    # Gửi lần lượt thì 120 lượt mất 6 giây, dài hơn cửa sổ, và giới hạn đúng bị báo là hỏng.
    site = PublicSite()
    site.delay_s, site.window_s = 0.05, 3.0
    assert gate(site, capsys) == (0, [])


def test_missing_login_limit_blocks(capsys: pytest.CaptureFixture[str]) -> None:
    site = PublicSite()
    site.account_limit = site.ip_limit = 10_000
    assert gate(site, capsys) == (1, [3, 4])


def test_an_account_limit_alone_is_not_enough(capsys: pytest.CaptureFixture[str]) -> None:
    site = PublicSite()
    site.ip_limit = 10_000
    assert gate(site, capsys) == (1, [4])


def test_a_limit_that_starts_too_early_blocks(capsys: pytest.CaptureFixture[str]) -> None:
    site = PublicSite()
    site.account_limit = 9
    assert gate(site, capsys) == (1, [3])


@pytest.mark.parametrize(
    "cookies",
    [
        (COOKIES[0], ("Set-Cookie", "refreshToken=cookie-gia; Path=/; HttpOnly")),
        (("Set-Cookie", "accessToken=cookie-gia; Path=/; Secure"), COOKIES[1]),
        # Chữ "Secure" trong giá trị hay trong tên khác không phải thuộc tính.
        (("Set-Cookie", "accessToken=cookie-gia-Secure; HttpOnly; X-Secure=1"), COOKIES[1]),
        (("Set-Cookie", f"other=cookie-gia; {SECURE}"),),
        (),
    ],
)
def test_cookie_without_secure_blocks(
    capsys: pytest.CaptureFixture[str], cookies: tuple[tuple[str, str], ...]
) -> None:
    site = PublicSite()
    site.cookies = cookies
    assert gate(site, capsys) == (1, [2])


@pytest.mark.parametrize("flaw", ["trusts_forwarded", "account_key_has_ip"])
def test_forwarded_header_bypass_blocks(capsys: pytest.CaptureFixture[str], flaw: str) -> None:
    site = PublicSite()
    setattr(site, flaw, True)
    assert gate(site, capsys) == (1, [4])


def test_plain_http_base_blocks(capsys: pytest.CaptureFixture[str]) -> None:
    site = PublicSite()
    assert gate(site, capsys, "http://demo.example.test/api") == (1, [1, 2, 3, 4])
    assert site.passwords_over_http == site.logins == 0


@pytest.mark.parametrize(
    "redirect",
    [
        None,
        (308, "http://demo.example.test/"),
        (302, "https://login.example.test/"),
        (302, "/login"),
        (404, "https://demo.example.test/"),
    ],
)
def test_http_must_redirect_to_the_same_host(
    capsys: pytest.CaptureFixture[str], redirect: tuple[int, str] | None
) -> None:
    site = PublicSite()
    site.redirect = redirect
    assert gate(site, capsys) == (1, [1])


def test_a_redirect_to_a_login_page_blocks(capsys: pytest.CaptureFixture[str]) -> None:
    site = PublicSite()
    site.login_page = True
    assert gate(site, capsys) == (1, [2, 3, 4])


@pytest.mark.parametrize(
    "unknown_account",
    [(200, "<html>chào</html>"), (502, {}), (404, {}), (400, "<html>proxy</html>")],
)
def test_unexpected_login_replies_block(
    capsys: pytest.CaptureFixture[str], unknown_account: tuple[int, object]
) -> None:
    site = PublicSite()
    site.unknown_account = unknown_account
    assert gate(site, capsys) == (1, [3, 4])


@pytest.mark.parametrize("limited", [(429, "<html>quá tải</html>"), (429, {"code": "khac"})])
def test_a_429_from_something_else_blocks(
    capsys: pytest.CaptureFixture[str], limited: tuple[int, object]
) -> None:
    site = PublicSite()
    site.limited = limited
    assert gate(site, capsys) == (1, [3, 4])


def test_wrong_smoke_password_blocks(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SMOKE_IDENTIFIER", "khac")
    assert gate(PublicSite(), capsys) == (1, [2])


def test_unreachable_host_blocks(capsys: pytest.CaptureFixture[str]) -> None:
    with running(PublicSite()) as transport:
        pass  # máy chủ đã tắt, cổng không còn ai nghe
    assert public_gate.main(["--base", BASE], transport=transport) == 1
    output = capsys.readouterr().out
    assert output.count("hỏng") == 4 and "đạt" not in output
    assert "ConnectError" in output


def test_a_server_without_tls_blocks(capsys: pytest.CaptureFixture[str]) -> None:
    site = PublicSite()
    with serve(site.handle) as port:
        assert public_gate.main(["--base", f"https://127.0.0.1:{port}/api"]) == 1
    assert "đạt" not in capsys.readouterr().out
    assert site.logins == 0


@pytest.mark.parametrize("name", ["SMOKE_IDENTIFIER", "SMOKE_PASSWORD"])
def test_missing_env_exit_2(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], name: str
) -> None:
    monkeypatch.setenv(name, " ")
    assert public_gate.main(["--base", BASE]) == 2
    output = "".join(capsys.readouterr())
    assert name in output and PASSWORD not in output
