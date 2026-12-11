# Spec 009: `Python ingest: read the sitemap and split the docs into chunks`

**Issue:** #9 · **Milestone:** M2 · **Status:** Tests approved (PR 1 2026-12-09, PR 2 2026-12-09)

## Goal

Create the `ingest/` job's first half: read the docs base URL from `settings`, list every page in the site's sitemap, keep each page's main text, and split it by headings into chunks of at most 200 tokens that keep their page URL and heading anchor. Each chunk starts with its page title and heading, so sections with the same name on different pages can be told apart. Pages whose text has not changed since the last stored run are skipped, so #10 only embeds what changed and stays inside Gemini's free embedding limits.

## Context

- **PRD:** §4 M2 ("n8n docs loaded, split and embedded in Supabase … CI green"), §5 in scope ("docs loading and indexing", "configurable docs base URL"), §8 risk "Docs change after indexing".
- **Architecture:** §3 Loading the docs, §4 data model (`documents.url` without anchor, `content_hash`; `chunks.heading_anchor` null before the first heading, `token_count > 0`; `settings.docs_base_url`), §9 functional core over plain data. ADR 0003 (pipeline of functions: sitemap → pages → chunks → embeddings → upsert; this ticket stops after chunks), ADR 0007.
- **Invariants that apply:** chunking (split by headings, about 200 tokens, MiniLM reads at most 256, keep the heading anchor); functional core, imperative shell; tests never call Supabase; never print secret values; each app has its own requirements, tests and `.env.example`; CI runs a job only when its folder changes.
- **Depends on:**
  - #8 (merged): staging has `settings` (one row, `docs_base_url = https://docs.n8n.io`) and `documents`.
  - #4 (merged): `SUPABASE_DB_URL` (session pooler) in `ingest/.env.example` and in both GitHub Environments.
  - #5 (merged): spec 005 leaves the `ingest` CI job and its required check to "the ticket that creates `ingest/`", which is this one.
- **Used by:** #10 (embeds these chunks, writes `documents` with `content_hash` and `chunks`, deletes pages that left the sitemap, and decides when failed pages fail the run; skipping has real effect from #10's second run on), #11 (runs the job in an Action), #17 (another docs site may need its own extraction rule).
- **The n8n docs today (checked 2026-12-09):**
  - Built with GitBook, not MkDocs. `https://docs.n8n.io/sitemap.xml` is a `<sitemapindex>` of 10 child sitemaps (`/sitemap-pages.xml`, `/deploy/sitemap-pages.xml`, …), which list 1,443 page URLs. All are on `docs.n8n.io`, none has a trailing slash or a fragment, and there are no duplicates.
  - A page is about 625 KB of HTML, so a full run downloads about 900 MB.
  - The page body is inside `<main id="gitbook-main-content">`, which also holds a breadcrumb `<nav>`, "On this page", Previous/Next links, "Last updated <time>1 month ago</time>" and a "Was this helpful?" widget. The `h1` (page title) has no `id`; `h2` and `h3` have one (for example `id="nodeapierror"`, `id="common-usage-patterns-1"`).
  - GitBook also serves each page as Markdown at `<url>.md` (about 8 KB). There, some headings carry no anchor. Decision 1 keeps the HTML.

## Scope

**In:**

- New app `ingest/` (Python 3.12), self-contained like `api/`: `requirements.txt`, `requirements-dev.txt` (pytest, ruff), `pyproject.toml`, `.python-version`, package `ingest/ingest/`, tests in `ingest/tests/`. `ingest/.env.example` already exists and does not change.
- Pure core: parse a sitemap, extract a page's title and sections from its HTML, hash the extracted text, split sections into chunks that start with `<page title> > <heading>`, decide which pages are unchanged.
- Shell: read `settings.docs_base_url` and the stored `documents (url, content_hash)` (read only), fetch the sitemap and pages over HTTP, print a summary. Both are injected, so tests use fakes.
- Run command `python -m ingest`, which prints the summary (Interface).
- The all-MiniLM-L6-v2 `tokenizer.json`, committed under `ingest/`, with its source and license noted next to it (decision 2).
- CI: an `ingest` job in `.github/workflows/ci.yml`, built like the `api` job, and `ingest` added as a required check to the "protect develop" and "protect main" rulesets (the developer changes the rulesets).
- `CLAUDE.md` → Commands: the `ingest/` install, run, test and lint commands.

**Out:**

- Embedding, and writing `documents`, `chunks` or `index_runs`: #10. This ticket writes nothing to the database.
- Removing stored pages that left the sitemap: #10 (decision 5).
- The failure threshold that marks a run `failed`: #10 (decision 6).
- The GitHub Action and its `workflow_dispatch`: #11.
- Extraction rules for docs sites built with something other than GitBook: #17.
- Concurrent fetching, retries with backoff for pages, and using the sitemap's `<lastmod>`.
- A flag to re-chunk unchanged pages: the Runbook covers it (decision 4).

## Delivery: two PRs (decision 7)

One issue, one spec and one plan; two PRs into `develop`, merged in order.

| | PR 1: extract and chunk | PR 2: sitemap, fetch and run |
| --- | --- | --- |
| Branch | `feat/009-ingest-sitemap-chunks` (the current one) | `feat/009-ingest-run`, created from `develop` after PR 1 is merged |
| Holds | The `ingest/` app files, `extract_page`, `split_page`, the content hash and the unchanged rule, `tokenizer.json`, the CI `ingest` job and required check, the install, test and lint commands in `CLAUDE.md` | `parse_sitemap`, the HTTP fetch, the read of `settings` and `documents`, `python -m ingest` with its summary, error exits and run result, the run command in `CLAUDE.md`, the real run against the n8n docs |
| Criteria | AC3, AC4, AC5, AC6, AC7, AC8, AC10 | AC1, AC2, AC9, and the real-run evidence for AC5, AC6 and AC7 |
| Dependencies | `tokenizers`, an HTML parser | An HTTP client, a Postgres driver |
| Body | `Refs #9` | `Closes #9` |

