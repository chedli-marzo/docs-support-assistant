# Spec 006: `Add the architecture and decision records to the repo`

**Issue:** #6 · **Milestone:** M1 · **Status:** Plan approved (2026-12-09)

**Gate:** this is a docs-only ticket, so approving the plan is the only gate. It also counts as `Tests approved` (open question 6).

## Goal

A reader of the repo, recruiters included, can see how the system is built and why the main choices were made, without access to Notion. The architecture doc covers v1 and v2 end to end, each main decision has its own record in `docs/adr/`, and the facts measured in spike #3 replace the open items they answered.

## Context

- **PRD:** §4 M1 ("Architecture doc and decision records reviewed"), §7 tech stack and hosting, §8 risks (model behind one small layer, cold starts).
- **Architecture:** §1 System, §2 Answer flow, §3 Loading the docs, §6 Models, §7 Hosting and deploy, "Open items for the spike", Revision history. The header names "Technical Decisions pages", which live in Notion and which a repo reader cannot open.
- **Invariants that apply:** these are the facts the docs must not contradict. Threshold per embedding model, and Gemini not called below it. Two embedding columns (`embedding_v1` Gemini 768, `embedding_v2` MiniLM 384), with the same ONNX file for ingest and API in v2. ONNX Runtime only, with no PyTorch in the image. Chunks of about 200 tokens. API contract fixed across v1 and v2. Models from `.env` behind one small layer. Free tiers only. Workload Identity Federation with no key files.
- **Depends on:** #3 (spike; results in the [issue #3 comment](https://github.com/chedli-marzo/docs-support-assistant/issues/3#issuecomment-7478485933) of 2026-12-07, issue closed). #7 (merged in #27): it chose 768 dimensions for `embedding_v1`, which answers the spike's open vector-size question.
- **Source for the decision records:** the Notion page "Technical Decisions" (interview-style answers). The records restate its reasons in the repo. They do not link to it.

## Scope

**In:**

- `docs/architecture.md`:
  - Redraw the §1 system diagram in Mermaid so it covers v1 and v2 (AC2).
  - Check the answer flow, the docs loading, and hosting and deploy.
  - Replace "Open items for the spike" with the spike results.
  - Link the decision records, and update the header and the revision history.
  - Add a short code-structure paragraph to §9 that links ADR 0007 (added).
- `docs/adr/`: the seven decision records listed in AC3, one file each. 0007 is added to the issue's six (open question 7).

**Out:**

- Decisions on the Notion page that the issue does not list. They go to a follow-up ticket in the board's "Later" column (open question 3).
- Changing any decision. In particular, swapping the main and fallback answer models is recorded as an open question and gets its own ticket before M3 (open question 4).
- Any code, migration, env variable or workflow change.
- Changes to `CLAUDE.md` or `docs/prd.md`.
- An ADR index file (`docs/adr/README.md`): the decisions list in `architecture.md` serves as the index.

## Interface

**Files:**

```
docs/architecture.md                                       (edited)
docs/adr/0001-supabase-instead-of-neon.md
docs/adr/0002-typescript-first-then-python-answer-path.md
docs/adr/0003-python-ingest-from-the-start.md
docs/adr/0004-cloud-run-instead-of-render.md
docs/adr/0005-onnx-runtime-instead-of-pytorch.md
docs/adr/0006-gemini-as-model-provider.md
docs/adr/0007-functional-core-imperative-shell.md
```

