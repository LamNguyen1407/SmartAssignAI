"""Cổng kiểm trước khi mở máy công khai cho mọi người; chạy từ laptop, thoát 0 chỉ khi cả bốn đạt.

Đăng nhập bằng `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD` (không in ra). Mọi điều lạ đều là hỏng: không
kết nối được, chuyển hướng sang trang khác, thân response không đúng dạng của NestJS. Bốn kiểm dùng
hết lượt đăng nhập của IP này trong một phút: muốn chạy lại thì đợi một phút.

Script chạy từ một địa chỉ nên KHÔNG thấy lỗi mọi khách chung một IP (`TRUST_PROXY_HOPS` sai, hay có
thêm proxy trước Caddy): khi đó một người làm cả lớp bị khoá đăng nhập. Nó cũng không kiểm giới hạn
đăng ký và quên mật khẩu. Hai việc phải làm tay ngay sau script: docs/deploy/vm.md, bước 8.
"""

import argparse
import os
import secrets
import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

import httpx

_REQUIRED_ENV = ("SMOKE_IDENTIFIER", "SMOKE_PASSWORD")
_SESSION_COOKIES = {"accessToken", "refreshToken"}
_REDIRECTS = {301, 302, 307, 308}
# Khớp hằng của deploy/compose.prod.yml: mỗi tài khoản 10 lần, mỗi IP 120 lần một phút.
_ACCOUNT_LIMIT = 10
_IP_LIMIT = 120
# Gửi lần lượt qua mạng chậm thì 120 lượt có thể dài hơn cửa sổ một phút và không bao giờ chạm giới hạn.
_PARALLEL = 8


class GateFailure(Exception):
    """Một kiểm không đạt; thông báo không chứa mật khẩu, cookie hay thân response."""


class PublicGate:
    def __init__(self, client: httpx.Client, base: str, *, identifier: str, password: str) -> None:
        self._client = client
        self._base = base.rstrip("/")
        self._identifier = identifier
        self._password = password
        self._probe = _random_identifier()

    def run(self) -> bool:
        checks: list[tuple[str, Callable[[], None]]] = [
            ("chỉ dùng HTTPS", self._https_only),
            ("cookie đăng nhập có Secure, HttpOnly", self._secure_cookies),
            ("giới hạn theo tài khoản", self._account_limit),
            ("X-Forwarded-For không né được giới hạn", self._forwarded_header),
        ]
        # Không gửi mật khẩu qua HTTP thường.
        is_https = urlsplit(self._base).scheme == "https"
        passed = True
        for number, (name, check) in enumerate(checks, start=1):
            try:
                if not is_https:
                    raise GateFailure("--base phải là https://")
                check()
            except GateFailure as failure:
                verdict, passed = f"hỏng ({failure})", False
            except httpx.HTTPError as error:
                verdict, passed = f"hỏng ({type(error).__name__})", False
            else:
                verdict = "đạt"
            print(f"{number}. {name}: {verdict}")
        return passed

    def _https_only(self) -> None:
        host = urlsplit(self._base).hostname
        response = self._client.get(f"http://{host}/")
        target = urlsplit(response.headers.get("location", ""))
        if response.status_code not in _REDIRECTS:
            raise GateFailure(f"http:// trả HTTP {response.status_code}, không chuyển hướng")
        if target.scheme != "https" or target.hostname != host:
            raise GateFailure("http:// không chuyển hướng sang https:// của cùng tên máy")

    def _secure_cookies(self) -> None:
        response = self._login(self._identifier, self._password)
        self._client.cookies.clear()
        if not response.is_success:
            raise GateFailure(f"đăng nhập trả HTTP {response.status_code}")
        names = set()
        for cookie in response.headers.get_list("set-cookie"):
            pair, *rest = cookie.split(";")
            name = pair.partition("=")[0].strip()
            names.add(name)
            if not {"secure", "httponly"} <= {part.strip().lower() for part in rest}:
                raise GateFailure(f"cookie {name} thiếu Secure hoặc HttpOnly")
        if not _SESSION_COOKIES <= names:
            raise GateFailure("đăng nhập không đặt đủ accessToken, refreshToken")

    def _account_limit(self) -> None:
        for attempt in range(1, _ACCOUNT_LIMIT + 1):
            if self._is_limited(self._probe):
                raise GateFailure(f"lần {attempt} đã bị chặn; vừa chạy xong thì đợi một phút")
        if not self._is_limited(self._probe):
            raise GateFailure(f"lần {_ACCOUNT_LIMIT + 1} không bị chặn")

    def _forwarded_header(self) -> None:
        if not self._is_limited(self._probe, forwarded_for="198.51.100.7"):
            raise GateFailure("đổi X-Forwarded-For là né được giới hạn theo tài khoản")

        def probe(number: int) -> bool:
            return self._is_limited(_random_identifier(), forwarded_for=f"203.0.113.{number}")

        with ThreadPoolExecutor(_PARALLEL) as pool:
            limited = list(pool.map(probe, range(1, _IP_LIMIT + 1)))
        if not any(limited):
            raise GateFailure(f"{_IP_LIMIT} tài khoản khác nhau không chạm giới hạn theo IP")

    def _is_limited(self, identifier: str, *, forwarded_for: str | None = None) -> bool:
        """Tài khoản không tồn tại chỉ được phép nhận 400 của NestJS hoặc 429 `auth_rate_limited`."""
        response = self._login(identifier, secrets.token_hex(8), forwarded_for=forwarded_for)
        try:
            body = response.json()
        except ValueError:
            body = None
        if isinstance(body, dict):
            if response.status_code == 429 and body.get("code") == "auth_rate_limited":
                return True
            if response.status_code == 400:
                return False
        raise GateFailure(f"đăng nhập sai trả HTTP {response.status_code} không đúng dạng")

    def _login(
        self, identifier: str, password: str, *, forwarded_for: str | None = None
    ) -> httpx.Response:
        return self._client.post(
            f"{self._base}/auth/login",
            json={"identifier": identifier, "password": password},
            headers={"X-Forwarded-For": forwarded_for} if forwarded_for else {},
        )


def _random_identifier() -> str:
    return f"gate-{secrets.token_hex(6)}@example.invalid"


def main(argv: list[str] | None = None, *, transport: httpx.BaseTransport | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, help="vd https://<máy>/api")
    args = parser.parse_args(argv)

    missing = [name for name in _REQUIRED_ENV if not os.environ.get(name, "").strip()]
    if missing:
        print(f"Thiếu biến môi trường: {', '.join(missing)}", file=sys.stderr)
        return 2
    with httpx.Client(transport=transport, timeout=15, follow_redirects=False) as client:
        gate = PublicGate(
            client,
            args.base,
            identifier=os.environ["SMOKE_IDENTIFIER"].strip(),
            password=os.environ["SMOKE_PASSWORD"],
        )
        return 0 if gate.run() else 1


if __name__ == "__main__":
    raise SystemExit(main())
