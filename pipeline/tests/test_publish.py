import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from off_book_pipeline.publish import PublishRefused, publish

FENS = ["4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", "4k3/4p3/8/8/8/8/8/4K3 b - - 0 1"]
WHEN = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)


def make_inputs(tmp_path: Path) -> tuple[Path, Path]:
    candidates = tmp_path / "candidates.tsv"
    candidates.write_text(
        f"{FENS[0]}\t8\t5\t0.001\n{FENS[1]}\t9\t2\t0.0004\n", encoding="utf-8", newline="\n"
    )
    report = {
        "settings": {"min_games": 2, "rare_below_percent": "0.05", "min_ply": 4},
        "source": {"source": "hand-made", "runs": []},
        "total_games": 5000,
        "candidates": 2,
    }
    (tmp_path / "candidates.tsv.report.json").write_text(json.dumps(report), encoding="utf-8")
    header = {
        "run": {
            "candidates_sha256": hashlib.sha256(candidates.read_bytes()).hexdigest(),
            "engine": {"engine_bench": 1, "engine_build_hash": "abc", "engine_network": "net"},
            "search": {"nodes": 100},
        },
        "filters": {"eval_ceiling_cp": 300, "max_swing_cp": 100},
    }
    position = {
        "fen": FENS[1],
        "eval_cp": -80,
        "eval_mate": None,
        "shallow_eval_cp": -60,
        "shallow_eval_mate": None,
        "best_move_gap_cp": None,
    }
    filtered = tmp_path / "filtered.jsonl"
    filtered.write_text(json.dumps(header) + "\n" + json.dumps(position) + "\n", encoding="utf-8")
    return candidates, filtered


def test_writes_the_positions_and_a_manifest_that_checks_them(tmp_path: Path) -> None:
    candidates, filtered = make_inputs(tmp_path)
    manifest = json.loads(publish(1, candidates, filtered, tmp_path / "out", WHEN).read_text("utf-8"))
    data = (tmp_path / "out" / "pool-v1.jsonl").read_bytes()
    assert json.loads(data) == {
        "fen": FENS[1],
        "ply": 9,
        "eval_cp": -80,
        "shallow_eval_cp": -60,
        "best_move_gap_cp": None,
        "rarity_score": 0.0004,
    }
    assert manifest["sha256"] == hashlib.sha256(data).hexdigest()
    assert manifest["positions"] == 1
    assert manifest["licence"] == "CC0-1.0"
    assert manifest["published_at"] == "2026-12-22T12:00:00+00:00"
    assert manifest["filters"]["rare_below_percent"] == "0.05"
    assert manifest["filters"]["max_swing_cp"] == 100
    assert manifest["bands"]["Better and Worse"]["black_better"] == 1


def test_never_replaces_a_version(tmp_path: Path) -> None:
    candidates, filtered = make_inputs(tmp_path)
    publish(1, candidates, filtered, tmp_path, WHEN)
    with pytest.raises(PublishRefused, match="never replaced"):
        publish(1, candidates, filtered, tmp_path, WHEN)


def test_refuses_positions_filtered_from_other_candidates(tmp_path: Path) -> None:
    candidates, filtered = make_inputs(tmp_path)
    candidates.write_text(f"{FENS[1]}\t9\t2\t0.0004\n", encoding="utf-8", newline="\n")
    with pytest.raises(PublishRefused, match="was not made from"):
        publish(1, candidates, filtered, tmp_path, WHEN)
