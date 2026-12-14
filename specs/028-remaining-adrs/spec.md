# Spec 028: `Document remaining technical decisions as ADRs`

**Issue:** #28 · **Milestone:** none · **Status:** Plan approved (2026-12-13)

**Gate:** this is a docs-only ticket, so approving the plan also counts as `Tests approved` (open question 3).

## Goal

A reader of the repo can see why the branches, the repo layout, the embedding size and the answer-model setting are the way they are, without access to Notion. Each of these decisions gets a record in `docs/adr/`, in the format #6 set, and the architecture doc lists them.

## Context

- **PRD:** §7 CI/CD (develop deploys to staging, main to production) and hosting (free tiers, 2 Supabase projects). §8 risks ("Model is abstracted behind one small layer").
- **Architecture:** §4 Data model (`embedding_v1`, the HNSW index), §6 Models, §7 Hosting and deploy (two environments), §9 Repo layout, §10 Decisions (the list this ticket extends), Revision history.
- **Invariants that apply:** these are the facts the records must not contradict. Two embedding columns: `embedding_v1` (`gemini-embedding-2`, 768, ingest and query both request `output_dimensionality=768`) and `embedding_v2` (MiniLM, 384), with thresholds per embedding model, never compared across them. Models come from `.env`. Each app is self-contained, CI jobs run only when their folder changes, no monorepo tooling. The Git rules in `CLAUDE.md` (develop = staging, main = production, merge methods, release PRs only at milestone end).
- **Depends on:** #6 (merged in #29): the ADR format and records 0001 to 0007. #10: records 0008 and 0009, so this ticket numbers from 0010. #3: the spike facts (`gemini-embedding-2` sizes, pgvector's index limit, `GEMINI_MODEL` required). #7: the 768 decision (spec 007, open question 3). #35: the `pr-title` check named in 0010.
- **Source for the records:** the Notion page "Technical Decisions" (interview-style answers, last edited 2026-12-09). The records restate its reasons in the repo and do not link to it. Where the page and the repo differ, the repo wins: the page says "one Python app and one TypeScript app", and the repo now has two Python apps (`api/`, `ingest/`) and one TypeScript app (`web/`).

## Scope

**In:**

- `docs/adr/`: four new records, 0010 to 0013 (AC1). Three are required by the issue; 0013 is the one candidate this spec picks (see "Candidates").
- `docs/architecture.md`: §10 lists and links 0010 to 0013, and the revision history gets a dated entry for #28 (added).

**Out:**

- The eight candidates marked "No" in the "Candidates" table, each for the reason given there. They stay recorded only in this spec.
- Changing any decision, or editing records 0001 to 0009 (for example, linking 0001 to 0010). A record is not rewritten once accepted.
- Any change to the Notion page, and any link to Notion.
- Any code, migration, env variable or workflow change. Changes to `CLAUDE.md` or `docs/prd.md`.
- An ADR index file: §10 of `architecture.md` stays the index, as in #6.

## Interface

**Files:**

```
docs/architecture.md                                             (edited: §10, revision history)
docs/adr/0010-develop-and-main-for-staging-and-production.md     (new)
docs/adr/0011-one-repo-without-monorepo-tooling.md               (new)
docs/adr/0012-embedding-v1-at-768-dimensions.md                  (new)
docs/adr/0013-answer-model-required-with-no-default.md           (new)
```

**Record format:** the one #6 approved: `# 00NN. <title>`, then `- **Status:** Accepted` and `- **Date:** <date>`, then the sections Context, Decision, Alternatives considered and Consequences, in that order. Wording is neutral ("We chose…"), not interview answers. The date is the day the decision was made (open question 2).

**What each record says.** A number appears only if it cites a source from "Sources". A "number" here is a measured value, a limit, a size or a price; counts of the repo's own folders or files are not, since the reader can check them in the repo.

