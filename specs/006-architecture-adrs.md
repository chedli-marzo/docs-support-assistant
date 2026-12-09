# Spec 006: `Add the architecture and decision records to the repo`

**Issue:** #6 · **Milestone:** M1 · **Status:** Spec approved (2026-12-09)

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
| AC7 | Evidence: run `npx --yes markdown-link-check docs/architecture.md docs/adr/*.md` once (not committed). It checks every relative file link and external URL. GitHub generates heading anchors (`#…`), so the developer also clicks each anchor link in GitHub's rendered view of the branch. `grep -rin notion docs/` prints nothing. The revision history has the #6 entry. `grep -n '0007-functional-core-imperative-shell' docs/architecture.md` prints the decisions-list link and the §9 link. |
| AC8 | Evidence: `gh pr view <N> --json state,baseRefName,title,body` shows `MERGED`, `develop`, a Conventional Commits title and `Closes #6`. `gh issue view 6 --json state` shows `CLOSED`. |

## Plan

<Filled by /plan-from-spec once the spec is approved: numbered steps, each with the files it touches and the criteria it covers.>

## Open questions

Resolved by the developer on 2026-12-09:

1. **Record format:** Nygard's template (Status, Date, Context, Decision, Alternatives considered, Consequences), with neutral wording, dated 2026-12-03.
2. **Source for the ONNX numbers (S4):** there is no record of the Notion figures (5.5 GB, 1.1 GB RAM, 185 MB, about 210 MB RAM, about 1 s startup). ADR 0005 keeps the decision but quotes no numbers. The v2 Docker image ticket, not created yet, measures image size, memory use and startup on the real image and adds them to ADR 0005. Its acceptance criteria should list this measurement when it is written.
3. **Decisions the issue does not list:** left out. Follow-up ticket #28, "Document remaining technical decisions as ADRs", in the board's "Later" column.
4. **Main and fallback answer models:** recorded as open in the spike results and ADR 0006. The swap gets its own spec before M3, and architecture §6 is unchanged.
5. **Diagram format:** Mermaid, because the doc is read mainly on GitHub.
6. **The `Tests approved` gate:** docs-only ticket, so plan approval is the only gate.
7. **ADR 0007, functional core and imperative shell:** added to #6 on 2026-12-09 at the developer's request, after the spec was approved, although the issue lists six records. It is the decision a code reviewer asks about first, and it adds about an hour. The rules stay in `CLAUDE.md` → "Code style", unchanged; the record gives the reasons and links there. #28 now numbers its records from 0008.

## Done when

- [ ] Every criterion has its evidence
- [ ] CI is green on the PR (`api` skipped, docs only)
- [ ] `/verify-spec` shows no gaps
- [ ] PR into `develop` with `Closes #6`
- [ ] Follow-up ticket #28 for the remaining Notion decisions is in the board's "Later" column, and numbers its records after 0007
