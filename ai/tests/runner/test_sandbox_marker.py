from pathlib import Path

import pytest

pytest_plugins = ["pytester"]

CONFTEST = (Path(__file__).parent.parent / "conftest.py").read_text(encoding="utf-8")
TEST = "import pytest\n@pytest.mark.sandbox\ndef test_x(live_sandbox): pass\n"
VARIABLES = ("RUN_SANDBOX_TESTS", "REQUIRE_SANDBOX_TESTS", "DOCKER_HOST", "SANDBOX_IMAGE")


def _run(pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch, **env: str):
    for name in VARIABLES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PYTHONPATH", str(Path(__file__).parents[2]))
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    pytester.makeconftest(CONFTEST)
    pytester.makepyfile(TEST)
    pytester.makeini("[pytest]\nmarkers =\n  sandbox: x\n  mongo: x\n")
    return pytester.runpytest_subprocess("-p", "no:cacheprovider")


@pytest.mark.parametrize("mongo_uri", ["", "mongodb://127.0.0.1:1"])
def test_sandbox_tests_skip_without_the_variable(
    pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch, mongo_uri: str
) -> None:
    result = _run(pytester, monkeypatch, MONGODB_TEST_URI=mongo_uri)
    assert result.ret == 0
    result.assert_outcomes(skipped=1)


def test_unreachable_docker_skips_unless_required(
    pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = {"RUN_SANDBOX_TESTS": "1", "DOCKER_HOST": "unix:///nonexistent"}
    result = _run(pytester, monkeypatch, **env)
    assert result.ret == 0
    result.assert_outcomes(skipped=1)
    result = _run(pytester, monkeypatch, **env, REQUIRE_SANDBOX_TESTS="1")
    assert result.ret != 0
    result.stdout.fnmatch_lines(["*DOCKER_HOST*"])
