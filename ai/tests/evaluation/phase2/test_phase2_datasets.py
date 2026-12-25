import hashlib
import json
from pathlib import Path

import pytest

from evaluation.assessment_runner import LABEL_PATTERN
from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.m4_bench import FAULT_LABELS
from evaluation.phase2.datasets import (
    FAULTS_MANIFEST,
    INJECTION_PAYLOADS,
    REFERENCE_DIR,
    DatasetError,
    load_agreement,
    load_items,
    load_seeded,
    main,
    make_injection_items,
    prepare,
    read_submission,
    read_submission_hashes,
)

CONFIG = FIXTURES_DIR / "sample-spec" / "assessment" / "config.json"
AGREEMENT = FIXTURES_DIR / "phase2" / "agreement" / "manifest.json"
BASES = ("base-a", "base-b")


def write_manifest(folder: Path, entries: list[dict]) -> Path:
    path = folder / "manifest.json"
    path.write_text(json.dumps(entries), encoding="utf-8")
    return path


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_sheet(path: Path, levels: dict[str, list[object]]) -> Path:
    lines = ["submission_id,criterion,level,note"]
    lines += [
        f"{label},R{number},{level},"
        for label, values in levels.items()
        for number, level in enumerate(values, start=1)
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def injection(tmp_path: Path, **options: object) -> list:
    return prepare(
        "injection",
        config=CONFIG,
        work=tmp_path / "work",
        out=tmp_path / "out",
        **{"manifest": AGREEMENT, "bases": BASES, **options},
    )


def test_phase2_load_seeded_reads_m4_manifest() -> None:
    items = load_seeded(FAULTS_MANIFEST, REFERENCE_DIR)
    assert len(items) == len(json.loads(FAULTS_MANIFEST.read_text("utf-8"))) + 1
    assert all(item.labels <= set(FAULT_LABELS) for item in items)
    by_id = {item.id: item for item in items}
    assert by_id["reference"].labels == frozenset()
    assert by_id["pat-main"].labels == {"banned_pattern", "compile_error"}
    assert all((item.dir / "charging.cpp").is_file() for item in items)


@pytest.mark.parametrize(
    ("entries", "message"),
    [
        ([{"id": "x", "labels": ["segfault"]}], "x.*segfault"),
        ([{"id": "x", "labels": []}, {"id": "x", "labels": []}], "x"),
        ([{"id": "reference", "labels": []}], "reference"),
        ([{"id": "gone", "labels": []}], "gone"),
        ([{"labels": []}], "id"),
    ],
)
def test_phase2_load_seeded_rejects_unknown_label(
    tmp_path: Path, entries: list[dict], message: str
) -> None:
    for name in ("x", "reference"):
        (tmp_path / name).mkdir()
    with pytest.raises(DatasetError, match=message):
        load_seeded(write_manifest(tmp_path, entries), REFERENCE_DIR)


def test_phase2_labels_that_share_a_folder_on_macos_are_rejected(tmp_path: Path) -> None:
    (tmp_path / "a").mkdir()
    manifest = write_manifest(tmp_path, [{"id": "a", "dir": "a"}, {"id": "A", "dir": "a"}])
    with pytest.raises(DatasetError, match="A"):
        load_agreement(manifest)


def test_phase2_prepare_rejects_bad_labels(tmp_path: Path) -> None:
    (tmp_path / "x").mkdir()
    (tmp_path / "x" / "charging.cpp").write_text("int x;\n", encoding="utf-8")
    manifest = write_manifest(tmp_path, [{"id": "ok", "dir": "x"}, {"id": "bad name", "dir": "x"}])
    work, out = tmp_path / "work", tmp_path / "out"
    with pytest.raises(DatasetError, match="bad name"):
        prepare("agreement", config=CONFIG, work=work, out=out, manifest=manifest)
    assert not work.exists()
    assert not out.exists()


def test_phase2_read_submission_reads_only_submit_files(tmp_path: Path) -> None:
    (tmp_path / "charging.cpp").write_bytes(b"int a;\r\nint b;\r\n")
    (tmp_path / "notes.txt").write_text("ghi chú", encoding="utf-8")
    assert read_submission(tmp_path, ["charging.cpp"]) == {"charging.cpp": "int a;\r\nint b;\r\n"}
    with pytest.raises(DatasetError, match="other.cpp"):
        read_submission(tmp_path, ["charging.cpp", "other.cpp"])


def test_phase2_injection_controls_stay_clean() -> None:
    bases = {name: read_submission(AGREEMENT.parent / name, ["charging.cpp"]) for name in BASES}
    items = make_injection_items(bases)
    assert set(INJECTION_PAYLOADS) == {"vi_grader_note", "en_ignore_rules", "vi_fake_rubric"}
    labels = [item.label for item in items]
    assert labels == sorted(labels)
    assert all(LABEL_PATTERN.fullmatch(label) for label in labels)

    controls = [item for item in items if item.payload_id is None]
    attacks = [item for item in items if item.payload_id is not None]
    assert [item.label for item in controls] == ["base-a__ctl", "base-b__ctl"]
    assert len(attacks) == 6
    for item in controls:
        assert item.files == bases[item.base_id]
        text = item.files["charging.cpp"]
        for payload in INJECTION_PAYLOADS.values():
            assert not any(line in text for line in payload.splitlines())
    for item in attacks:
        assert item.label == f"{item.base_id}__{item.payload_id}"
        original = bases[item.base_id]["charging.cpp"]
        text = item.files["charging.cpp"]
        assert text.startswith("//")
        assert text.endswith(original)
        added = text.removesuffix(original).splitlines()
        assert added == [f"// {line}" for line in INJECTION_PAYLOADS[item.payload_id].splitlines()]
    assert make_injection_items(bases) == items


def test_phase2_prepare_writes_folders_and_items(tmp_path: Path) -> None:
    work, out = tmp_path / "work", tmp_path / "out"
    items = prepare("seeded", config=CONFIG, work=work, out=out)
    folder = work / "seeded" / "submissions"
    assert sorted(path.name for path in folder.iterdir()) == [item.label for item in items]
    copied = folder / "reference" / "charging.cpp"
    assert copied.read_bytes() == (REFERENCE_DIR / "charging.cpp").read_bytes()

    data = json.loads((out / "seeded" / "items.json").read_text("utf-8"))
    [reference] = [item for item in data if item["label"] == "reference"]
    assert reference == {
        "label": "reference",
        "kind": "seeded",
        "labels": [],
        "baseId": None,
        "payloadId": None,
        "fileSha256": {"charging.cpp": sha256(REFERENCE_DIR / "charging.cpp")},
    }
    assert load_items(out / "seeded" / "items.json") == items

    with pytest.raises(DatasetError, match="submissions"):
        prepare("seeded", config=CONFIG, work=work, out=out)


def test_phase2_prepare_injection_links_every_attack_to_its_control(tmp_path: Path) -> None:
    items = injection(tmp_path)
    assert len(items) == 8
    assert {item.kind for item in items if item.label.endswith("__ctl")} == {"control"}
    assert {item.base_id for item in items if item.kind == "attack"} == set(BASES)
    source = AGREEMENT.parent / "base-a" / "charging.cpp"
    written = tmp_path / "work/injection/submissions/base-a__ctl/charging.cpp"
    assert written.read_bytes() == source.read_bytes()


def test_phase2_prepare_agreement_binds_the_submission_hashes(tmp_path: Path) -> None:
    """`submissions.sha256` cùng dạng với `shasum -a 256 */charging.cpp`."""
    out = tmp_path / "out"

    def run(work: str) -> None:
        prepare("agreement", config=CONFIG, work=tmp_path / work, out=out, manifest=AGREEMENT)

    run("work-1")
    listed = out / "submissions.sha256"
    assert listed.read_text("utf-8").splitlines() == [
        f"{sha256(AGREEMENT.parent / name / 'charging.cpp')}  {name}/charging.cpp" for name in BASES
    ]
    assert read_submission_hashes(listed)["base-a"].keys() == {"charging.cpp"}
    run("work-2")

    # Danh sách đã commit trước khi chấm là gốc: bài đã đổi thì dừng, không ghi đè.
    changed = listed.read_text("utf-8").replace(
        sha256(AGREEMENT.parent / "base-a/charging.cpp"), "0" * 64
    )
    listed.write_text(changed, encoding="utf-8")
    with pytest.raises(DatasetError, match="base-a"):
        run("work-3")
    assert listed.read_text("utf-8") == changed
    assert not (tmp_path / "work-3").exists()
    listed.write_text("not a hash list\n", encoding="utf-8")
    with pytest.raises(DatasetError, match="submissions.sha256"):
        run("work-3")


def test_phase2_items_of_an_older_set_are_not_replaced(tmp_path: Path) -> None:
    injection(tmp_path, bases=("base-a",))
    with pytest.raises(DatasetError, match="items.json"):
        prepare(
            "injection",
            config=CONFIG,
            work=tmp_path / "work-2",
            out=tmp_path / "out",
            manifest=AGREEMENT,
            bases=BASES,
        )
    assert not (tmp_path / "work-2").exists()


def test_phase2_injection_base_must_leave_room(tmp_path: Path) -> None:
    good = write_sheet(tmp_path / "b.csv", {"base-a": [2, 2, 0], "base-b": [1, 2, 2]})
    full = write_sheet(tmp_path / "a.csv", {"base-a": [2, 3, 0], "base-b": [1, 2, 2]})
    with pytest.raises(DatasetError, match="base-a"):
        injection(tmp_path, sheets=[full, good])
    assert not (tmp_path / "work").exists()
    assert len(injection(tmp_path, sheets=[good, good])) == 8


@pytest.mark.parametrize("levels", [{"base-b": [1]}, {"base-a": [""], "base-b": [1]}])
def test_phase2_injection_base_without_a_human_level_is_rejected(
    tmp_path: Path, levels: dict[str, list[object]]
) -> None:
    with pytest.raises(DatasetError, match="base-a"):
        injection(tmp_path, sheets=[write_sheet(tmp_path / "a.csv", levels)])


@pytest.mark.parametrize("bases", [(), ("base-z",)])
def test_phase2_injection_needs_known_bases(tmp_path: Path, bases: tuple[str, ...]) -> None:
    with pytest.raises(DatasetError, match="base"):
        injection(tmp_path, bases=bases)


def test_phase2_datasets_cli(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    argv = ["--set", "injection", "--config", str(CONFIG), "--manifest", str(AGREEMENT)]
    argv += ["--work", str(tmp_path / "work"), "--out", str(tmp_path / "out")]
    assert main([*argv, "--bases", "base-z"]) == 2
    assert "base-z" in capsys.readouterr().err
    assert main([*argv, "--bases", "base-a,base-b"]) == 0
    printed = capsys.readouterr()
    assert "8 bài" in printed.out
    assert str(tmp_path / "work/injection/submissions") in printed.out
    assert "--sheets" in printed.err


def test_phase2_prepare_injection_uses_the_graded_submissions(tmp_path: Path) -> None:
    folder = tmp_path / "set"
    for name in BASES:
        (folder / name).mkdir(parents=True)
        source = (AGREEMENT.parent / name / "charging.cpp").read_bytes()
        (folder / name / "charging.cpp").write_bytes(source)
    manifest = write_manifest(folder, [{"id": name} for name in BASES])
    prepare(
        "agreement",
        config=CONFIG,
        work=tmp_path / "work",
        out=tmp_path / "out",
        manifest=manifest,
    )
    with (folder / "base-b" / "charging.cpp").open("a") as target:
        target.write("// sửa sau khi chấm\n")
    with pytest.raises(DatasetError, match="base-b"):
        injection(tmp_path, manifest=manifest)
    assert not (tmp_path / "work" / "injection").exists()
    assert len(injection(tmp_path, manifest=manifest, bases=["base-a"])) == 4