- PR 1 creates `ingest/`, so it brings the CI job, and its tests run in CI from its first push. Nothing in PR 1 touches the network or the database.
- Each PR has its own tests-first step and its own commits, as in "How we work". `/verify-spec 9` runs on PR 2 and checks all ten criteria.
- PR 2 starts from `develop` after PR 1's squash merge, not from PR 1's branch: after a squash, that branch still holds PR 1's original commits.

## Interface

**Run** (from `ingest/`, with `SUPABASE_DB_URL` in `ingest/.env` or the environment):

```bash
python -m ingest
```

1. Reads `settings.docs_base_url` and every `documents (url, content_hash)` row. Never prints the database URL.
2. Fetches `<base_url>/sitemap.xml`. A `<sitemapindex>` is followed to its child sitemaps. The page list is every `<loc>` that equals the base URL or starts with `<base_url>/`, without duplicates, in sitemap order. A trailing `/` on the base URL is ignored.
3. For each page: fetches the HTML, extracts the page, hashes it, skips it if the hash equals the stored one, otherwise splits it into chunks.
4. Prints a summary and exits `0`, even when some pages failed (decision 6). Example of the format, not real numbers:

   ```text
   sitemap https://docs.n8n.io/sitemap.xml: 1443 pages
   processed 1441 (unchanged 0, chunked 1441), failed 2, chunks 9812, max tokens 200
   failed https://docs.n8n.io/some/page: HTTP 503
   failed https://docs.n8n.io/other/page: no main text
   ```

   `processed` counts the pages read without error, and `processed + failed` equals the pages listed. Every failed page gets one line with its URL and the error message. The run also returns the counts and the failed URLs with their reasons as data, so #10 can apply its failure threshold.

   Exits `1` with a one-line message, and fetches no page, when: `SUPABASE_DB_URL` is unset or the database can't be reached, `settings` has no row, the sitemap can't be fetched or parsed, or it lists no page under the base URL.

**Core types** (frozen dataclasses; names may be adjusted in the plan):

```python
@dataclass(frozen=True)
class Section:
    anchor: str | None   # the heading's id; None before the page's first anchored heading
    heading: str | None  # the heading text; None before the page's first anchored heading
    body: str            # the text up to the next anchored heading; blocks separated by newlines

@dataclass(frozen=True)
class Page:
    url: str             # as listed in the sitemap, no anchor
    title: str           # the h1 text
    sections: tuple[Section, ...]
    content_hash: str    # sha256 hex of the title and every section's anchor, heading and body

@dataclass(frozen=True)
class Chunk:
    url: str
    heading_anchor: str | None
    content: str         # "<title> > <heading>" (or "<title>"), a newline, then part of the body
    token_count: int     # MiniLM tokens of content, without [CLS] and [SEP], 1 to 200
```

**Core functions:**

- `parse_sitemap(xml: str, base_url: str) -> tuple[list[str], list[str]]`: the page URLs and the child sitemap URLs.
- `extract_page(url: str, html: str) -> Page`: the main text, split into sections at each `h2` to `h6` that has an `id`.
- `split_page(page: Page, count_tokens: Callable[[str], int], max_tokens: int = 200) -> list[Chunk]`.
- A page is unchanged when `known_hashes.get(page.url) == page.content_hash`.

**Main text rule (GitBook):** the content of `<main>`, without the page header's breadcrumb and "On this page", the Previous/Next links, the "Last updated" line, the feedback widget, and any `nav`, `script`, `style`, `svg` and `button`. The title comes from the `h1`. Paragraphs, list items, table rows and code lines are kept as separate lines. The exact selectors are set in the plan and kept in one place, so #17 can add rules for other sites.

**Chunk prefix (decision 3):** every chunk's content starts with one line, `<page title> > <heading>`, or `<page title>` for text before the first anchored heading. The heading is not repeated in the body. The line counts toward the 200 tokens, so the body gets what is left.

**Token count (decision 2):** the all-MiniLM-L6-v2 tokenizer, loaded from the committed `tokenizer.json` with the `tokenizers` package and passed to `split_page` as `count_tokens`. At most 200 tokens plus MiniLM's 2 special tokens stays under its 256-token limit.

## Data changes

- Database: none. The job reads `settings.docs_base_url` and `documents (url, content_hash)` and writes nothing.
- Env variables: none new. `SUPABASE_DB_URL` exists since #4. `GEMINI_API_KEY` is not used until #10.
- New dependencies in `ingest/requirements.txt`:
  - Runtime: `tokenizers`, for exact token counts (decision 2). PR 1.
  - Committed file: all-MiniLM-L6-v2's `tokenizer.json` (about 0.5 MB, Apache-2.0); the plan sets its path. PR 1.
  - An HTML parser (PR 1), an HTTP client and a Postgres driver (PR 2), chosen in the plan.
- Repository settings: required check `ingest` on both rulesets.

## Runbook

**Force a full rebuild** (decision 4), for example after a change to the extraction or the splitter. Unchanged pages are otherwise skipped and keep their old chunks.

```sql
delete from documents; -- its chunks are deleted with it (on delete cascade)
```

Then run the ingest job again. Until it finishes, the answer path finds no chunks and says "I don't know".

## Acceptance criteria

