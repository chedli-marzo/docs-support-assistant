"""Spec 035's case table: runs pr-title.yml's own script on sample pull requests.

Run from anywhere: python3 specs/035-pr-title-check/check_cases.py [workflow file]
Standard library only. Exits 1 if any case doesn't behave as expected.
"""

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (
    Path(sys.argv[1]).resolve()
    if len(sys.argv) > 1
    else ROOT / ".github" / "workflows" / "pr-title.yml"
)
CLAUDE = ROOT / "CLAUDE.md"
TYPES = ["feat", "fix", "chore", "spike", "docs", "test", "refactor", "hotfix", "ci"]
TITLE_RULE, BODY_RULE = "Title must", "Description must"
GOOD_TITLE, GOOD_BODY = "ci: check pull request titles", "Refs #35"

# (case, title, body, base, the rules it must break: empty means it must pass)
CASES = [
    (
        "example title",
        "feat(ingest): embed chunks with Gemini in batches",
        GOOD_BODY,
        "develop",
        [],
    ),
    ("type only", "docs: add PRD to README", GOOD_BODY, "develop", []),
    ("release title", "chore(release): v0.2.0", GOOD_BODY, "develop", []),
    (
        "scope with digits",
        "fix(api-v2): handle an empty question",
        GOOD_BODY,
        "develop",
        [],
    ),
    *[(f"type {t}", f"{t}: subject", GOOD_BODY, "develop", []) for t in TYPES],
    ("branch-name title", "Feat/009 ingest run", GOOD_BODY, "develop", [TITLE_RULE]),
    ("uppercase type", "Feat: x", GOOD_BODY, "develop", [TITLE_RULE]),
    ("empty scope", "feat(): x", GOOD_BODY, "develop", [TITLE_RULE]),
    ("no space after colon", "feat:x", GOOD_BODY, "develop", [TITLE_RULE]),
    ("empty subject", "feat: ", GOOD_BODY, "develop", [TITLE_RULE]),
    ("uppercase scope", "feat(Ingest): x", GOOD_BODY, "develop", [TITLE_RULE]),
    ("space before colon", "feat(ingest) : x", GOOD_BODY, "develop", [TITLE_RULE]),
    ("breaking mark", "feat!: x", GOOD_BODY, "develop", [TITLE_RULE]),
    ("type not in the list", "build: x", GOOD_BODY, "develop", [TITLE_RULE]),
    ("empty description", GOOD_TITLE, "", "develop", [BODY_RULE]),
    ("no reference", GOOD_TITLE, "No issue here", "develop", [BODY_RULE]),
    ("not a number", GOOD_TITLE, "Refs #abc", "develop", [BODY_RULE]),
    ("no space before #", GOOD_TITLE, "Refs#35", "develop", [BODY_RULE]),
    ("no # sign", GOOD_TITLE, "Closes 35", "develop", [BODY_RULE]),
    ("keyword inside a word", GOOD_TITLE, "xrefs #35", "develop", [BODY_RULE]),
    ("closes", GOOD_TITLE, "Closes #35", "develop", []),
    ("lowercase fixes", GOOD_TITLE, "fixes #35", "develop", []),
    ("uppercase refs", GOOD_TITLE, "REFS #35", "develop", []),
    (
        "reference on line 3",
        GOOD_TITLE,
        "Summary\n\n- one change\nRefs #35\n",
        "develop",
        [],
    ),
    ("main, no reference", GOOD_TITLE, "", "main", []),
    ("main, release PR", "chore(release): v0.2.0", "", "main", []),
    ("main, bad title", "Release v0.2.0", "", "main", [TITLE_RULE]),
    (
        "GitHub's defaults",
        "Chore/035 pr title check",
        "",
        "develop",
        [TITLE_RULE, BODY_RULE],
    ),
]


def run_block(text: str) -> str:
    """The script in the workflow's `run: |` block, found by its indentation."""
    lines = text.splitlines()
    for i, line in enumerate(lines):
        start = re.match(r"^(\s*)run: \|\s*$", line)
        if not start:
            continue
        indent, block = len(start.group(1)), []
        for line in lines[i + 1 :]:
            if line.strip() and len(line) - len(line.lstrip()) <= indent:
                break
            block.append(line)
        cut = min(len(x) - len(x.lstrip()) for x in block if x.strip())
        return "\n".join(x[cut:] for x in block) + "\n"
    sys.exit(f"{WORKFLOW} has no `run: |` block")


def check(script: str, title: str, body: str, base: str) -> tuple[int, str]:
    env = {"PATH": os.environ["PATH"], "TITLE": title, "BODY": body, "BASE": base}
    done = subprocess.run(
        ["bash", "-c", script], check=False, env=env, capture_output=True, text=True
    )
    return done.returncode, done.stdout + done.stderr


def problems(case: tuple, script: str) -> list[str]:
    _, title, body, base, broken = case
    code, out = check(script, title, body, base)
    found = []
    if code != (1 if broken else 0):
        found.append(f"exit {code}, expected {1 if broken else 0}")
    errors = [line for line in out.splitlines() if line.startswith("::error")]
    for rule in (TITLE_RULE, BODY_RULE):
        named = any(rule in line for line in errors)
        if named != (rule in broken):
            found.append(f"'{rule}' {'missing' if rule in broken else 'unexpected'}")
    if any("Example:" not in line for line in errors):
        found.append("an ::error line has no example")
    for text in (title, body):  # the PR's own text never reaches the output
        if len(text) >= 8 and text in out:
            found.append(f"output repeats {text!r}")
    return found


def main() -> int:
    if not WORKFLOW.exists():
        print(f"{WORKFLOW} not found")
        return 1
    text = WORKFLOW.read_text()
    script = run_block(text)
    failures = 0

    def report(name: str, found: list[str]) -> None:
        nonlocal failures
        failures += bool(found)
        print(
            f"{'FAIL' if found else 'ok  '}  {name}"
            + (f": {'; '.join(found)}" if found else "")
        )

    for case in CASES:
        report(case[0], problems(case, script))

    with tempfile.TemporaryDirectory() as tmp:  # AC4: shell syntax stays text
        title = f"feat: $(touch {tmp}/a) `touch {tmp}/b`"
        code, _ = check(script, title, f"Refs #1 $(touch {tmp}/c)", "develop")
        made = sorted(p.name for p in Path(tmp).iterdir())
        found = [f"exit {code}, expected 0"] if code else []
        report("shell syntax is text", found + [f"created {made}"] * bool(made))

    report(
        "permissions: {}",
        [] if re.search(r"^permissions: \{\}$", text, re.MULTILINE) else ["missing"],
    )
    report("no uses:", [line.strip() for line in text.splitlines() if "uses:" in line])
    report("no ${{ in run:", ["found"] if "${{" in script else [])

    listed = re.findall(r"^types='([a-z|]+)'$", script, re.MULTILINE)
    workflow_types = listed[0].split("|") if listed else []
    claude = [line for line in CLAUDE.read_text().splitlines() if "`pr-title`" in line]
    after = re.search(r"Types: ([a-z, ]+)\.", claude[0]) if claude else None
    claude_types = [t.strip() for t in after.group(1).split(",")] if after else []
    same = workflow_types == claude_types == TYPES
    report(
        "types match CLAUDE.md", [] if same else [f"{workflow_types} / {claude_types}"]
    )

    total = len(CASES) + 5
    print(f"\n{total - failures} of {total} checks as expected")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
