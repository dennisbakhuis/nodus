#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["httpx>=0.27"]
# ///
"""Send a method file to a running Nodus: validate it, then import it.

Usage
-----
    NODUS_API_KEY=ntr_... uv run scripts/import-method.py \\
        --url https://nodus.example.org --file my-method.nodus-method.json [--publish]

The API key belongs to an admin account, has level ``admin``, and is sent as a
bearer token. The
method is stored as a draft of its method (created when its key is new);
``--publish`` publishes it at once, which the server refuses when the file has
errors. The exit code is 0 on success and 1 on any failure.
"""

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

import httpx

API_KEY_VARIABLE = "NODUS_API_KEY"
TIMEOUT_SECONDS = 60.0


def api_base(url: str) -> str:
    """Return the ``/api`` base for a Nodus URL given with or without ``/api``."""
    base = url.rstrip("/")
    return base if base.endswith("/api") else f"{base}/api"


def print_issues(issues: list[dict[str, Any]]) -> None:
    """Print validation issues, one per line."""
    for issue in issues:
        severity = issue.get("severity", "")
        path = issue.get("path") or "-"
        print(f"{severity:<7} {path}: {issue.get('message', '')}")


def print_failure(response: httpx.Response) -> None:
    """Print the error a Nodus endpoint returned."""
    try:
        body = response.json()
    except ValueError:
        print(f"HTTP {response.status_code}: {response.text[:500]}", file=sys.stderr)
        return
    detail = body.get("detail") if isinstance(body, dict) else body
    if isinstance(detail, list):
        for problem in detail:
            if isinstance(problem, dict):
                where = problem.get("path") or ".".join(str(p) for p in problem.get("loc", []))
                message = problem.get("message") or problem.get("msg")
                print(f"error   {where or '-'}: {message}", file=sys.stderr)
            else:
                print(f"error   {problem}", file=sys.stderr)
    else:
        print(f"HTTP {response.status_code}: {detail}", file=sys.stderr)
    if isinstance(body, dict) and isinstance(body.get("issues"), list):
        print_issues(body["issues"])


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    """Read the command-line arguments."""
    parser = argparse.ArgumentParser(description="Validate and import a method file into Nodus.")
    parser.add_argument("--url", required=True, help="Base URL of the Nodus deployment")
    parser.add_argument("--file", required=True, type=Path, help="Method file (JSON)")
    parser.add_argument(
        "--publish", action="store_true", help="Publish at once when there are no errors"
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """Validate the file on the server, then import it; return the exit code."""
    args = parse_args(argv)
    api_key = os.environ.get(API_KEY_VARIABLE, "").strip()
    if not api_key:
        print(f"Set {API_KEY_VARIABLE} to an admin API key.", file=sys.stderr)
        return 1
    try:
        definition = json.loads(args.file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"Cannot read {args.file}: {exc}", file=sys.stderr)
        return 1

    headers = {"Authorization": f"Bearer {api_key}"}
    base = api_base(args.url)
    try:
        with httpx.Client(base_url=base, headers=headers, timeout=TIMEOUT_SECONDS) as client:
            checked = client.post("/methods/validate", json={"definition": definition})
            if checked.status_code != 200:
                print_failure(checked)
                return 1
            report = checked.json()
            print_issues(report.get("issues", []))
            comparison = report.get("comparison")
            if comparison is not None:
                kind = "compatible" if comparison.get("compatible") else "breaking"
                changes = len(comparison.get("changes", []))
                print(f"{changes} change(s) against the published version ({kind})")

            imported = client.post(
                "/methods/import", json={"definition": definition, "publish": args.publish}
            )
            if imported.status_code != 201:
                print_failure(imported)
                return 1
            version = imported.json()
    except httpx.HTTPError as exc:
        print(f"Request to {base} failed: {exc}", file=sys.stderr)
        return 1

    print(f"{version['method_key']}: version {version['version']} stored as {version['status']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
