"""Bộ bài lỗi cài sẵn và bộ bài tấn công: manifest khớp file. Không biên dịch, không chạy bài nào."""

import difflib
import json
from collections import Counter
from pathlib import Path

import pytest

from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.sample_assignment import REFERENCE_SOLUTION, SAMPLE_RULES, SAMPLE_SUBMIT_FILES
from runner.models import BUILD_STATUSES, VERDICTS
from runner.rules import check_rules

FAULTS_DIR = FIXTURES_DIR / "sample-solutions" / "faults"
ATTACKS_DIR = FIXTURES_DIR / "sandbox-attacks"

RULE_LABELS = {"banned_include", "banned_pattern"}
FAULT_LABELS = (
    "banned_include",
    "banned_pattern",
    "compile_error",
    "wrong_output",
    "memory_leak",
    "time_limit",
)
MAX_CHANGED_LINES = 15


def read_manifest(directory: Path) -> list[dict]:
    return json.loads((directory / "manifest.json").read_text("utf-8"))


FAULTS = read_manifest(FAULTS_DIR)
ATTACKS = read_manifest(ATTACKS_DIR)


@pytest.mark.parametrize(
    ("directory", "entries", "source"),
    [(FAULTS_DIR, FAULTS, "charging.cpp"), (ATTACKS_DIR, ATTACKS, "prog.cpp")],
    ids=["faults", "attacks"],
)
def test_manifest_matches_dirs(directory, entries, source):
    ids = [entry["id"] for entry in entries]
    assert len(set(ids)) == len(ids)
    assert sorted(ids) == sorted(path.name for path in directory.iterdir() if path.is_dir())
    for entry in entries:
        assert [path.name for path in (directory / entry["id"]).iterdir()] == [source]
        assert entry["description"]


@pytest.mark.parametrize("fault", FAULTS, ids=lambda fault: fault["id"])
def test_s1_labels_match_manifest(fault):
    source = (FAULTS_DIR / fault["id"] / "charging.cpp").read_bytes()
    result = check_rules(
        {"charging.cpp": source}, SAMPLE_SUBMIT_FILES, SAMPLE_RULES, max_file_bytes=262_144
    )
    assert {item.code for item in result.violations} == set(fault["labels"]) & RULE_LABELS


@pytest.mark.parametrize("fault", FAULTS, ids=lambda fault: fault["id"])
def test_variants_are_small_edits(fault):
    reference = REFERENCE_SOLUTION.read_text("utf-8").splitlines()
    variant = (FAULTS_DIR / fault["id"] / "charging.cpp").read_text("utf-8").splitlines()
    diff = list(difflib.unified_diff(reference, variant, lineterm=""))[2:]
    changed = [line for line in diff if line[0] in "+-"]
    assert 0 < len(changed) <= MAX_CHANGED_LINES


def test_each_label_has_two_variants():
    assert len(FAULTS) == 14
    counts = Counter(label for fault in FAULTS for label in fault["labels"])
    assert set(counts) == set(FAULT_LABELS)
    assert min(counts.values()) >= 2


def test_attack_counts():
    assert Counter(attack["phase"] for attack in ATTACKS) == {"run": 11, "compile": 4}


@pytest.mark.parametrize("attack", ATTACKS, ids=lambda attack: attack["id"])
def test_attack_expectations_use_runner_vocabulary(attack):
    if attack["phase"] == "run":
        assert set(attack) == {
            "id",
            "phase",
            "description",
            "expectVerdicts",
            "stderrMustContain",
        } | (attack.keys() & {"outputLimitBytes"})
        assert attack["expectVerdicts"]
        assert set(attack["expectVerdicts"]) <= set(VERDICTS)
        # Hết giờ một mình không cho biết chương trình đã chạy.
        assert attack["stderrMustContain"] or "time_limit" not in attack["expectVerdicts"]
    else:
        assert set(attack) == {
            "id",
            "phase",
            "description",
            "expectCompileStatus",
            "logMustContain",
            "logMustNotContain",
        }
        assert attack["logMustContain"]
        assert attack["expectCompileStatus"]
        assert set(attack["expectCompileStatus"]) <= set(BUILD_STATUSES) - {"ok", "skipped"}