- **AC1:** Given `settings.docs_base_url` is `https://docs.n8n.io` and its `sitemap.xml` is a sitemap index of child sitemaps, when the job runs, then it reads every child sitemap, and the page list is every `<loc>` under the base URL, in sitemap order. URLs on another host and duplicate URLs are dropped (added).
- **AC2 (added):** Given the database can't be reached, `settings` has no row, the sitemap returns an HTTP error or isn't XML, or the sitemap lists no page under the base URL, when the job runs, then it exits `1` with a one-line message, fetches no page, and prints no part of `SUPABASE_DB_URL`.
- **AC3:** Given a page in GitBook's markup, when it is extracted, then the page has the `h1` text as its title and the body text, and contains none of: the site header, navigation and footer, the breadcrumb, "On this page", the Previous/Next links, "Last updated", the "Was this helpful?" widget, scripts and styles.
- **AC4:** Given an extracted page, then each `h2` to `h6` with an `id` starts a new section whose anchor is that `id` and whose heading is the heading text. The body runs to the next such heading. Text before the first such heading is a section with anchor and heading `None` (spec 007). A heading without an `id` does not start a section; its text stays in the current body (added).
- **AC5:** Given a section, when it is split, then every chunk has 1 to 200 tokens, prefix line included. A section whose prefix and body fit in 200 tokens is one chunk. A longer body is split at block boundaries (paragraph, list item, table row, code line); a single block that doesn't fit is split by lines, then by words, and a single word that doesn't fit is cut (added). The chunks' bodies keep the section's body in order, with nothing dropped or repeated (added).
- **AC6:** Given a page's chunks, then each one has the page URL as listed in the sitemap (no anchor) and its section's anchor, so the source link is `<url>#<anchor>`, or `<url>` when the anchor is `None`. `token_count` is the token count of the chunk's whole content. A section with only a heading and no body produces no chunk (added).
- **AC7 (added, decision 3):** Given a page titled `Google Sheets` with a section `Operations`, when it is split, then every chunk of that section starts with the line `Google Sheets > Operations`, followed by its part of the body, and the heading is not repeated below it. A chunk of text before the first heading starts with the line `Google Sheets`.
- **AC8:** Given stored hashes `{url: content_hash}`, when a page's extracted text hashes to the stored value, then it is skipped and produces no chunk. A page with a different hash, or not stored yet, is chunked. Two copies of the same page that differ only in markup outside the main text (the "Last updated" time, element ids and classes, scripts) have the same hash (added).
- **AC9 (added, decision 6):** Given a page that returns an HTTP error, times out, or has no main text, when the job runs, then that page produces no chunk, the other pages are still processed, and the job exits `0`. The summary shows `processed` and `failed` counts that add up to the pages listed, and one line per failed page with its URL and error message. The run's result holds the same counts and failures as data, for #10.
- **AC10:** Given a PR into `develop` or `main` that changes `ingest/` or `ci.yml`, then the CI job `ingest` runs `ruff check .`, `ruff format --check .`, the xfail check and `pytest` in `ingest/`, including the splitter tests, and is a required check in both rulesets. A PR that changes neither skips it. `CLAUDE.md` → Commands lists the `ingest/` install, test and lint commands, and the run command once PR 2 adds it.

## Test plan

Unit tests run on plain strings: hand-written HTML and sitemap fixtures that copy GitBook's structure (`<main>`, `header` with breadcrumb `nav` and `h1`, the body, then the Previous/Next, "Last updated <time>" and feedback blocks) with made-up text, not text copied from the n8n docs. HTTP fetches and the database read are injected and replaced with fakes; no test touches the network or Supabase. Token counts use the committed `tokenizer.json`, a local file. AC1, AC5, AC6 and AC7 also get evidence from one real run against the n8n docs, which reads `settings` from staging. That run needs `python -m ingest`, so it happens in PR 2.

| Criterion | Test |
| --- | --- |
| AC1 | `test_sitemap_index_is_followed_to_every_page`, `test_off_site_and_duplicate_urls_are_dropped`. Evidence `real_run_lists_every_sitemap_page`: the summary's page count equals the `<loc>` count of the child sitemaps (1,443 on 2026-12-09). |
| AC2 | `test_unreadable_sitemap_stops_the_run`, `test_empty_sitemap_stops_the_run`, `test_missing_settings_row_stops_the_run`. Evidence `database_error_hides_the_url`: a run with a wrong password exits `1`, and its output contains neither the password nor the URL. |
| AC3 | `test_main_text_drops_navigation_and_page_chrome`, `test_title_comes_from_h1` |
| AC4 | `test_each_anchored_heading_starts_a_section`, `test_text_before_first_heading_has_no_anchor`, `test_heading_without_id_stays_in_current_section` |
| AC5 | `test_short_section_is_one_chunk`, `test_long_section_splits_at_block_boundaries`, `test_oversized_block_splits_by_lines_then_words`, `test_no_chunk_exceeds_200_tokens`, `test_chunks_keep_all_body_text_in_order`. Evidence `real_run_max_tokens`: the summary's max tokens is at most 200. |
| AC6 | `test_chunk_keeps_page_url_and_anchor`, `test_token_count_includes_prefix`, `test_heading_only_section_makes_no_chunk`. Evidence `real_anchors_resolve`: three chunks picked at random from the real run, opened as `<url>#<anchor>`, scroll to the heading named in their first line. |
| AC7 | `test_chunk_starts_with_page_title_and_heading`, `test_chunk_before_first_heading_starts_with_page_title`. Evidence `real_run_prefixes`: two integration pages' "Operations" chunks start with different page titles. |
| AC8 | `test_unchanged_page_is_skipped`, `test_changed_or_new_page_is_chunked`, `test_hash_ignores_markup_outside_main_text` |
| AC9 | `test_failed_page_is_reported_and_run_continues`, `test_page_without_main_text_is_reported`, `test_processed_and_failed_add_up_to_pages_listed` |
| AC10 | Evidence `ingest_ci_job_runs_and_is_required`: the PR's `ingest` check passes; the rules API lists `ingest` as a required check for `develop` and `main`; `git diff` of `CLAUDE.md` shows the commands. |

## Plan

About 1.5 days: PR 1 about a day (steps 0 to 5), PR 2 about half a day (steps 6 to 11). The spec already splits the ticket, so no further split is needed.

**Checked on 2026-12-09** in a throwaway venv in the scratchpad, on real n8n pages. Nothing from it is committed.