**Decision record format** (Michael Nygard's ADR template, approved 2026-12-09). The wording is neutral ("We chose…"), not interview answers. Records 0001 to 0006 are dated 2026-12-03, the day those decisions were made. 0007 is dated 2026-12-07, the day the code style went into `CLAUDE.md` (#22).

```markdown
# 0001. Supabase instead of Neon

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

<The problem and the constraints, with links to the architecture sections it touches.>

## Decision

<What was chosen, in one or two sentences.>

## Alternatives considered

<Each alternative, and why it was not chosen.>

## Consequences

<What follows, both good and bad, including the cost of the choice and what would make us revisit it.>
```

**What each record says** (from the Notion page, plus the facts already in the repo). A number appears only if it has a source in "Sources".

| ADR | Decision | Alternative | Consequences to state |
| --- | --- | --- | --- |
| 0001 | Supabase: Postgres, pgvector, Auth and SDKs in one platform | Neon (serverless Postgres only, so Auth would come from elsewhere) | The free plan allows 2 active projects, which are used for staging and production [S1]. Free projects pause after 1 week idle [S1], so a daily Action keeps them awake (arch §7). |
| 0002 | v1 in Next.js with the Vercel AI SDK. In v2 only the answer path moves to FastAPI. | Python from the start | One codebase ships v1 faster. The API contract stays fixed so the eval scores both versions (arch §5). The move is planned for M5, not done. |
| 0003 | Ingest in Python from v1, run as a GitHub Action | TypeScript in v1, rewritten in v2 | No rewrite. In v2 it runs the same ONNX file as the API (arch §3, §6). |
| 0004 | Cloud Run for FastAPI: runs the Docker image and scales to zero | Render: simpler and needs no card, but a free service spins down after 15 minutes idle and takes about a minute to wake [S2] | Needs a billing account. Capped at 0 to 1 instance, 512 MB, with a budget alert. Image stays under Artifact Registry's 0.5 GB (arch §7). No Cloud Run free-tier figures are quoted [S3]. |
| 0005 | MiniLM on ONNX Runtime, no PyTorch | PyTorch (default or CPU-only) | Expected to give a smaller image, lower memory use and a faster start, with no numbers quoted yet [S4]. The v2 Docker image ticket measures the real image and adds the numbers to this record. One ONNX export used by ingest and API (arch §6). |
| 0006 | Gemini, free tier, behind one small layer | OpenAI, Claude | Free-tier limits from the spike [S5]. At 20 answers a day, Flash is tight, and the model swap is an open question for its own ticket. Switching provider is a config change plus that one layer. Chosen by cost, not brand. |
| 0007 (added) | Functional core, imperative shell. The goals are loose coupling and high cohesion. Pure functions over plain data (frozen dataclasses, Pydantic models) hold the logic: the "I don't know" decision, similarity, prompt building, source picking, chunking and rate-limit windows. The edges (routes, the Gemini client, pgvector, the ONNX session) do the I/O and are injected with `Depends` (Python) or passed as arguments (TypeScript). Edges depend on the core, never the reverse: Clean Architecture's dependency rule, without its layers. Classes only where they hold a client; a `typing.Protocol` only once two real implementations exist (the v1 Gemini and v2 MiniLM embedders). The rules live in `CLAUDE.md` → "Code style", which the record links; the record gives the reasons. | Layered Clean Architecture (entities, use cases, adapters in separate folders); OOP with Repository, Service and Factory layers | Core logic is tested with plain inputs and no fakes; only the edges are faked, through `app.dependency_overrides` or mocks. Fewer files and less indirection for a small codebase. Costs: readers who expect layers find no `use_cases/` or `repositories/` folders; the boundary is kept by convention and review, not by folder structure, so a core module importing `fastapi` or `google.genai` must be caught in review. Revisit if the codebase grows past what one reviewer can hold. |

**Sources** (each number in the records and the spike results cites one of these):

| Id | Facts | Source |
| --- | --- | --- |
| S1 | Supabase free plan: "Free projects are paused after 1 week of inactivity", "Limit of 2 active projects." | https://supabase.com/pricing, accessed 2026-12-09 |
| S2 | Render free web service: spins down after "15 minutes without receiving any inbound traffic", and spinning back up "takes about one minute". | https://render.com/docs/free, accessed 2026-12-09 |
| S3 | Cloud Run free tier: the pricing page could not be read as text on 2026-12-09, so ADR 0004 quotes no free-tier figures. | https://cloud.google.com/run/pricing |
| S4 | ONNX Runtime versus PyTorch footprint: no record of the Notion numbers exists, so ADR 0005 quotes none. | Deferred to the v2 Docker image ticket (not created yet), which measures the real image (open question 2). |
| S5 | Gemini answer models working, `gemini-embedding-2` at 3072 by default with 768 available, pgvector indexing limit of 2,000 dimensions, and free-tier RPM, TPM and RPD (read 2026-12-07). | [Issue #3 comment](https://github.com/chedli-marzo/docs-support-assistant/issues/3#issuecomment-7478485933), 2026-12-07 |

**System diagram:** two Mermaid `flowchart LR` blocks in §1, one for v1 (Dec 20) and one for v2 (Dec 31), with the components listed in AC2. GitHub renders them as drawn diagrams. In a terminal they still read as text.

**Spike results section:** the heading `## Open items for the spike` (`docs/architecture.md` lines 166 to 170, between `## 9. Repo layout` and `## Revision history`) and its three bullets are replaced by `## Spike results (#3, 2026-12-07)`, which holds:

- Answer model: `gemini-3.8-flash` and `gemini-3.1-flash-lite` both work on the free tier (tested 2026-12-05 and 2026-12-07).
- Embedding: `gemini-embedding-2` defaults to 3072 dimensions, and 768 can be requested. pgvector indexes take at most 2,000 dimensions, so #7 chose 768.
- The free-tier limits table (RPM, TPM, RPD for both answer models and the embedding model), with the date read and a note that free-tier numbers change.
- What follows:
  - Flash allows 20 answers a day for everyone.
  - The eval must space its calls.
  - Embeddings cap ingest at about 150 chunks a minute.
  - Swapping the main and fallback models is open, for its own ticket before M3. §6 stays as it is.
- A link to the issue #3 comment.

## Data changes

None. Docs only: no tables, migrations, settings or env variables.

## Acceptance criteria

- **AC1:** Given `docs/architecture.md` on this branch, when a reader opens it on GitHub, then it has a system diagram for v1 and v2, the answer flow, loading the docs, and hosting and deploy. Each section agrees with the invariants listed under Context.
- **AC2 (added):** Given the §1 system diagram, now in Mermaid, when GitHub renders it:
  - It shows as two drawn diagrams, v1 and v2.
  - v1 shows the browser, Next.js on Vercel, Supabase, Gemini, and the Python ingest Action started by the admin Re-index button.
  - v2 shows the same, plus FastAPI on Cloud Run with MiniLM on ONNX Runtime, and the ingest writing MiniLM vectors with the same ONNX file.
- **AC3:** Given `docs/adr/`, when a reader lists it, then it holds exactly these seven records, one decision per file:
  - `0001-supabase-instead-of-neon.md`: Supabase instead of Neon
  - `0002-typescript-first-then-python-answer-path.md`: TypeScript first, then the answer path in Python
  - `0003-python-ingest-from-the-start.md`: Ingest job in Python from the start
  - `0004-cloud-run-instead-of-render.md`: Cloud Run instead of Render
  - `0005-onnx-runtime-instead-of-pytorch.md`: ONNX Runtime instead of PyTorch for MiniLM
  - `0006-gemini-as-model-provider.md`: Gemini as the model provider
  - `0007-functional-core-imperative-shell.md`: Functional core, imperative shell instead of layered Clean Architecture (added)
- **AC4 (added):** Given any record in `docs/adr/`, when a reader opens it, then:
  - It has a title, `Status: Accepted` and `Date: 2026-12-03` (0007: `Date: 2026-12-07`).
  - It has the sections Context, Decision, Alternatives considered and Consequences, in that order.
  - Its Consequences names at least one cost or downside of the choice.
- **AC5 (added):** Given any record or the spike results, when a reviewer checks its claims, then:
  - They contradict neither `architecture.md`, the PRD nor the invariants.
  - Nothing not yet done is described as done (v2 has not shipped).
  - Every number cites a source from the "Sources" table: the spike comment, a dated measurement or a dated vendor page.
- **AC6:** Given `docs/architecture.md`, when a reader looks for the spike #3 results:
  - The section `## Open items for the spike`, between `## 9. Repo layout` and `## Revision history`, is gone.
  - In its place, `## Spike results (#3, 2026-12-07)` holds the items listed in "Interface" and links the issue #3 comment.
  - No spike question is left without an answer or an owner: the model swap goes to its own ticket before M3.
- **AC7 (added):** Given `docs/architecture.md` and `docs/adr/*.md`:
  - The header points to `docs/prd.md` and `docs/adr/` instead of the Notion "Technical Decisions pages".
  - `architecture.md` lists and links all seven records.
  - §9 has a short code-structure paragraph that links ADR 0007 (added).
  - Each record links the architecture sections it touches.
  - Every relative link and heading anchor resolves, and no link points to Notion.
  - The revision history has a dated entry for #6.
- **AC8:** Given the PR for this branch, when it is merged:
  - It went into `develop` by squash merge, with a Conventional Commits title and `Closes #6`.
  - CI was green, with `api` skipped because the PR is docs only.
  - Issue #6 is closed.

## Test plan

This ticket is docs only, so each criterion is checked with evidence instead of a pytest test, as in spec 005.

| Criterion | Test |
| --- | --- |
| AC1 | Evidence: `grep -n '^## ' docs/architecture.md` lists the four sections. The reviewer checks them against the invariants in the PR. |
| AC2 | Evidence: GitHub's rendered view of `docs/architecture.md` on the pushed branch shows both diagrams drawn, with no Mermaid error. The reviewer checks them against the component list in AC2. |
| AC3 | Evidence: `ls docs/adr` prints exactly the seven file names in AC3. |
| AC4 | Evidence: for each file, `grep -E '^## '` prints the four sections in order. `grep -L 'Date:\*\* 2026-12-03' docs/adr/000[1-6]-*.md`, `grep -L 'Date:\*\* 2026-12-07' docs/adr/0007-*.md` and `grep -L 'Status:\*\* Accepted' docs/adr/*.md` print nothing. The reviewer checks that each Consequences section names a cost. |
| AC5 | Evidence: the PR description lists each number in the records and the spike results with its source id (S1 to S5). The reviewer reads each record against `architecture.md`. |
| AC6 | Evidence: `grep -n 'Open items for the spike' docs/architecture.md` prints nothing. `grep -n '^## Spike results (#3, 2026-12-07)' docs/architecture.md` prints one line, and that section links the issue #3 comment URL. |
| AC7 | Evidence: run `npx --yes markdown-link-check docs/architecture.md docs/adr/*.md` once (not committed). It checks every relative file link and external URL. GitHub generates heading anchors (`#…`), so the developer also clicks each anchor link in GitHub's rendered view of the branch. `grep -n 'Technical Decisions pages' docs/architecture.md` and `grep -rin notion docs/` print nothing. The revision history has the #6 entry. `grep -n '0007-functional-core-imperative-shell' docs/architecture.md` prints the decisions-list link and the §9 link. |
| AC8 | Evidence: `gh pr view <N> --json state,baseRefName,title,body` shows `MERGED`, `develop`, a Conventional Commits title and `Closes #6`. `gh issue view 6 --json state` shows `CLOSED`. |

## Plan

This should take half a day to a day, so the ticket does not need splitting. It is docs only, so no pytest tests are written: step 2 records that the criteria fail today, which takes the place of the failing-tests step, and approving this plan also counts as `Tests approved` (open question 6). No step adds a dependency or an env variable.

**Branch base:** `docs/006-architecture-adrs` was branched from `feat/007-data-model-api-contract` on purpose, so it carries `3cb55ae` (the spec 007 verification gap) into `develop` with this PR. The developer confirmed on 2026-12-09 that no rebase is needed.

1. **Commit the approved plan.**
   - File: `specs/006-architecture-adrs.md`, with the Status line set to `Plan approved (<date>)`. Under the gate above, that status also means tests are approved.
   - Commit: `docs(specs): add plan for architecture and ADRs` / `Refs #6`

2. **Baseline: the criteria fail today** (AC2, AC3, AC6, AC7). No commit: these are read-only checks.
   - §1 is an ASCII diagram, and its v2 part shows no ingest and no Re-index (AC2).
   - `ls docs/adr` fails because the folder does not exist (AC3).
   - `grep -n 'Open items for the spike' docs/architecture.md` prints line 166 (AC6).
   - `grep -n 'Technical Decisions pages' docs/architecture.md` prints line 3 (AC7).
   - `grep -rin notion docs/` already prints nothing today, because the header names "Technical Decisions pages" without the word Notion, so on its own it proves nothing. The `Technical Decisions pages` grep is added to AC7's evidence (see "Changes to the approved test plan" below).

3. **Redraw the system diagram in Mermaid** (AC1, AC2). File: `docs/architecture.md` §1.
   - The ASCII block is replaced by two ` ```mermaid ` blocks, each a `flowchart LR`. Labels are quoted (`N["Next.js on Vercel"]`), because brackets, dots and slashes in bare labels break Mermaid.
   - **v1 (Dec 20):**
     - The browser talks to Next.js on Vercel.
     - Next.js talks to Supabase (Postgres, pgvector, Auth) and to Gemini (embeds the question and writes the answer).
     - The admin Re-index button in Next.js starts the GitHub Action "ingest" (Python) through `workflow_dispatch`.
     - The Action reads the n8n docs sitemap and pages, gets embeddings from Gemini, and writes `chunks` and `index_runs` to Supabase.
   - **v2 (Dec 31):**
     - The browser talks to Next.js, which forwards `/api/ask` and `/api/feedback` to FastAPI on Cloud Run with the shared API key.
     - FastAPI embeds the question with MiniLM on ONNX Runtime, searches Supabase, and calls Gemini for the answer.
     - Next.js still talks to Supabase for Auth and the admin page reads.
     - The Re-index button starts the same Action. The Action now embeds chunks with the same MiniLM ONNX file as the API and writes them to Supabase.
     - The diagram does not say whether v2 ingest still makes Gemini embeddings: the docs do not decide it.
   - Reread §2, §3 and §7 against the invariants listed under Context. No change is expected; any contradiction found is fixed in this step and named in the commit body.
   - Check: the Mermaid Live Editor (mermaid.live) or VS Code's Markdown preview draws both blocks with no error. GitHub's rendering is checked in step 9.
   - Commit: `docs(architecture): redraw system diagram in Mermaid` / `Refs #6`

4. **Replace the spike open items with the results** (AC5, AC6). File: `docs/architecture.md`, lines 166 to 170.
   - The heading `## Open items for the spike` and its three bullets are replaced by `## Spike results (#3, 2026-12-07)`, holding the items listed under "Interface".
   - The section opens with one line that links the issue #3 comment as the source of every number in it (S5).
   - The free-tier table copies three rows from the comment exactly: `gemini-3.8-flash`, `gemini-3.1-flash-lite` and `gemini-embedding-2`. It says the values were read on 2026-12-07 and that free-tier numbers change.
   - The model swap is written as an open question for its own ticket before M3. §6 is not changed.
   - Commit: `docs(architecture): replace spike open items with results` / `Refs #6`

5. **Add decision records 0001 to 0006** (AC3, AC4, AC5). Files: the six `docs/adr/000[1-6]-*.md` files listed in AC3.
   - Each file follows the approved format: title `# 000N. <decision>`, `Status: Accepted`, `Date: 2026-12-03`, then Context, Decision, Alternatives considered and Consequences. The content comes from the "What each record says" table.
   - Links to architecture sections use GitHub's heading anchors, for example `../architecture.md#7-hosting-and-deploy` and `../architecture.md#6-models`.
   - Each number cites its source inline: the vendor URL with "accessed 2026-12-09" (S1, S2), or the issue #3 comment (S5). ADR 0004 gives no Cloud Run free-tier figures (S3), and ADR 0005 gives no footprint numbers (S4).
   - v2 work is written as planned (for example "In v2 the answer path moves to FastAPI"), never as done.
   - Commit: `docs(adr): add decision records 0001 to 0006` / `Refs #6`

6. **Add decision record 0007 and the §9 code-structure paragraph** (AC3, AC4, AC5, AC7). Files: `docs/adr/0007-functional-core-imperative-shell.md` and `docs/architecture.md` §9.
   - ADR 0007 is dated `2026-12-07`, the day #22 added "Code style" to `CLAUDE.md`. Its content comes from the 0007 row of the table. It links the rules at `../../CLAUDE.md#code-style` and does not copy them.
   - §9 gets two or three sentences: logic lives in pure core functions, I/O lives at the edges and is injected, and a link to ADR 0007.
   - These are kept together because the paragraph exists to link the record.
   - Commit: `docs(adr): add decision record 0007 for code structure` / `Refs #6`

7. **Link the records from the architecture doc** (AC7). File: `docs/architecture.md`.
   - The header line becomes "Companion to the [PRD](prd.md) and the [decision records](adr/)."
   - A new `## 10. Decisions` section, after §9 and before the spike results, lists the seven records, each linked with its title.
   - The revision history gets a new entry: "Dec 9, 2026: Mermaid system diagram, spike results and decision records 0001 to 0007 (#6)."
   - Commit: `docs(architecture): link the decision records` / `Refs #6`

8. **Local checks** (AC1, AC3, AC4, AC6, AC7). No commit: these are read-only checks, which Claude runs.
   - Run the greps from the test plan for AC1, AC3, AC4 and AC6. Each should print what the test plan expects.
   - `grep -n 'Technical Decisions pages' docs/architecture.md` and `grep -rin notion docs/` print nothing. `grep -n '0007-functional-core-imperative-shell' docs/architecture.md` prints two lines (AC7).
   - Run `npx --yes markdown-link-check docs/architecture.md docs/adr/*.md`. Node 24 is installed, and nothing is committed. All relative links must pass. If a vendor site refuses the checker (403) but opens in a browser, that is recorded and accepted.

9. **Push and open the PR** (AC2, AC5, AC7, AC8). No commit: the developer pushes and opens it.
   - Open a draft PR into `develop`, titled `docs(architecture): add system diagrams and decision records`, with `Closes #6` in the description.
   - Claude drafts the description, including the table of each number with its source id (S1 to S5) for AC5. The description also says the PR carries `3cb55ae`, the spec 007 verification fix.
   - On GitHub's rendered view of the branch, the developer checks that both Mermaid diagrams draw (AC2) and clicks each heading-anchor link (AC7).
   - CI: `changes` passes and `api` is skipped (AC8).

10. **`/verify-spec 6`** (AC1 to AC8).
    - File: `specs/006-architecture-adrs.md`. A "Verification" section records the evidence.
    - AC8 is marked as checked at merge, so nothing has to be committed after the squash merge. A commit made after the merge would be stranded on the old branch, which is what happened to `3cb55ae`.
    - Commit: `docs(specs): record verification for spec 006` / `Refs #6`

11. **After the merge** (AC8). No commit.
    - The developer marks the PR ready and squash-merges it into `develop`.
    - Claude runs `gh pr view <N> --json state,baseRefName,title,body` and `gh issue view 6 --json state`, both read-only, and reports the result.
    - The developer drags #28 into the board's "Later" column (Done when).

**Change to the test plan** (approved with the plan on 2026-12-09): AC7 adds `grep -n 'Technical Decisions pages' docs/architecture.md` printing nothing. `grep -rin notion docs/` passes even before any change, so on its own it checks nothing.

**New dependencies:** none committed. `npx --yes markdown-link-check` runs once and is not committed.

**New env variables:** none.

## Open questions

Resolved by the developer on 2026-12-09:

1. **Record format:** Nygard's template (Status, Date, Context, Decision, Alternatives considered, Consequences), with neutral wording, dated 2026-12-03.
2. **Source for the ONNX numbers (S4):** there is no record of the Notion figures (5.5 GB, 1.1 GB RAM, 185 MB, about 210 MB RAM, about 1 s startup). ADR 0005 keeps the decision but quotes no numbers. The v2 Docker image ticket, not created yet, measures image size, memory use and startup on the real image and adds them to ADR 0005. Its acceptance criteria should list this measurement when it is written.
3. **Decisions the issue does not list:** left out. Follow-up ticket #28, "Document remaining technical decisions as ADRs", in the board's "Later" column.
4. **Main and fallback answer models:** recorded as open in the spike results and ADR 0006. The swap gets its own spec before M3, and architecture §6 is unchanged.
5. **Diagram format:** Mermaid, because the doc is read mainly on GitHub.
6. **The `Tests approved` gate:** docs-only ticket, so plan approval is the only gate.
7. **ADR 0007, functional core and imperative shell:** added to #6 on 2026-12-09 at the developer's request, after the spec was approved, although the issue lists six records. It is the decision a code reviewer asks about first, and it adds about an hour. The rules stay in `CLAUDE.md` → "Code style", unchanged; the record gives the reasons and links there. #28 now numbers its records from 0008.

## Verification

Checked by hand on 2026-12-09, at `7613dfe`, on [PR #29](https://github.com/chedli-marzo/docs-support-assistant/pull/29). The `/verify-spec` command is not installed in this session.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | §1 System (line 5), §2 Answer flow (line 36), §3 Loading the docs (line 40) and §7 Hosting and deploy (line 168) are present. §2, §3 and §7 were reread against the invariants in step 3 and needed no change. |
| AC2 | ✅ | The v1 diagram (lines 9 to 18) and the v2 diagram (lines 22 to 34) have every component AC2 lists, and v2 has one MiniLM-on-ONNX node shared by the API and the ingest. The developer confirmed on 2026-12-09 that GitHub draws both on PR #29. |
| AC3 | ✅ | `ls docs/adr` prints exactly the seven files listed in AC3. |
| AC4 | ✅ | Every record has Context, Decision, Alternatives considered and Consequences, in that order. The `Date` and `Status` greps print nothing. Each Consequences names a cost: 0001 the 2-project limit and the tie to Supabase Auth; 0002 the answer path written twice; 0003 two languages from v1; 0004 a billing account and more setup; 0005 our own tokenizing and pooling, and re-embedding on a new export; 0006 the tight free tier; 0007 a boundary kept only by review. |
| AC5 | ✅ | Each number cites S1, S2 or S5, or the PRD or architecture section it comes from. ADR 0004 quotes no Cloud Run figures (S3) and ADR 0005 no footprint (S4). v2 is written as planned everywhere. PR #29's description has the table of numbers and their sources. |
| AC6 | ✅ | `Open items for the spike` matches 0 lines. `## Spike results (#3, 2026-12-07)` matches 1 line and links the issue #3 comment. |
<<<<<<< HEAD
| AC7 | ✅ | The header links `prd.md` and `adr/`. §10 lists all seven records, and the `0007-functional-core-imperative-shell` grep matches 2 lines (§9 and §10). `Technical Decisions pages` and `notion` match nothing in `docs/`. The revision history has the #6 entry. All 49 relative links and anchors resolve under a one-off check that uses GitHub's anchor rules. The 4 external links (Supabase, Render, Cloud Run, issue #3) returned HTTP 200 on 2026-12-09. The developer clicked the anchor links on PR #29 on 2026-12-09, and they work. |
| AC8 | ⚠️ partly met | **Met:** PR #29 was squash-merged into `develop` at 2026-12-09 11:09 UTC (`d0e11d2`), with `Closes #6` in its description and the PR title `docs(architecture): add system diagrams and decision records`. [CI run 48287973528](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/48287973528): `changes` succeeded and `api` was skipped. **Not met:** the squash commit's title is `Docs/006 architecture adrs (#29)`, the PR's title before the edit, so it is not Conventional Commits. Issue #6 did not close on merge, although GitHub listed it as linked and `develop` is the default branch; Claude closed it by hand at 11:20 UTC with "Done in #29 and #30." The commit after the merge went in through a second PR, #30, also squash-merged as `Docs/006 architecture adrs (#30)` (`47c4020`). |

**Gaps:**

One accepted gap, AC8: the two squash commits on `develop` (`d0e11d2`, `47c4020`) have non-Conventional titles. `develop` blocks force pushes, so they stay. To prevent this, the repo's squash setting can use the PR title and description (`squash_merge_commit_title=PR_TITLE`, `squash_merge_commit_message=PR_BODY`); it is currently `COMMIT_OR_PR_TITLE` and `COMMIT_MESSAGES`.

- Fixed on 2026-12-09: PR #29 was opened with the title `Docs/006 architecture adrs` and an empty description. `gh pr edit` set the Conventional Commits title and the drafted description, which has `Closes #6` and the sources table.
=======
| AC7 | ✅, ⏳ anchor clicks | The header links `prd.md` and `adr/`. §10 lists all seven records, and the `0007-functional-core-imperative-shell` grep matches 2 lines (§9 and §10). `Technical Decisions pages` and `notion` match nothing in `docs/`. The revision history has the #6 entry. All 49 relative links and anchors resolve under a one-off check that uses GitHub's anchor rules. The 4 external links (Supabase, Render, Cloud Run, issue #3) returned HTTP 200 on 2026-12-09. The developer still has to click the anchor links on GitHub. |
| AC8 | ✅ so far, ⏳ at merge | PR #29 targets `develop`, and its title is `docs(architecture): add system diagrams and decision records`. GitHub links it to close #6. [CI run 48287973528](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/48287973528): `changes` succeeded and `api` was skipped, and `mergeStateStatus` is `CLEAN`. The squash merge and closing #6 are checked at merge, with no commit after it. |

**Gaps:**

1. The developer confirms that the Mermaid diagrams draw (AC2) and that the anchor links work (AC7) on PR #29.
2. Fixed on 2026-12-09: PR #29 was opened with the title `Docs/006 architecture adrs` and an empty description. `gh pr edit` set the Conventional Commits title and the drafted description, which has `Closes #6` and the sources table.
>>>>>>> origin/develop

**Deviations from the plan:**

- Steps 6 and 7 went into one commit (`7613dfe`), at the developer's request.
- Claude ran no Mermaid render check in step 3 and no `npx markdown-link-check` in step 8, because the auto-mode permission check blocked running `npx` packages. In their place: the developer's preview at step 3, the one-off link and anchor check, and `curl` on the 4 external links.
- Someone merged `develop` into the branch on GitHub (`6753bbc`, a merge that changed no files) before the push. The local commits for steps 4 to 7 were rebased onto it, so their hashes changed (`c1ff8bf`, `dd94d47`, `7613dfe`).
- PR #29 was opened ready for review, not as a draft, and without the drafted title and description. Claude set both with `gh pr edit` at the developer's request.
<<<<<<< HEAD
- PR #29 was merged at `d6b5f60`, before the verification marks for AC5, AC8, AC2 and AC7 were committed. `9413253` (AC5 and AC8) went into `develop` through a second PR, #30. `f9ef776` (AC2 and AC7) and this AC8 record were committed after both merges and reach `develop` through a third PR. The plan meant to avoid commits after the merge.
=======
>>>>>>> origin/develop

**Known limits:** ADR 0004 quotes no Cloud Run free-tier figures. ADR 0005's footprint numbers wait for the v2 Docker image ticket, which does not exist yet; when it is written, its acceptance criteria must include that measurement.

## Done when

- [x] Every criterion has its evidence (AC8 partly met, see Verification)
- [x] CI is green on the PR (`api` skipped, docs only)
- [x] `/verify-spec` shows no gaps (checked by hand on 2026-12-09)
- [x] PR into `develop` with `Closes #6` (#29, merged 2026-12-09; #6 closed by hand)
- [ ] Follow-up ticket #28 for the remaining Notion decisions is in the board's "Later" column, and numbers its records after 0007
