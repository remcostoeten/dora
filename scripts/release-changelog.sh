#!/usr/bin/env bash
# release-changelog.sh
# Prepends a git-cliff section for the next tag to CHANGELOG.md and syncs the
# in-app changelog data. Release Render runs it as the prepare step of a
# release (see release-render.json), after it bumped the version files and
# before it commits, tags and pushes.
#
# Usage: ./scripts/release-changelog.sh <next-tag> [previous-tag]

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

NEXT_TAG="${1:?usage: release-changelog.sh <next-tag> [previous-tag]}"
PREV_TAG="${2:-}"
TODAY="$(date -u +%Y-%m-%d)"

if ! command -v git-cliff &>/dev/null; then
	echo "git-cliff is not installed. Install it with: cargo install git-cliff" >&2
	exit 1
fi

python3 - "$NEXT_TAG" "$PREV_TAG" "$TODAY" <<'PY'
import pathlib
import re
import subprocess
import sys

tag, previous, date = sys.argv[1:]
path = pathlib.Path("CHANGELOG.md")
header, marker, rest = path.read_text(encoding="utf-8").partition("## [Unreleased]")
if not marker:
    raise SystemExit("Missing ## [Unreleased] in CHANGELOG.md")

draft, separator, history = rest.partition("\n## [")
if history.startswith(tag + "]"):
    sys.exit(0)

draft = draft.strip()
checkpoint = re.match(r"<!-- through: ([0-9a-f]{40})(?: included: ([0-9a-f]{40}))? -->", draft)
base = previous
if checkpoint:
    base = checkpoint[1]
    subprocess.run(["git", "merge-base", "--is-ancestor", base, "HEAD"], check=True)
    if previous:
        subprocess.run(["git", "merge-base", "--is-ancestor", previous, base], check=True)
    draft = draft[checkpoint.end():].strip()

extra = ""
if not draft or checkpoint:
    commits = f"{base}..HEAD" if base else "HEAD"
    command = ["git-cliff", commits]
    if checkpoint and checkpoint[2]:
        command.extend(["--skip-commit", checkpoint[2]])
    generated = subprocess.check_output(command, text=True).strip()
    extra = generated.removeprefix(marker).strip()
body = "\n\n".join(filter(None, [draft, extra]))
if not body:
    raise SystemExit("No release entries found.")

notes = pathlib.Path("docs/RELEASE_NOTES.md")
if notes.exists():
    content = notes.read_text(encoding="utf-8")
    if content.startswith("# Unreleased\n"):
        pending, boundary, archive = content.partition("\n# ")
        summary = pending[len("# Unreleased"):].strip()
        additions = extra if summary else body
        groups = re.sub(r"^### ", "## ", additions, flags=re.M)
        summary = "\n\n".join(filter(None, [summary, groups]))
        entry = f"# Unreleased\n\n# Version {tag}\n\n{summary}\n"
        notes.write_text(entry + boundary + archive, encoding="utf-8")

release = f"## [{tag}] - {date}\n\n{body}\n"
path.write_text(header + marker + "\n\n" + release + separator + history, encoding="utf-8")
PY

bun scripts/sync-changelog-data.ts