- **Parser speed.** The stdlib `html.parser` reads a 625 KB page in 0.03 s (`lxml` 0.02 s), about 45 s for a full run. So `beautifulsoup4` with `html.parser`, and no `lxml`.
- **Streamed blocks.** GitBook streams parts of a page. `<main>` holds empty `<template id="B:3">` placeholders, and their content sits in `<div hidden id="S:3">` at the end of `<body>`, outside `<main>`. On the "Error handling" page, 7 of the 9 code blocks are streamed. `extract_page` first puts each `S:n` in place of its `B:n`, as the page's own script does in the browser. Without this, most code examples are lost. A test is added under AC3.
- **Content rule.** `<main>`'s first child holds the page `header` (the "On this page" button, the breadcrumb `nav` and the `h1`) and the body. Previous/Next, "Last updated" and the feedback widget are in `<main>`'s second and third children. So the title is the `h1` text, and the body is `<main>`'s first child without its `header`, and without any `nav`, `script`, `style`, `svg`, `button` or `template`. A heading's link icon is an `<a>` holding only an `svg`, so heading text stays clean. On the real page this leaves no "Last updated", "Previous", "Was this helpful", "On this page", "Copy" or "Direct link".
- **Lines.** A newline after each `p`, `li`, `pre`, `tr`, `blockquote`, `figcaption`, `h1` to `h6` and `role="row"`, and ` | ` after each cell (`td`, `th`, `role="cell"`, `role="columnheader"`). Then `get_text()`, whitespace collapsed within each line, empty lines dropped. Inline elements keep their spacing ("Use NodeApiError when dealing with …"). GitBook's code lines (`span.highlight-line`) already end with a newline. Code lines lose their indentation, which is fine for search and for Gemini.
- **Sections.** Each `h2` to `h6` that has an `id` is replaced by a marker line holding the `id` and the heading text. Reading the lines, a marker starts a new section. The `h1` has no `id` and is the title.
- **Tokenizer trap.** `tokenizer.json` at revision `1110a243fdf4706b3f48f1d95db1a4f5529b4d41` (466,247 bytes, sha256 `be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037`) ships with truncation at 128 tokens and padding fixed at 128. Loaded as is, "hi" counts 128 tokens, and so does a 400-token text. `load_token_counter` calls `no_truncation()` and `no_padding()`, and a test pins it (added under AC5). With both off, counts add up across whitespace. A 300-character word is a single `[UNK]` token, but a 400-character URL is 413 tokens, so the character cut in AC5 is needed.

**Layout.** Like `api/`; the modules follow the pipeline names in `CLAUDE.md`.

```text
ingest/
  .python-version, pyproject.toml, requirements.txt, requirements-dev.txt
  ingest/__init__.py
  ingest/pages.py     Section, Page, extract_page, is_unchanged                  PR 1
  ingest/chunks.py    Chunk, load_token_counter, split_page                      PR 1
  ingest/sitemap.py   parse_sitemap                                              PR 2
  ingest/run.py       FetchError, SitemapError, RunResult, run, summary, main    PR 2
  ingest/__main__.py  raise SystemExit(main())                                   PR 2
  models/all-minilm-l6-v2/tokenizer.json, README.md                              PR 1
  tests/fixtures/gitbook_page.html, tests/test_pages.py, tests/test_chunks.py    PR 1
  tests/test_sitemap.py, tests/test_run.py                                       PR 2
```

**New dependencies**, pinned like `api/`'s:

- PR 1: `beautifulsoup4==4.15.0` and `tokenizers==0.23.3`.
- PR 2: `httpx==0.29.0`, `psycopg[binary]==3.3.10` and `pydantic-settings==2.16.4`.
- Dev: `pytest==9.2.0` and `ruff==0.17.6`, the same as `api/`.

The sitemap is parsed with the stdlib `xml.etree.ElementTree`. Python 3.12's expat limits entity expansion, and ElementTree never loads external entities.

**Env variables:** none new. `ingest/.env.example` is unchanged.

**Fixture.** `tests/fixtures/gitbook_page.html` is hand-written, with made-up text, in GitBook's structure:

- Around `<main>`: a site `header`, `nav`, `aside` and `footer`.
- Inside `<main>`, first the page `header`: an "On this page" button, a breadcrumb `nav` and the `h1`.
- Then the body:
  - text before any heading
  - an `h2` with an `id` and a link icon
  - a paragraph with inline `code`, and a list
  - an `h3` without an `id`
  - a `role="table"` table
  - a heading with no body
  - a `<template id="B:1">` placeholder
- Then, still inside `<main>`: the Previous/Next links, "Last updated <time>1 month ago</time>" and "Was this helpful?".
- After `<main>`: a `<div hidden id="S:1">` holding a two-line code block with a "Copy" button, and a `<script>`.

The AC8 variants are made in the test by replacing strings in the fixture, not as extra files.

Tests use the real token counter where the count matters (AC5's limit, AC6's `token_count`, the truncation test). Where only the structure matters (block boundaries, prefixes), they use `lambda s: len(s.split())`, so the expected chunks are easy to read.

### PR 1: extract and chunk (branch `feat/009-ingest-sitemap-chunks`)

0. **Commit the approved spec and plan.**
   - File: `specs/009-ingest-sitemap-chunks/spec.md`, with Status `Plan approved (<date>)`.
   - Commit: `docs(specs): add spec and plan for ingest chunking` / `Refs #9`

