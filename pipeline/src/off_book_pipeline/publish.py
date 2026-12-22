"""Publish (P3-04): write pool vN as a file of positions and a manifest, ready to attach to a GitHub release.

The release is the pool's record. `pool-vN.jsonl` holds one position per line, in candidate order, and is
the same bytes every time it is written from the same inputs. `pool-vN.manifest.json` says how it was made:
the engine, the search settings, every filter setting, and the file's SHA-256, which the loader checks
before it writes anything to a database. Only the manifest records when the pool was published.

The inputs are the candidates file, the report written beside it (which holds the rarity settings and the
source) and the filtered positions. The run refuses if they do not belong together, and never overwrites a
file that is already there.

Run with `python -m off_book_pipeline.publish VERSION CANDIDATES FILTERED DIRECTORY`.
"""

import argparse
import hashlib
import json
import sys
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from off_book_pipeline.analyse import read_candidates
from off_book_pipeline.coverage import band_coverage, coverage_report
from off_book_pipeline.filters import read_filtered

FORMAT = 1

LICENCE = "CC0-1.0"
"""Published pool data is dedicated to the public domain (decided 22 December 2026); the code is AGPL."""


class PublishRefused(Exception):
    """The inputs do not describe one pool, or the version has already been written."""


def _candidate_details(path: Path) -> dict[str, tuple[int, float]]:
    """Each candidate's ply and rarity score (share of games), by FEN."""
    details = {}
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        fields = line.split("\t")
        if len(fields) != 4:
            raise PublishRefused(f"Line {number} of {path} is not FEN, ply, games and share.")
        details[fields[0]] = (int(fields[1]), float(fields[3]))
    return details


def publish(
    version: int, candidates_path: Path, filtered_path: Path, directory: Path, published_at: datetime
) -> Path:
    """Write pool `version` into `directory`, and return the manifest's path."""
    if version < 1:
        raise PublishRefused("Pool versions start at 1.")
    pool_path = directory / f"pool-v{version}.jsonl"
    manifest_path = directory / f"pool-v{version}.manifest.json"
    for path in (pool_path, manifest_path):
        if path.exists():
            raise PublishRefused(f"{path} is already there; a published version is never replaced.")

    header, analyses = read_filtered(filtered_path)
    fens, candidates_sha256 = read_candidates(candidates_path)
    if header["run"]["candidates_sha256"] != candidates_sha256:
        raise PublishRefused(f"{filtered_path} was not made from {candidates_path}.")
    report_path = candidates_path.with_name(candidates_path.name + ".report.json")
    report: dict[str, Any] = json.loads(report_path.read_text(encoding="utf-8"))
    if report["candidates"] != len(fens):
        raise PublishRefused(f"{report_path} does not describe {candidates_path}.")
    if not analyses:
        raise PublishRefused(f"{filtered_path} holds no positions.")

    details = _candidate_details(candidates_path)
    lines = []
    for analysis in analyses:
        ply, rarity_score = details[analysis.fen]
        position = {
            "fen": analysis.fen,
            "ply": ply,
            "eval_cp": analysis.eval_cp,
            "shallow_eval_cp": analysis.shallow_eval_cp,
            "best_move_gap_cp": analysis.best_move_gap_cp,
            "rarity_score": rarity_score,
        }
        lines.append(json.dumps(position, separators=(",", ":")) + "\n")
    data = "".join(lines).encode("utf-8")

    source = report["source"]
    manifest = {
        "format": FORMAT,
        "version": version,
        "licence": LICENCE,
        "published_at": published_at.astimezone(UTC).isoformat(timespec="seconds"),
        "engine": header["run"]["engine"],
        "search": header["run"]["search"],
        "filters": {
            **report["settings"],
            **header["filters"],
            "source": source["source"],
            "source_runs": source["runs"],
            "source_games": report["total_games"],
        },
        "bands": coverage_report(band_coverage(analyses)),
        "positions": len(analyses),
        "file": pool_path.name,
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    directory.mkdir(parents=True, exist_ok=True)
    pool_path.write_bytes(data)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")
    return manifest_path


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m off_book_pipeline.publish",
        description="Write a pool version's file and manifest, to attach to a GitHub release.",
    )
    parser.add_argument("version", type=int, help="the pool version, from 1")
    parser.add_argument("candidates", type=Path, help="candidates file, with its report beside it")
    parser.add_argument("filtered", type=Path, help="output of off_book_pipeline.filters")
    parser.add_argument("directory", type=Path, help="where to write the two files")
    args = parser.parse_args(None if argv is None else list(argv))
    try:
        manifest = publish(args.version, args.candidates, args.filtered, args.directory, datetime.now(UTC))
    except PublishRefused as error:
        print(f"Refused: {error}", file=sys.stderr)
        return 1
    print(f"Wrote pool v{args.version}; manifest in {manifest}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
