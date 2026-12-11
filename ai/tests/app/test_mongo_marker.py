from pathlib import Path

import pytest

pytest_plugins = ["pytester"]

CONFTEST = (Path(__file__).parent.parent / "conftest.py").read_text(encoding="utf-8")
TEST = "import pytest\n@pytest.mark.mongo\ndef test_x(mongo_uri): pass\n"


def _run(pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch, **env: str):
    monkeypatch.delenv("MONGODB_TEST_URI", raising=False)
    monkeypatch.delenv("REQUIRE_MONGO_TESTS", raising=False)
    monkeypatch.setenv("PYTHONPATH", str(Path(__file__).parents[2]))
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    pytester.makeconftest(CONFTEST)
    pytester.makepyfile(TEST)
    return pytester.runpytest_subprocess("-p", "no:cacheprovider")


def test_mongo_tests_fail_when_required(
    pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    result = _run(pytester, monkeypatch)
    assert result.ret == 0
    result.assert_outcomes(skipped=1)
    result = _run(pytester, monkeypatch, REQUIRE_MONGO_TESTS="1")
    assert result.ret != 0
    result.stdout.fnmatch_lines(["*MONGODB_TEST_URI*"])
    result = _run(
        pytester,
        monkeypatch,
        REQUIRE_MONGO_TESTS="1",
        MONGODB_TEST_URI="mongodb://127.0.0.1:1",
    )
    assert result.ret != 0
    result.stdout.fnmatch_lines(["*MONGODB_TEST_URI*"])