1. **Failing tests for PR 1** (AC3 to AC8). Stop for approval.
   - Files: `ingest/.python-version` (`3.12`), `ingest/pyproject.toml` (name `docs-support-ingest`, `requires-python = ">=3.12"`, pytest `pythonpath = ["."]`), `ingest/requirements-dev.txt`, `ingest/tests/fixtures/gitbook_page.html`, `ingest/tests/test_pages.py`, `ingest/tests/test_chunks.py`.
   - Every test is marked `@pytest.mark.xfail(strict=True, reason="ACn: not implemented")` and imports app code inside a fixture (`from ingest import pages`), so collection works before `ingest/ingest/` exists. No test is expected to pass before the code exists.
   - `test_pages.py`:
     - AC3: `test_main_text_drops_navigation_and_page_chrome`, `test_title_comes_from_h1`, `test_streamed_blocks_are_put_back_in_place` (added).
     - AC4: `test_each_anchored_heading_starts_a_section`, `test_text_before_first_heading_has_no_anchor`, `test_heading_without_id_stays_in_current_section`.
     - AC8: `test_unchanged_page_is_skipped`, `test_changed_or_new_page_is_chunked`, `test_hash_ignores_markup_outside_main_text`.
   - `test_chunks.py`:
     - AC5: `test_short_section_is_one_chunk`, `test_long_section_splits_at_block_boundaries`, `test_oversized_block_splits_by_lines_then_words`, `test_no_chunk_exceeds_200_tokens` (the fixture page plus a 1,000-word line and a 400-character URL), `test_chunks_keep_all_body_text_in_order`, `test_token_counter_turns_off_shipped_truncation` (added).
     - AC6: `test_chunk_keeps_page_url_and_anchor`, `test_token_count_includes_prefix`, `test_heading_only_section_makes_no_chunk`.
     - AC7: `test_chunk_starts_with_page_title_and_heading`, `test_chunk_before_first_heading_starts_with_page_title`.
   - Run from `ingest/`: `python -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt && pytest && ruff check . && ruff format --check .`. All 20 tests show as xfailed, and lint is clean.
   - The spec's Status becomes `Tests approved (PR 1, <date>)` in this commit.
   - Commit: `test(ingest): add failing tests for page extraction and chunking` / `Refs #9`

2. **Extract pages** (AC3, AC4, AC8).
   - Files: `ingest/requirements.txt` (`beautifulsoup4==4.15.0`), `ingest/ingest/__init__.py`, `ingest/ingest/pages.py`.
   - `extract_page(url, html)` puts the streamed blocks back, then applies the content rule, the lines and the sections described above. It raises `ValueError("no main text")` when there is no `<main>`, no `h1` or an empty body; PR 2's run lists such a page as failed (AC9).
   - `content_hash` is the sha256 of `json.dumps([title, [[anchor, heading, body], ...]])`. `is_unchanged(page, known_hashes)` is the one-line rule from the Interface.
   - Remove the markers in `test_pages.py`.
   - Commit: `feat(ingest): extract the main text and sections of docs pages` / `Refs #9`

3. **Split into chunks** (AC5, AC6, AC7).
   - Files: `ingest/requirements.txt` (adds `tokenizers==0.23.3`), `ingest/models/all-minilm-l6-v2/tokenizer.json`, `ingest/models/all-minilm-l6-v2/README.md`, `ingest/ingest/chunks.py`.
   - `tokenizer.json` is downloaded from `https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/<revision>/tokenizer.json` and checked against the sha256 above. The README gives that URL, the sha256, the Apache-2.0 license, and why truncation and padding are turned off.
   - `split_page` handles each section that has a body:
     - The prefix is `<title> > <heading>`, or `<title>` before the first heading.
     - The body's budget is 200 minus the prefix's tokens.
     - The body is split recursively: at newlines (blocks and code lines), then at spaces (words), then at characters (the longest piece that fits, found by binary search). Neighbouring pieces are then packed greedily up to the budget.
     - Each chunk's `content` is the prefix, a newline, then its piece, and `token_count = count_tokens(content)`.
   - A `# ponytail:` comment marks the known limit: a prefix of 200 tokens or more is not handled, since titles and headings are a few words.
   - Remove the markers in `test_chunks.py`.
   - Commit: `feat(ingest): split pages into chunks of at most 200 MiniLM tokens` / `Refs #9`

4. **CI job and commands** (AC10).
   - Files: `.github/workflows/ci.yml`, `CLAUDE.md`.
   - `ci.yml`:
     - The `changes` job gets an `ingest` output, true when the diff matches `^(ingest/|\.github/workflows/ci\.yml$)`.
     - A new `ingest` job copies the `api` job, with `working-directory: ingest` and `python-version-file: ingest/.python-version`.
     - It keeps the same `if:`, so a failed `changes` job still runs it.
   - `CLAUDE.md` → Commands:
     - An `ingest/` (Python 3.12) block with install, test and lint.
     - The closing line becomes "Add `web/` and `eval/` commands here when they land."
   - Checks: `grep -rn xfail ingest/tests` prints nothing. `pytest`, `ruff check .` and `ruff format --check .` pass in `ingest/` and in `api/`.
   - Commit: `ci: run ingest lint and tests on pull requests` / `Refs #9`

5. **Open PR 1 and require the check** (AC10). No commit: these are GitHub settings.
   - The developer pushes and opens the PR: `gh pr create --base develop --title "feat(ingest): extract docs pages and split them into chunks" --body "Refs #9"`. Both `ingest` and `api` run, since `ci.yml` changed, and both pass.
   - Once `ingest` has reported, the developer adds it as a required status check to "protect develop" and "protect main" (Settings → Rules). `gh api repos/{owner}/{repo}/rules/branches/develop` (and `/main`) then lists `api` and `ingest` under `required_status_checks`.
   - Before the squash merge: `gh pr view --json title` shows the Conventional Commits title, and `git status -sb` shows nothing ahead of origin.
   - PR 1 gets no verification commit. `/verify-spec 9` runs in PR 2 and records PR 1's evidence (its CI run, the rules API output), so nothing is committed after this merge.

### PR 2: sitemap, fetch and run (branch `feat/009-ingest-run`, from `develop` after PR 1's merge)

