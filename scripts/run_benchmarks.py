#!/usr/bin/env python3
"""Run documented Studio performance benchmark baselines and enforce budgets."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPORT_PREFIX = "BENCHMARK_JSON:"


def run_command(command: list[str], cwd: Path) -> tuple[int, str]:
    proc = subprocess.run(
        command,
        cwd=cwd,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    return proc.returncode, proc.stdout


def parse_benchmarks(output: str) -> list[dict]:
    results = []
    for line in output.splitlines():
        index = line.find(REPORT_PREFIX)
        if index == -1:
            continue
        payload = line[index + len(REPORT_PREFIX):].strip()
        try:
            results.append(json.loads(payload))
        except json.JSONDecodeError:
            pass
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Write combined benchmark JSON report")
    args = parser.parse_args()

    commands = [
        (
            "rust-core",
            [
                "cargo",
                "run",
                "--release",
                "--quiet",
                "-p",
                "studio-core",
                "--example",
                "ux_benchmarks",
            ],
            ROOT,
        ),
        (
            "frontend-interaction",
            [
                "pnpm",
                "--dir",
                "apps/desktop/web",
                "exec",
                "vitest",
                "run",
                "src/test/performance.test.tsx",
                "--disableConsoleIntercept",
            ],
            ROOT,
        ),
    ]

    all_results: list[dict] = []
    failed = False
    for label, command, cwd in commands:
        code, output = run_command(command, cwd)
        benchmarks = parse_benchmarks(output)
        if code != 0 or not benchmarks:
            failed = True
            print(f"[{label}] failed (exit={code})")
            print(output[-4000:])
            continue
        print(f"[{label}]")
        for result in benchmarks:
            status = "PASS" if result.get("passed") else "FAIL"
            print(
                f"  {status} {result.get('metric')}: "
                f"{result.get('value')} {result.get('unit')} "
                f"(budget {result.get('budget')} {result.get('unit')})"
            )
            if not result.get("passed"):
                failed = True
        all_results.extend(benchmarks)

    report = {"status": "failed" if failed else "passed", "benchmarks": all_results}
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))
    print(f"benchmark status: {'failed' if failed else 'passed'}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