| ADR | Date | Decision | Alternative | Consequences to state |
| --- | --- | --- | --- | --- |
| 0010. `develop` and `main` for staging and production | 2026-12-04 (architecture revision history) | Two long-lived branches. `develop` is staging and `main` is production, each with a GitHub Environment (`staging`, `production`) holding its own Supabase project and secrets. Feature branches squash-merge into `develop`. A release is a PR from `develop` to `main` at the end of a milestone, merged with a merge commit and tagged `vX.Y.Z`; the eval runs on staging first. Hotfixes branch from `main`. Rulesets enforce the merge methods, and the `pr-title` check (#35) enforces Conventional Commits titles. Branch and commit naming stay in `CLAUDE.md` → "Git rules", which the record links. | Trunk-based development with one branch: simpler for a solo project, but with no release step a team could follow. | Every change runs against its own staging database before it reaches production. Costs: the two projects use the Supabase free plan's limit of 2 active projects [S1], so there is no room for a third (for example a database per PR); production's first full index takes as long again as staging's unless rows are copied ([ADR 0009](../../docs/adr/0009-free-gemini-key-for-ingest.md)); one developer carries release PRs, merge commits and a hotfix path back into `develop`. Deploy on merge is written as planned: web with #19, the API in v2. |
| 0011. One repo with `api/`, `ingest/` and `web/`, without Turborepo or Nx | 2026-12-03 (architecture approved with the §9 repo layout) | One repo. Each app folder holds its own dependencies, tests, lint setup and `.env.example`. CI's `changes` job (`.github/workflows/ci.yml`) runs an app's job only when its folder or `ci.yml` changes. No monorepo tooling. | Turborepo or Nx: they help when several apps share one language and code. Here the two Python apps share no code and the TypeScript app is alone. | One PR can change the API contract and both sides of it, and a docs-only PR runs no app job. Costs: each app repeats its own setup (language version, lint config, CI job); the one thing `api/` and `ingest/` must share in v2, the ONNX file (arch §6), is shared as a file, not a package. Revisit if two apps start sharing code. |
| 0012. `embedding_v1` at 768 dimensions | 2026-12-09 (#7, spec 007 open question 3) | Ingest and the ask route both request `output_dimensionality=768` from `gemini-embedding-2`. `chunks.embedding_v1` is `vector(768)` with the HNSW cosine index `chunks_embedding_v1_idx` (#8). | 3,072, the default: over pgvector's 2,000-dimension index limit [S2]. 1,536: fits the limit, but takes twice the space of 768 [S2] on a free database [S4]. | The column refuses any other size [S3], so both callers must request 768. Changing the size or the model means a migration and re-embedding every chunk, which on the free tier is a full index over daily runs ([ADR 0009](../../docs/adr/0009-free-gemini-key-for-ingest.md)). Thresholds stay per model and are never compared with `embedding_v2` (MiniLM, 384). Cost: whether 3,072 would retrieve better is not measured. 768 is one of the three sizes Google's docs recommend [S2]. |
| 0013. Answer model required in `GEMINI_MODEL`, with no default | 2026-12-05 (spec 003, open question 5) | The answer model's name comes only from `GEMINI_MODEL`. There is no default in code: if it is missing, loading the settings fails with an error that names the variable and does not print the key; the API loads them on each request, so a question returns 500 (`api/app/settings.py`, `hide_input_in_errors`). The embedding model is a constant in code on purpose (`ingest/ingest/embed.py`), because `embedding_v1` holds that model's vectors (ADR 0012). | A default in code: more convenient, but it can quietly point to an old model when names change. | A deploy without the variable fails on its first question instead of running an old model. `.env.example` shows the current value. Switching the answer model is a config change ([ADR 0006](../../docs/adr/0006-gemini-as-model-provider.md)). Cost: every environment that answers questions (local, Vercel, Cloud Run) must set it, and a missing value makes every question fail instead of degrading. |

The web app's check (`required(env, "GEMINI_MODEL")` in `web/lib/edges.ts`) is on `feat/012-ask-route`, not yet on `develop`. If #12 merges first, 0013 names that file. If not, it says the web ask route follows the rule from #12, and names only `api/`.

**Candidates.** The issue asks this spec to decide which of nine candidates also become records. The test is the issue's own: a decision becomes a record if it shapes the architecture (the code, the data or the deploy) and its reason is not already somewhere a repo reader would look.

| Candidate | Record? | Why |
| --- | --- | --- |
| n8n docs as the data source | No | A product choice, framed in PRD §1 and §2. The code is not tied to it: `settings.docs_base_url` points the ingest at any docs site (PRD §5, #17). |
| GitHub Projects as the board | No | Tooling, not architecture. `CLAUDE.md` and the PRD name the board. |
| Branch and commit naming | No | A process rule in `CLAUDE.md` → "Git rules", enforced by the `pr-title` check (#35). ADR 0010 links it. |
| Spec-driven AI coding, plan inside the spec | No | Process, explained to repo readers in `CLAUDE.md` → "How we work" and `docs/workflow.html`. |
| Starting with a spike | No | A one-time step. Its results are in `architecture.md` → "Spike results". |
| Testing the LLM with fakes | No | Covered by ADR 0007's Consequences and `CLAUDE.md` → "Testing rules". |
| Separate `/v1/ask/stream` endpoint and plain-text streaming | No | Spike placeholders. Spec 003 says the v2 forwarding ticket decides the stream format, and architecture §5 already fixes `/api/ask` as the AI SDK UI message stream. An accepted record would describe a format meant to change. |
| 1,000-character question cap | No | A contract detail already in architecture §5, with its reason (protect the free quota) in spec 003. |
| `GEMINI_MODEL` required, with no default | Yes, 0013 | It applies to every app that calls an answer model (`api/` now, `web/` from #12), and its reason is only in spec 003's open questions. |

**Sources** (every number in the new records cites one of these):

| Id | Facts | Source |
| --- | --- | --- |
| S1 | Supabase free plan: "Limit of 2 active projects." | https://supabase.com/pricing, accessed 2026-12-09 (spec 006, ADR 0001) |
| S2 | `gemini-embedding-2` returns 3,072 values by default, and 128 to 3,072 can be requested. Google's docs recommend 768, 1,536 or 3,072. pgvector's HNSW and IVFFlat indexes take at most 2,000 dimensions. | [Issue #3 comment](https://github.com/chedli-marzo/docs-support-assistant/issues/3#issuecomment-7478485933), 2026-12-07 |
| S3 | `embedding_v1` refuses a 3,072-value vector with `expected 768 dimensions, not 3072`. | Spec 007 → Verification, 2026-12-09 |
| S4 | Supabase free plan database size (spec 007 used 500 MB). | https://supabase.com/pricing, read again when the record is written, with that date. If the page can't be read, the record gives no figure. |
| S5 | Not needed: S2 already holds Google's recommended sizes (plan, change to the sources). | — |

## Data changes

None. Docs only: no tables, migrations, settings or env variables.

## Acceptance criteria

- **AC1:** Given `docs/adr/` on this branch, when a reader lists it:
  - Records 0001 to 0009 are unchanged (added).
  - Exactly four new records exist, one decision per file, with the names under "Interface".
  - Numbering starts at 0010, not 0008, because #10 added 0008 and 0009 after the issue was written (added).
- **AC2:** Given any new record, when a reader opens it, then:
  - It has a title `# 00NN. <title>`, `Status: Accepted` and the date from the "What each record says" table.
  - It has the sections Context, Decision, Alternatives considered and Consequences, in that order.
  - Its Consequences names at least one cost of the choice (added).
- **AC3:** Given the three records the issue requires (0010, 0011, 0012) and 0013, when a reviewer reads them, then:
  - Each states the decision and the alternatives in the "What each record says" table.
  - None contradicts `architecture.md`, the PRD, the `CLAUDE.md` invariants and Git rules, or the code it names (added).
  - Nothing not yet done is described as done: deploy on merge (#19) and v2 are written as planned (added).
  - Each links the architecture sections or files it touches, and 0010 links `CLAUDE.md` → "Git rules" instead of copying it (added).
- **AC4:** Given this spec, when the developer approves it, then each of the nine candidates has a verdict and a reason in the "Candidates" table, and `docs/adr/` holds a record for exactly the candidates marked "Yes".
- **AC5:** Given any new record, when a reviewer checks its numbers, then each one cites its source inline: a vendor page with the date it was read, or a dated issue comment, spec or record. A figure whose source can't be read or doesn't say it is dropped (added).
- **AC6:** Given `docs/architecture.md` and the new records:
  - §10 lists and links 0010 to 0013, each with its title.
  - The revision history has a dated entry for #28 (added).
  - Every relative link and heading anchor in `architecture.md` and the new records resolves, and none points to Notion (added).
- **AC7:** Given the PR for this branch, when it is merged:
  - It went into `develop` by squash merge, with a Conventional Commits title that passed the `pr-title` check, and `Closes #28` in the description.
  - CI was green, with `api`, `ingest` and `web` skipped because the PR is docs only.
  - Issue #28 is closed.

## Test plan

Docs only, so each criterion is checked with evidence instead of a test, as in specs 005 and 006.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `git diff --stat develop -- docs/adr/000[1-9]-*.md` prints nothing. `ls docs/adr` prints records 0001 to 0013, the four new ones named as under "Interface". |
| AC2 | Evidence: for each new file, `grep -E '^## '` prints the four sections in order. `grep -L 'Status:\*\* Accepted' docs/adr/001[0-3]-*.md` prints nothing, and each file's `Date` line matches the table. The reviewer checks that each Consequences names a cost. |
| AC3 | Evidence: the reviewer reads each record against the table, `architecture.md`, the PRD and `CLAUDE.md`. The code each record names is checked with a grep: the `changes` job in `.github/workflows/ci.yml` (0011), `gemini_model: str` in `api/app/settings.py` and `MODEL` in `ingest/ingest/embed.py` (0013). `grep -n 'CLAUDE.md#git-rules' docs/adr/0010-*.md` prints one line. |
| AC4 | Evidence: the "Candidates" table in this approved spec. `ls docs/adr/001*` prints only 0010 to 0013. |
| AC5 | Evidence: the PR description lists each number in the new records with its source id (S1 to S5). The reviewer checks each. |
| AC6 | Evidence: `grep -n 'adr/001[0-3]-' docs/architecture.md` prints four lines in §10. The revision history has the #28 entry. A one-off link and anchor check with GitHub's anchor rules, as in #6, passes for `architecture.md` and the new records, and `curl` returns 200 for each new external link. `grep -rin notion docs/` prints nothing. |
| AC7 | Evidence: `gh pr view <N> --json state,baseRefName,title,body` shows `MERGED`, `develop`, a Conventional Commits title and `Closes #28`. The PR's CI run shows `pr-title` passed and `api`, `ingest` and `web` skipped. `gh issue view 28 --json state` shows `CLOSED`. |

## Plan

About half a day, so the ticket does not need splitting. It is docs only, so no tests are written: step 2 records which criteria fail today, which takes the place of the failing-tests step, and approving this plan also counts as `Tests approved` (Gate). No step adds a dependency or an env variable.

1. **Commit the approved plan.**
   - Files: `specs/028-remaining-adrs/spec.md` (Status `Plan approved (2026-12-13)`, this plan, the source change below) and `specs/028-remaining-adrs/page.html` (pill `Plan approved · 2026-12-13`).
   - Commit: `docs(specs): add plan for spec 028` / `Refs #28`

2. **Baseline: what fails today** (AC1, AC4, AC6). No commit: read-only checks, which Claude runs.
   - `ls docs/adr/001*` finds no file (AC1, AC4).
   - `grep -n 'adr/001[0-3]-' docs/architecture.md` prints nothing, and the revision history has no #28 entry (AC6).
   - Two checks already pass and only guard against breaking things: `git diff --stat develop -- docs/adr/000[1-9]-*.md` prints nothing (AC1), and `grep -rin notion docs/` prints nothing (AC6).

3. **Add records 0010 and 0011: how the repo is run** (AC1, AC2, AC3, AC5).
   - Files: `docs/adr/0010-develop-and-main-for-staging-and-production.md` and `docs/adr/0011-one-repo-without-monorepo-tooling.md`.
   - Each follows the format under "Interface", with the content of its row in "What each record says".
   - 0010:
     - Dated 2026-12-04.
     - Links [architecture §7](../../docs/architecture.md#7-hosting-and-deploy), PRD §7, [`CLAUDE.md` → Git rules](../../CLAUDE.md#git-rules) (from `docs/adr/`: `../../CLAUDE.md#git-rules`), ADR 0001, ADR 0009 and `.github/workflows/pr-title.yml`.
     - The Git rules are linked, not copied.
     - The 2-project limit cites S1 inline, with "accessed 2026-12-09".
     - It can name the first release, `v0.1.0` (#26, on `main`), as the path already used.
     - Deploy on merge is written as planned (#19 for web, v2 for the API).
   - 0011:
     - Dated 2026-12-03.
     - Links [architecture §9](../../docs/architecture.md#9-repo-layout) and `.github/workflows/ci.yml`.
     - States the repo as it is: `api/` and `ingest/` each have `pyproject.toml`, `.python-version`, requirements files and `.env.example`; `web/` has `package.json`, `.nvmrc`, `eslint.config.mjs` and `.env.example`.
   - Check: the AC2 greps on both files.
   - Commit: `docs(adr): add records 0010 and 0011 for branches and repo layout` / `Refs #28`

4. **Add records 0012 and 0013: the model settings** (AC1, AC2, AC3, AC5). Together, because 0013 links 0012 for why the embedding model is a constant.
   - Read S4 first: the Supabase free plan's database size, from https://supabase.com/pricing, noting the date read. If it can't be read as text, 0012 gives no figure for it.
   - 0012:
     - Dated 2026-12-09.
     - Cites S2 for 3,072, 1,536, 768 and the 2,000-dimension limit. It cites S3 for the refused 3,072-value insert, and S4 for the database size.
     - It says 768 is one of the three sizes Google's docs recommend, citing S2 (see the source change below).
     - Links architecture [§4](../../docs/architecture.md#4-data-model) and [§6](../../docs/architecture.md#6-models), and ADR 0009.
   - 0013:
     - Dated 2026-12-05.
     - Names `api/app/settings.py` and `ingest/ingest/embed.py`, links [architecture §6](../../docs/architecture.md#6-models), ADR 0006 and ADR 0012.
     - #12 has no PR yet, so it says the web ask route follows the rule from #12. If #12 merges before this step, it names `web/lib/edges.ts` too.
   - Check: the AC2 greps on both files, and the AC3 greps for `gemini_model: str` and `MODEL`.
   - Commit: `docs(adr): add records 0012 and 0013 for embedding size and answer model` / `Refs #28`

5. **List the records in the architecture doc** (AC6). File: `docs/architecture.md`.
   - §10 gets items 10 to 13, each linked with its record's title.
   - The revision history gets "Dec 13, 2026: decision records 0010 to 0013 (#28)."
   - Commit: `docs(architecture): link decision records 0010 to 0013` / `Refs #28`

6. **Local checks** (AC1 to AC6). No commit: read-only checks, which Claude runs.
   - The greps from the test plan for AC1 to AC4 and AC6.
   - A one-off link and anchor check, as in #6. It is a Python script in the session's scratchpad, not committed, and it uses GitHub's anchor rules on `docs/architecture.md` and `docs/adr/001[0-3]-*.md`.
   - `curl -sI` returns 200 on each new external link.
   - Claude drafts the AC5 table: each number in the new records with its source id.

7. **Push and open the PR** (AC5, AC7). No commit: the developer pushes and opens it.
   - Claude hands over the full `gh pr create --base develop --title 'docs(adr): add decision records 0010 to 0013' --body-file <file>` command.
   - The body has `Closes #28` and the AC5 table, and no closing keyword before any other issue number.
   - CI: `pr-title` passes, and `api`, `ingest` and `web` are skipped.

8. **`/verify-spec 28` and `/spec-page 28`** (AC1 to AC7), before the merge.
   - Files: `specs/028-remaining-adrs/spec.md` (Verification section) and `specs/028-remaining-adrs/page.html` (results).
   - AC7 is marked as checked at merge, so nothing is committed after the squash merge.
   - Commit: `docs(specs): record verification for spec 028` / `Refs #28`, pushed to the same PR.

9. **After the merge** (AC7). No commit.
   - The developer squash-merges, checking the title in the squash dialog.
   - Claude runs `gh pr view <N> --json state,baseRefName,title,body` and `gh issue view 28 --json state`, both read-only, and reports.

**Change to the approved spec's sources:** the spike comment (S2) already says Google's docs "recommend 768, 1536 or 3072" and names 1,536, so S5 needs no new read. Record 0012 says 768 is one of the three recommended sizes, not that Google recommends 768 alone. The S2 row's check on 1,536 is done.

**New dependencies:** none. **New env variables:** none.

## Open questions

Resolved by the developer on 2026-12-13:

1. **Which candidates become records:** only `GEMINI_MODEL` required (0013), with the issue's three. The other eight stay out for the reasons in the "Candidates" table.
2. **Record dates:** 0010 on 2026-12-04, 0011 on 2026-12-03, 0012 on 2026-12-09 and 0013 on 2026-12-05, as proposed.
3. **Gate:** docs only, so approving the plan also counts as `Tests approved`, as in #6.

## Notes for other tickets

- **v2 forwarding ticket (not created yet):** it decides FastAPI's stream format, which is plain text on the spike's `/v1/ask/stream`. The spike also returns `422` for a question over 1,000 characters, while the contract (architecture §5) says `400`, so the forwarding maps or changes it.

## Verification

Checked on 2026-12-14 by /verify-spec (second pass), at `e21e42f` on `docs/028-remaining-adrs` (clean tree, one commit ahead of `origin`, which is at `f397b80`). Status is `Plan approved`, which counts as `Tests approved` for this docs-only ticket (Gate). Claude ran every check below: the greps from the test plan, a one-off link and anchor check (scratchpad script, GitHub's anchor rules, not committed), `curl` on the external links and the figures they back, `gh` on the PR, CI runs, rulesets, environments and repo settings, and the API without `GEMINI_MODEL` (fake key, run outside `api/` so no `.env` is read). The developer has run nothing for this verification.

- **PR:** [#41](https://github.com/chedli-marzo/docs-support-assistant/pull/41), open into `develop`, title `docs(adr): add decision records 0010 to 0013`, body ends `Closes #28`, `closingIssuesReferences` lists #28, merge state `CLEAN`. Its head is `f397b80`, not the local `HEAD`: `e21e42f`, which fixes the first pass's two AC3 gaps, is not pushed. On `f397b80`: [CI run 49246814288](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/49246814288) has `changes` passed and `api`, `ingest` and `web` skipped; `pr-title` passed in [run 49246814324](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/49246814324). The first pass saw `pr-title` fail twice on `1004242` before passing (see Deviations).
- **Tests:** none, docs only. `git diff --name-only develop...HEAD` lists no file under `api/`, `ingest/` or `web/`, so no app's tests or lint were run.
- **Files changed** (`git diff --stat develop...HEAD`): the four records, `docs/architecture.md` (+6, −1), `specs/028-remaining-adrs/spec.md` and `page.html`. This matches "Interface".

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `git diff --stat develop -- 'docs/adr/000[1-9]-*.md'` prints nothing. `ls docs/adr` prints 0001 to 0013, and the four new files have the names under "Interface". |
| AC2 | ✅ | For each new record, the title line is `# 00NN. <title>` and `grep -E '^## '` prints Context, Decision, Alternatives considered, Consequences, in that order, as in 0009. `grep -L 'Status:\*\* Accepted' docs/adr/001[0-3]-*.md` prints nothing. Dates match the table: 0010 2026-12-04, 0011 2026-12-03, 0012 2026-12-09, 0013 2026-12-05. Costs: 0010 the 2-project limit, production's second full index and one developer carrying releases; 0011 setup repeated per app, a Python or lint change made twice; 0012 a migration and full re-embed to change size, retrieval at 3,072 unmeasured; 0013 every environment that answers must set it, and a missing value makes every question fail. |
| AC3 | ✅ at `e21e42f` | Each record states its table row's decision and alternative. **Code:** `ci.yml` has `changes`, `api`, `ingest` and `web` jobs, and `changes` runs an app's job only on `^(<app>/\|\.github/workflows/ci\.yml$)` (0011); `api/` and `ingest/` each have `pyproject.toml`, `.python-version` and requirements files, and `web/` has `package.json`, `.nvmrc` and `eslint.config.mjs` (0011); `MODEL = "gemini-embedding-2"` and `DIMENSIONS = 768` in `ingest/ingest/embed.py`, `output_dimensionality=DIMENSIONS` in `ingest/ingest/gemini.py`, and `vector(768)`, the HNSW cosine index `chunks_embedding_v1_idx` and `threshold_v1` in `db/migrations/0001_init.sql` (0012); `gemini_model: str` with no default and `hide_input_in_errors=True` in `api/app/settings.py`, and `GEMINI_MODEL=gemini-3.8-flash` in `api/.env.example` and `web/.env.example` (0013). **The first pass's two contradictions are fixed in `e21e42f`:** (1) 0013 now says loading the settings fails, and the API loads them on each request, so a question returns 500 and the log names `gemini_model`. Rerun with a fake `GEMINI_API_KEY` and no `GEMINI_MODEL`: `app.main` imports, `POST /v1/ask` returns 500, `Settings()` raises a `ValidationError` on `('gemini_model',)`, and the key is not in the message. (2) 0011 now says each app "is to run somewhere else (Vercel for `web/`, a GitHub Action for `ingest/`, Cloud Run for `api/` in v2)"; `.github/workflows/` holds only `ci.yml` and `pr-title.yml`. **Docs and repo:** the PRD's §7 CI/CD line and architecture §6 and §7 say what 0010, 0012 and 0013 say. The GitHub Environments `staging` and `production` exist. The rulesets allow only squash on `develop` and only merge commits on `main`, and both require `api`, `ingest`, `pr-title` and `web`; the repo's squash commit title is `PR_TITLE`, as 0010 says. `grep -n 'CLAUDE.md#git-rules' docs/adr/0010-*.md` prints one line. Deploy on merge (#19, v2), the eval (M4), #12's ask route and v2 are written as planned. `web/lib` is not on `origin/develop` and #12 has no PR, so 0013 rightly names only `api/`. |
| AC4 | ✅ | The "Candidates" table gives all nine a verdict and a reason; only `GEMINI_MODEL` required is "Yes". `ls docs/adr/001*` prints only 0010 to 0013: the issue's three plus 0013. |
| AC5 | ✅ | Every number in the records cites its source inline. 0010: "Limit of 2 active projects" (S1, Supabase pricing, accessed 2026-12-09). 0012: 3,072 by default, 128 to 3,072, the recommended 768, 1,536 or 3,072, and the 2,000-dimension index limit (S2, issue #3 comment, 2026-12-07); `expected 768 dimensions, not 3072` (S3, spec 007 → Verification, 2026-12-09); "500 MB database size per project" (S4, Supabase pricing, accessed 2026-12-13). 0012's Alternatives repeat 3,072, 2,000, 1,536 and 500 MB without a second cite; each is cited in the same record's Context, and "twice the space" is 1,536 / 768. 0011 holds no numbers; 0013's "500" is the HTTP status the API returns, checked by the run under AC3. Re-read on 2026-12-14: the S2 comment (lines 8 to 10) and spec 007 (line 346) say the same, and supabase.com/pricing still shows "Limit of 2 active projects." and "500 MB database size per project included". |
| AC6 | ✅ | `grep -n 'adr/001[0-3]-' docs/architecture.md` prints four lines in §10 (lines 202 to 205), each with its record's title. The revision history has "Dec 13, 2026: decision records 0010 to 0013 (#28)." The link and anchor check passes 43 of 43 relative links in `architecture.md` and the four records, including `CLAUDE.md#git-rules`, `#repo-layout`, `#invariants-across-components`, `prd.md#7-non-functional-requirements-and-tech-stack` and spec 007's `#verification`; a made-up anchor in `CLAUDE.md` fails it. `curl -sL` returns 200 for both external links (supabase.com/pricing, the issue #3 comment). `grep -rin notion docs/` prints nothing. |
| AC7 | ⏳ at merge | **Met so far:** PR #41 targets `develop`, its title is Conventional Commits and passed `pr-title`, its body has `Closes #28`, and CI is green with `api`, `ingest` and `web` skipped, on `f397b80`. **Not yet:** the push of `e21e42f` and its CI run, the squash merge, and #28 closing (`gh issue view 28` shows `OPEN`). |

**Gaps:**

- **`e21e42f` is not pushed.** Closed on 2026-12-14 (checked by /spec-page): #41's head is `e21e42f`, and on it `changes` and `pr-title` passed and `api`, `ingest` and `web` were skipped. The verification commit `de6874a` and the page commit are still to push.
- **AC7, at merge.** Developer: squash-merge #41, checking the title in the squash dialog. Claude then runs `gh pr view 41 --json state,baseRefName,title,body` and `gh issue view 28 --json state`.

**Deviations from the plan:**

- **A fix commit after the first verification.** `e21e42f` writes 0011's deploy targets as planned and 0013's missing-variable failure as a 500 on each request, closing the first pass's two AC3 gaps the way they proposed. The spec's "What each record says" row for 0013 and `page.html` changed in the same commit.
- **Commit messages without `Refs #28`.** Only `8cbb223` ends with it; the other seven, including the plan's steps 1 and 3 to 5, do not. No effect on `develop`: the squash commit takes the PR's title and body (`PR_TITLE`, `PR_BODY`), and the body has `Closes #28`.
- **PR #41 opened without its title and description** (step 7). The first `pr-title` run (2026-12-13 20:09 UTC) failed on the title `Docs/028 remaining adrs` and the empty body. After the title was fixed, the second (2026-12-14 08:36:30 UTC) failed on the empty body. The third (08:36:47 UTC) passed once the body was set. Fixed before the merge.
- **The PR description has no AC5 table** (steps 6 and 7). It says the sources are in this spec; the table is the AC5 row above.
- **More links than the plan lists:** 0011 links `CLAUDE.md` → Repo layout; 0012 links architecture §2, spec 007 → Verification and `CLAUDE.md` → Invariants. All resolve.
- **0013's list of environments** names local `.env` files, Vercel and Cloud Run, but not GitHub Environments, which the "What each record says" row first listed. `e21e42f` changed the row to match ("every environment that answers questions"); no GitHub Action calls an answer model today (the eval calls `/api/ask`), so the record reads as correct.
- **0013 names only `api/`** for the check, as planned: #12's ask route has no PR yet and `web/lib/` is not on `develop`.

## Done when

- [ ] Every criterion has its evidence
- [x] CI is green on the PR (`api`, `ingest` and `web` skipped, docs only) (#41 at `e21e42f`)
- [ ] `/verify-spec` shows no gaps
- [x] PR into `develop` with `Closes #28` (#41, open)