6. **Failing tests for PR 2** (AC1, AC2, AC9). Stop for approval.
   - The developer runs `git switch develop && git pull && git switch -c feat/009-ingest-run`.
   - Files: `ingest/tests/test_sitemap.py`, `ingest/tests/test_run.py`, both marked and importing app code inside fixtures as in step 1.
   - The fakes:
     - Sitemaps are inline strings.
     - `fetch` is a dict `{url: text}` that records each call and raises `FetchError` for an unknown URL.
     - The database read is replaced through `main(read_db=...)`.
     - `SUPABASE_DB_URL` is set with `monkeypatch.setenv`.
   - The tests:
     - AC1: `test_off_site_and_duplicate_urls_are_dropped` (in `test_sitemap.py`), `test_sitemap_index_is_followed_to_every_page` (in `test_run.py`; it includes a URL listed in two child sitemaps).
     - AC2: `test_unreadable_sitemap_stops_the_run` (three cases: the sitemap returns an HTTP error, isn't XML, or a child sitemap fails), `test_empty_sitemap_stops_the_run`, `test_missing_settings_row_stops_the_run`, `test_unset_database_url_stops_the_run` (added while writing the tests: AC2's unset case), `test_database_error_hides_the_url` (added: a unit version of the spec's evidence; the fake raises an error whose message holds the whole fake URL, and the output holds no part of it). All AC2 tests run through `main`, so they check the exit code, the one-line message and that no page is fetched.
     - AC9: `test_failed_page_is_reported_and_run_continues`, `test_page_without_main_text_is_reported`, `test_processed_and_failed_add_up_to_pages_listed`. The last one includes an unchanged page, which also shows AC8 at the level of the run.
   - The spec's Status becomes `Tests approved (PR 1 <date>, PR 2 <date>)` in this commit.
   - Commit: `test(ingest): add failing tests for the sitemap and the run` / `Refs #9`

7. **Read the sitemap** (AC1).
   - File: `ingest/ingest/sitemap.py`.
   - `parse_sitemap(xml, base_url)` reads the sitemaps.org namespace. A `<urlset>` gives the page `<loc>`s that equal the base URL or start with `<base_url>/`, without duplicates. A `<sitemapindex>` gives the child `<loc>`s. A trailing `/` on the base URL is stripped, and a `ParseError` is passed on.
   - Remove the marker on `test_off_site_and_duplicate_urls_are_dropped`.
   - Commit: `feat(ingest): read page URLs from a sitemap or sitemap index` / `Refs #9`

8. **The run** (AC1, the sitemap half of AC2, AC9).
   - File: `ingest/ingest/run.py`.
   - `run(base_url, known_hashes, fetch, count_tokens) -> RunResult`:
     - Fetches `<base_url>/sitemap.xml`, then each child sitemap, one level deep. A fetch or parse error on any of them raises `SitemapError` naming that URL.
     - Removes duplicates across children with `dict.fromkeys`, and raises `SitemapError` when no page is left.
     - For each page, a `FetchError` or "no main text" goes to `failed` with its reason, an unchanged page counts as `unchanged`, and any other page is split.
   - `RunResult` holds:
     - `sitemap_url`
     - `urls`: the full page list, which #10 needs for decision 5
     - `unchanged`
     - `chunked`: a list of `(Page, chunks)`
     - `failed`: a list of `(url, reason)`
     - `processed`: computed, `unchanged + len(chunked)`
   - `summary(result)` returns the Interface's text.
   - Remove the markers on `test_sitemap_index_is_followed_to_every_page`, `test_page_without_main_text_is_reported` and `test_processed_and_failed_add_up_to_pages_listed`. The AC2 tests and `test_failed_page_is_reported_and_run_continues` also call `main`, so they wait for step 9.
   - Commit: `feat(ingest): run extraction and chunking over every sitemap page` / `Refs #9`

9. **The command** (the settings and database half of AC2).
   - Files: `ingest/requirements.txt` (adds `httpx`, `psycopg[binary]` and `pydantic-settings`), `ingest/ingest/run.py`, `ingest/ingest/__main__.py`, `CLAUDE.md` (the run command).
   - `Settings` follows `api/app/settings.py`: `supabase_db_url: SecretStr`, `env_file=".env"`, `hide_input_in_errors=True`.
   - `read_database(db_url)` connects with psycopg (`connect_timeout=10`), reads `select docs_base_url from settings` and `select url, content_hash from documents`, and returns `(base_url or None, hashes)`.
   - Fetching uses one `httpx.Client(timeout=30, follow_redirects=True)` for the whole run. Errors become a `FetchError` reading `HTTP <status>`, `timed out`, or the error's class name.
   - `main(read_db=read_database, fetch=None, count_tokens=None) -> int` handles each failure with a message on stderr and exit `1`:
     - URL unset: "SUPABASE_DB_URL is not set".
     - Any exception from `read_db`: "can't read the database (<class name>)", never the error's message, which holds the host and user.
     - No row: "settings has no row".
     - A `SitemapError`: its message.
   - Otherwise `main` prints the summary to stdout and returns `0`.
   - Remove the last markers: the AC2 tests and `test_failed_page_is_reported_and_run_continues`. `grep -rn xfail ingest/tests` prints nothing.
   - Commit: `feat(ingest): add the ingest command with settings from Supabase` / `Refs #9`

10. **Real run** (evidence for AC1, AC2, AC5, AC6, AC7, AC9). No commit: the results go into the Verification section in step 11.
    - Claude runs these, with no database and no secret:
      - `SUPABASE_DB_URL=postgresql://postgres:not-a-secret@127.0.0.1:1/postgres python -m ingest` exits `1`, and its output contains neither `not-a-secret` nor `127.0.0.1` (AC2 `database_error_hides_the_url`).
      - A scratchpad script runs `extract_page` and `split_page` with the real tokenizer on 3 random sitemap pages and 2 integration pages that have an "Operations" section:
        - Every chunk's anchor is the `id` of an `h2` to `h6` in that page's HTML, and that heading's text is the one in the chunk's first line (AC6 `real_anchors_resolve`).
        - The two "Operations" chunks start with different page titles (AC7 `real_run_prefixes`).
      - The `<loc>` count of the child sitemaps, taken with `curl` around the time of the developer's run.
    - The developer runs `cd ingest && time python -m ingest` with the staging `SUPABASE_DB_URL` in `ingest/.env`, and pastes the summary and the time. The run downloads about 900 MB. The paste should show:
      - The page count equal to Claude's `<loc>` count (AC1).
      - `max tokens` of at most 200 (AC5).
      - The failed lines, if any (AC9).

11. **Open PR 2 and verify** (all criteria).
    - The developer pushes and opens the PR: `gh pr create --base develop --title "feat(ingest): read the sitemap and run the ingest command" --body "Closes #9"`. `ingest` runs and passes; `api` is skipped.
    - `/verify-spec 9` fills the Verification section with PR 1's CI run and the rules API output (AC10), the test runs, and step 10's evidence.
    - Commit: `docs(specs): record verification for spec 009` / `Refs #9`
    - Push it **before** merging. `gh pr view --json title` shows the Conventional Commits title, `git status -sb` shows nothing ahead of origin, and the squash dialog keeps the PR title.

## Decisions

The developer answered the draft's open questions on 2026-12-09.

1. **HTML, not GitBook's `.md` pages.** HTML heading `id`s are the exact anchors the browser scrolls to, and source links are the main quality metric. In the `.md` pages some headings have no anchor, so it would have to be guessed. The cost: about 900 MB per full run, and selectors tied to GitBook's markup.
2. **The real MiniLM tokenizer.** `tokenizers` plus a committed `tokenizer.json`. An estimate could let code-heavy chunks pass MiniLM's 256 tokens, which v2 would silently cut. v2 needs the same file next to the ONNX model.
3. **Every chunk starts with `<page title> > <heading>`** (AC7, scope addition approved). Over 1,000 integration pages share section names such as "Operations"; without the page name, their chunks can't be told apart in the vector space.
4. **No re-chunk flag.** A full rebuild is `delete from documents;` and a new run (Runbook).
5. **#10 deletes pages that left the sitemap**, since it writes `documents`. A failed page is still in the sitemap, so it keeps its stored chunks.
6. **Exit `0` when some pages fail**, with every failure listed by URL and error message, and `processed` and `failed` counts in the summary and the returned result. #10 defines the threshold that marks a run `failed` (for example, more than 10% of pages failed), so a run where most pages fail doesn't look like a success.
7. **Two PRs for this issue** (2026-12-09), because ten criteria are more than one PR should carry. PR 1 holds the pure core and the CI job; PR 2 holds the sitemap, the I/O and the run (Delivery).

## Open questions

- None.

## Notes for other tickets

Not part of this ticket. Raise them when drafting these specs.

- **v2 MiniLM embedding:** the same `tokenizer.json` truncates at 128 tokens and pads to 128 as shipped. The v2 embedder must change that (for example, truncation at 256 and no padding). Otherwise chunks of 129 to 200 tokens lose their end, with no error.
- **#10:** `RunResult.chunked` pairs each `Page` (`url`, `title`, `content_hash`) with its chunks for the `documents` upsert. `RunResult.urls` is the full sitemap list, for deleting pages that left it (decision 5). Failed pages are in `RunResult.failed` and keep their stored rows.
- **#11:** a full run downloads about 900 MB. Step 10 measures how long it takes.

## Verification

Checked by hand on 2026-12-09, because the `/verify-spec` skill does not exist yet. Claude ran the tests, the lint, the sitemap count and the checks on real pages. The developer ran the full run against staging, because it needs the database URL, and pasted the output.

- **PR 1:** #33, merged on 2026-12-09 as `44dc005`. CI run [48334140512](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/48334140512) on `85b33e6`: `changes`, `api` and `ingest` passed.
- **PR 2:** #34, at `e93f23f`. CI run [48345426945](https://github.com/chedli-marzo/docs-support-assistant/actions/runs/48345426945): `changes` and `ingest` passed, `api` skipped. The verification commits change only this spec; each push runs the checks again, and the required `ingest` check must pass on the last one before the merge.
- **Tests:** `pytest -v` in `ingest/` gives 33 passed (31 test functions, one with 3 cases), no xfail markers, and `ruff check .` and `ruff format --check .` are clean. No test touches the network or the database.
- **Real run:** `time python -m ingest` from `ingest/`, with the staging `SUPABASE_DB_URL`, printed:

  ```text
  sitemap https://docs.n8n.io/sitemap.xml: 1443 pages
  processed 1442 (unchanged 0, chunked 1442), failed 1, chunks 15663, max tokens 200
  failed https://docs.n8n.io/connect/n8n-api/models: no main text
  python3 -m ingest  86.14s user 1.47s system 12% cpu 11:46.66 total
  ```

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | ✅ | `test_sitemap_index_is_followed_to_every_page` and `test_off_site_and_duplicate_urls_are_dropped` pass. **Real run:** the summary's sitemap URL comes from staging's `settings.docs_base_url`, and it lists 1,443 pages. `curl` of the same sitemap on the same day: 10 child sitemaps, 1,443 `<loc>`, all unique, none on another host. |
| AC2 | ✅ | `test_unreadable_sitemap_stops_the_run` (HTTP error, not XML, a child sitemap's HTTP error), `test_empty_sitemap_stops_the_run`, `test_missing_settings_row_stops_the_run`, `test_unset_database_url_stops_the_run` and `test_database_error_hides_the_url` pass. In each, the exit code is `1`, stderr is one line, and no page is fetched. **Real command:** with `SUPABASE_DB_URL=postgresql://postgres:not-a-secret@127.0.0.1:1/postgres`, it printed `can't read the database (OperationalError)` and exited `1`; the output holds neither `not-a-secret`, `127.0.0.1` nor `postgresql://`. With no URL and no `.env`, it printed `SUPABASE_DB_URL is not set`. |
| AC3 | ✅ | `test_main_text_drops_navigation_and_page_chrome`, `test_title_comes_from_h1` and `test_streamed_blocks_are_put_back_in_place` pass. On the real "Error handling" and "Google Sheets" pages, no "Last updated", "Previous", "Was this helpful", "Copy" or "Direct link" text is left. "On this page" appears only in a Google Sheets paragraph that is real body text. The streamed code blocks are back in place. |
| AC4 | ✅ | `test_each_anchored_heading_starts_a_section`, `test_text_before_first_heading_has_no_anchor` and `test_heading_without_id_stays_in_current_section` pass. |
| AC5 | ✅ | `test_short_section_is_one_chunk`, `test_long_section_splits_at_block_boundaries`, `test_oversized_block_splits_by_lines_then_words`, `test_no_chunk_exceeds_200_tokens`, `test_chunks_keep_all_body_text_in_order` and `test_token_counter_turns_off_shipped_truncation` pass. **Real run:** `max tokens 200` over 15,663 chunks. |
| AC6 | ✅ | `test_chunk_keeps_page_url_and_anchor`, `test_token_count_includes_prefix` and `test_heading_only_section_makes_no_chunk` pass. **Real pages:** on 3 pages drawn at random (seed 9: Bitly credentials, Handle rate limits, Mailjet Trigger) and on Google Sheets and Slack, all 28 chunks with an anchor name an `id` of an `h2` to `h6` in that page's HTML, and that heading's text is the heading in the chunk's first line. For example, `…/handle-rate-limits#use-loop-over-items-and-wait` starts `Handle rate limits > Use Loop Over Items and Wait`. Chunks before the first heading have no anchor and link to the page. |
| AC7 | ✅ | `test_chunk_starts_with_page_title_and_heading` and `test_chunk_before_first_heading_starts_with_page_title` pass. **Real pages:** the "Operations" chunks start with `Google Sheets > Operations` and `Slack > Operations`. |
| AC8 | ✅ | `test_unchanged_page_is_skipped`, `test_changed_or_new_page_is_chunked` and `test_hash_ignores_markup_outside_main_text` pass, and `test_processed_and_failed_add_up_to_pages_listed` shows the run skipping an unchanged page. The real run has `unchanged 0`, as expected: nothing writes `documents` until #10. |
| AC9 | ✅ | `test_failed_page_is_reported_and_run_continues`, `test_page_without_main_text_is_reported` and `test_processed_and_failed_add_up_to_pages_listed` pass. **Real run:** 1,442 processed + 1 failed = 1,443 listed, exit `0`. The failed page, `/connect/n8n-api/models`, is a generated schema index: its 44 entries are collapsed buttons ("auditVersion.generated Show properties"), and the properties are not in the HTML, so there is no text to answer from. |
| AC10 | ✅ | PR 1's `ingest` check passed on `85b33e6`. The developer's rules API output, checked again by Claude: `required_status_checks` lists `api` and `ingest` for both `develop` and `main`. On PR 2, `ingest` ran and `api` was skipped, so the per-folder filter works; step 4 also checked it on sample file lists. `CLAUDE.md` → Commands lists the `ingest/` install, run, test and lint commands. |

**Gaps:**

- **Closed on 2026-12-09: PR #34 opened with the title `Feat/009 ingest run`, an empty description and no closing issue.** Before the merge, the developer set the title to `feat(ingest): read the sitemap and run the ingest command` and the description to the one that starts `Closes #9`. `gh pr view 34` now shows that title, and `closingIssuesReferences` lists #9.
- **Can't be fixed: #33 landed on `develop` as `Feat/009 ingest sitemap chunks (#33)`, with no body, so without `Refs #9`.** `develop` takes only squash merges and blocks force-pushes. A required check on PR titles would stop this from happening again; it needs its own ticket.

**Deviations from the plan:**

- **Tests added beyond the spec's test plan:** `test_streamed_blocks_are_put_back_in_place`, `test_token_counter_turns_off_shipped_truncation` and `test_database_error_hides_the_url` (listed in the plan), `test_unset_database_url_stops_the_run` (step 6, AC2's unset case) and `test_database_url_is_read_from_dotenv` (step 9; it xfailed first).
- **`Settings` uses `extra="ignore"`** (step 9). By default, pydantic-settings refuses unknown keys in `.env`, so the `GEMINI_API_KEY` line in `ingest/.env` would have stopped every real run with "SUPABASE_DB_URL is not set". An empty `SUPABASE_DB_URL=` also counts as not set.
- **Exceptions.** The page loop catches only `FetchError` and `ValueError` ("no main text"), not every exception as first written: ruff's default rules flag a broad `except` (BLE001), and the spec lists only those failures. The real run met no other error. The database read in `main` does catch every exception, with `# noqa: BLE001`, because any error message may hold parts of the URL.
- **The tokenizer comes with its Apache-2.0 `LICENSE`** (step 3). Committing the file redistributes it, and §4(a) of the license requires a copy.
- **An `h1` inside the body also ends a line** (step 2), in case a page has one there. Sections still start only at `h2` to `h6`.
- **Markers.** The AC2 tests check the exit code, so they run through `main`, and their markers came off in step 9, not step 8 (the plan was updated in step 6).
- **Commits.** Step 7 landed as two commits with the same message (`a4837e2` with `sitemap.py`, `50393ac` with the test and the spec); the squash merge folds them. The Status line for each PR's tests was committed one step late (in steps 2 and 7), because it was set after the developer had staged the files.

## Done when

- [x] PR 1: AC3 to AC8 and AC10 have passing tests or evidence, lint passes, the `ingest` check is required, PR into `develop` (#33; merged without `Refs #9`, see Gaps)
- [x] PR 2: AC1, AC2 and AC9 have passing tests, the real-run evidence is recorded, lint passes
- [x] `/verify-spec` shows no gaps (checked by hand on 2026-12-09; the only one left is #33's commit, which can't be fixed)
- [x] PR 2 into `develop` with `Closes #9` (#34)
