from pathlib import Path

import pytest

BASE = "https://docs.example.com"
SITEMAP = f"{BASE}/sitemap.xml"
NS = "http://www.sitemaps.org/schemas/sitemap/0.9"
HTML = (Path(__file__).parent / "fixtures" / "gitbook_page.html").read_text()
NOT_A_DOCS_PAGE = "<html><body><p>Not a docs page.</p></body></html>"
# Every part of this URL is fake. None of it may appear in the job's output.
DB_URL = (
    "postgresql://postgres.fakeprojectref:fake-password-123"
    "@fake-host.pooler.example.com:5432/postgres"
)
DB_URL_PARTS = ["fakeprojectref", "fake-password-123", "fake-host", "postgresql://"]
# Fake too, and never allowed in the output or in index_runs.error.
FAKE_KEY = "fake-gemini-key-123"


def urlset(*urls):
    locs = "".join(f"<url><loc>{url}</loc></url>" for url in urls)
    return f'<urlset xmlns="{NS}">{locs}</urlset>'


def sitemapindex(*urls):
    locs = "".join(f"<sitemap><loc>{url}</loc></sitemap>" for url in urls)
    return f'<sitemapindex xmlns="{NS}">{locs}</sitemapindex>'


def words(text):
    return len(text.split())


class FakeWeb:
    """Serves a dict of URLs. An exception value is raised; an unknown URL is a 404."""

    def __init__(self, fetch_error, pages):
        self.fetch_error = fetch_error
        self.pages = pages
        self.calls = []

    def __call__(self, url):
        self.calls.append(url)
        page = self.pages.get(url, self.fetch_error("HTTP 404"))
        if isinstance(page, Exception):
            raise page
        return page


@pytest.fixture
def job():
    import ingest.run

    return ingest.run


@pytest.fixture
def web(job):
    return lambda pages: FakeWeb(job.FetchError, pages)


@pytest.fixture
def main(job, monkeypatch, tmp_path):
    """Runs the command with fakes, away from any real ingest/.env."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("SUPABASE_DB_URL", DB_URL)

    def call(fetch, read_db=lambda db_url: (BASE, {})):
        return job.main(read_db=read_db, fetch=fetch, count_tokens=words)

    return call


class FakeStore:
    """The database edge. Logs each call in `events`; raises `error` on `fail_on`."""

    def __init__(self, stored=(), counts=(0, 0), fail_on=None, error=None):
        self.stored = list(stored)
        self.counts = counts
        self.fail_on = fail_on
        self.error = error
        self.events = []
        self.deleted = []

    def _log(self, *event):
        self.events.append(event)
        if event[0] == self.fail_on:
            raise self.error

    def open_run(self, base_url):
        self._log("open_run", base_url)
        return 7

    def delete_missing(self, urls):
        self._log("delete_missing", list(urls))
        self.deleted = [url for url in self.stored if url not in urls]
        return len(self.deleted)

    def touch(self, fetched):
        self._log("touch", sorted(fetched))

    def save_page(self, page, fetched_at, chunks, vectors):
        self._log("save_page", page.url)

    def close_run(self, run_id, status, error):
        self._log("close_run", run_id, status, error)
        return self.counts

    def close(self):
        self._log("close")


class FakeEmbed:
    """Returns a 768-value vector per text, or raises `error`."""

    def __init__(self, error=None):
        self.error = error
        self.texts = []

    def __call__(self, texts):
        if self.error:
            raise self.error
        self.texts += texts
        return [[0.0] * 768 for _ in texts]


def no_sleep(seconds):
    raise AssertionError(f"slept {seconds} s with no error to retry")


def names(store):
    return [event[0] for event in store.events]


@pytest.fixture
def ingest_main(job, monkeypatch, tmp_path):
    """Runs the command with a FakeStore and a FakeEmbed; fetches go in its events."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("SUPABASE_DB_URL", DB_URL)
    monkeypatch.setenv("GEMINI_API_KEY", FAKE_KEY)

    def call(fetch, store, known=None, embed_batch=None):
        def logged_fetch(url):
            store.events.append(("fetch", url))
            return fetch(url)

        return job.main(
            read_db=lambda db_url: (BASE, known or {}),
            fetch=logged_fetch,
            count_tokens=words,
            embed_batch=embed_batch or FakeEmbed(),
            store=store,
            sleep=no_sleep,
        )

    return call


@pytest.fixture
def stored_hash():
    from ingest.pages import extract_page

    return lambda url: extract_page(url, HTML).content_hash


def test_sitemap_index_is_followed_to_every_page(job, web):
    fetch = web(
        {
            SITEMAP: sitemapindex(
                f"{BASE}/sitemap-pages.xml", f"{BASE}/build/sitemap-pages.xml"
            ),
            f"{BASE}/sitemap-pages.xml": urlset(BASE, f"{BASE}/a"),
            f"{BASE}/build/sitemap-pages.xml": urlset(f"{BASE}/build/b", f"{BASE}/a"),
            BASE: HTML,
            f"{BASE}/a": HTML,
            f"{BASE}/build/b": HTML,
        }
    )
    result = job.run(BASE, {}, fetch, words)
    pages = [BASE, f"{BASE}/a", f"{BASE}/build/b"]
    assert result.sitemap_url == SITEMAP
    assert result.urls == pages
    assert [page.url for page, _ in result.chunked] == pages
    assert fetch.calls == [
        SITEMAP,
        f"{BASE}/sitemap-pages.xml",
        f"{BASE}/build/sitemap-pages.xml",
        *pages,
    ]


@pytest.mark.parametrize(
    ("failing_url", "pages", "reason"),
    [
        (SITEMAP, {}, "HTTP 404"),
        (SITEMAP, {SITEMAP: "<html><body>Not found"}, ""),
        (
            f"{BASE}/child.xml",
            {SITEMAP: sitemapindex(f"{BASE}/child.xml")},
            "HTTP 404",
        ),
    ],
    ids=["sitemap-http-error", "sitemap-not-xml", "child-sitemap-http-error"],
)
def test_unreadable_sitemap_stops_the_run(
    main, web, capsys, failing_url, pages, reason
):
    fetch = web(pages | {f"{BASE}/a": HTML})
    assert main(fetch) == 1
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1
    assert failing_url in err
    assert reason in err
    assert f"{BASE}/a" not in fetch.calls


def test_empty_sitemap_stops_the_run(main, web, capsys):
    fetch = web({SITEMAP: urlset("https://other.example.com/page")})
    assert main(fetch) == 1
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1
    assert "no page" in err
    assert fetch.calls == [SITEMAP]


def test_missing_settings_row_stops_the_run(main, web, capsys):
    seen = []
    fetch = web({})
    assert main(fetch, read_db=lambda db_url: seen.append(db_url) or (None, {})) == 1
    assert seen == [DB_URL]
    assert "settings has no row" in capsys.readouterr().err
    assert fetch.calls == []


def test_unset_database_url_stops_the_run(main, web, capsys, monkeypatch):
    monkeypatch.delenv("SUPABASE_DB_URL")
    seen = []
    fetch = web({})
    assert main(fetch, read_db=lambda db_url: seen.append(db_url)) == 1
    assert "SUPABASE_DB_URL is not set" in capsys.readouterr().err
    assert seen == []
    assert fetch.calls == []


def test_database_url_is_read_from_dotenv(main, web, monkeypatch, tmp_path):
    # Laid out like ingest/.env.example, which also holds GEMINI_API_KEY for #10.
    monkeypatch.delenv("SUPABASE_DB_URL")
    (tmp_path / ".env").write_text(f"GEMINI_API_KEY=\nSUPABASE_DB_URL={DB_URL}\n")
    seen = []
    fetch = web({})
    assert main(fetch, read_db=lambda db_url: seen.append(db_url) or (None, {})) == 1
    assert seen == [DB_URL]


def test_database_error_hides_the_url(main, web, capsys):
    class OperationalError(Exception):
        pass

    def read_db(db_url):
        # Driver errors quote the host and user, and could quote more.
        raise OperationalError(f"connection to {db_url} failed")

    fetch = web({})
    assert main(fetch, read_db=read_db) == 1
    captured = capsys.readouterr()
    assert "can't read the database (OperationalError)" in captured.err
    for part in DB_URL_PARTS:
        assert part not in captured.out + captured.err
    assert fetch.calls == []


def test_failed_page_is_reported_and_run_continues(job, main, web, capsys):
    fetch = web(
        {
            SITEMAP: urlset(f"{BASE}/a", f"{BASE}/b", f"{BASE}/c"),
            f"{BASE}/a": HTML,
            f"{BASE}/b": job.FetchError("HTTP 503"),
            f"{BASE}/c": HTML,
        }
    )
    result = job.run(BASE, {}, fetch, words)
    assert result.failed == [(f"{BASE}/b", "HTTP 503")]
    assert [page.url for page, _ in result.chunked] == [f"{BASE}/a", f"{BASE}/c"]

    fetch.calls.clear()
    assert main(fetch) == 0
    assert f"failed {BASE}/b: HTTP 503" in capsys.readouterr().out.splitlines()


def test_page_without_main_text_is_reported(job, web):
    fetch = web(
        {
            SITEMAP: urlset(f"{BASE}/a", f"{BASE}/b"),
            f"{BASE}/a": NOT_A_DOCS_PAGE,
            f"{BASE}/b": HTML,
        }
    )
    result = job.run(BASE, {}, fetch, words)
    assert result.failed == [(f"{BASE}/a", "no main text")]
    assert [page.url for page, _ in result.chunked] == [f"{BASE}/b"]


def test_processed_and_failed_add_up_to_pages_listed(job, web, stored_hash):
    fetch = web(
        {
            SITEMAP: urlset(f"{BASE}/a", f"{BASE}/b", f"{BASE}/c"),
            f"{BASE}/a": HTML,
            f"{BASE}/b": job.FetchError("timed out"),
            f"{BASE}/c": HTML,
        }
    )
    known = {f"{BASE}/a": stored_hash(f"{BASE}/a")}
    result = job.run(BASE, known, fetch, words)

    assert result.unchanged == 1
    assert [page.url for page, _ in result.chunked] == [f"{BASE}/c"]
    assert result.processed == 2
    assert result.processed + len(result.failed) == len(result.urls) == 3

    chunks = [chunk for _, page_chunks in result.chunked for chunk in page_chunks]
    max_tokens = max(chunk.token_count for chunk in chunks)
    counts = f"processed 2 (unchanged 1, chunked 1), failed 1, chunks {len(chunks)}"
    assert job.summary(result).splitlines() == [
        f"sitemap {SITEMAP}: 3 pages",
        f"{counts}, max tokens {max_tokens}",
        f"failed {BASE}/b: timed out",
    ]


@pytest.mark.xfail(strict=True, reason="AC1: not implemented")
def test_unchanged_pages_are_not_embedded(ingest_main, web, stored_hash):
    from ingest.chunks import split_page
    from ingest.pages import extract_page

    a, b = f"{BASE}/a", f"{BASE}/b"
    fetch = web({SITEMAP: urlset(a, b), a: HTML, b: HTML})
    embed_batch = FakeEmbed()

    assert ingest_main(fetch, FakeStore(), {a: stored_hash(a)}, embed_batch) == 0

    chunks_of_b = split_page(extract_page(b, HTML), words)
    assert len(embed_batch.texts) == len(chunks_of_b)


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_failed_page_keeps_its_rows(job, ingest_main, web):
    urls = [f"{BASE}/p{i}" for i in range(10)]
    failing = urls[3]
    fetch = web(
        {SITEMAP: urlset(*urls)}
        | {url: HTML for url in urls}
        | {failing: job.FetchError("HTTP 503")}
    )
    store = FakeStore(stored=[failing])

    assert ingest_main(fetch, store) == 0  # 1 of 10 failed: at the threshold

    assert ("save_page", failing) not in store.events
    assert all(failing not in event[1] for event in store.events if event[0] == "touch")
    assert store.deleted == []


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_unchanged_page_only_gets_fetched_at(ingest_main, web, stored_hash):
    a, b = f"{BASE}/a", f"{BASE}/b"
    fetch = web({SITEMAP: urlset(a, b), a: HTML, b: HTML})
    store = FakeStore(stored=[a])

    assert ingest_main(fetch, store, {a: stored_hash(a)}) == 0

    assert ("touch", [a]) in store.events
    assert [event for event in store.events if event[0] == "save_page"] == [
        ("save_page", b)
    ]


@pytest.mark.xfail(strict=True, reason="AC6: not implemented")
def test_pages_that_left_the_sitemap_are_deleted(ingest_main, web, capsys):
    a, old = f"{BASE}/a", f"{BASE}/old"
    fetch = web({SITEMAP: urlset(a), a: HTML})
    store = FakeStore(stored=[a, old])

    assert ingest_main(fetch, store) == 0

    assert ("delete_missing", [a]) in store.events
    assert store.events.index(("fetch", SITEMAP)) < names(store).index("delete_missing")
    assert store.deleted == [old]
    out = capsys.readouterr().out.splitlines()
    assert any(line.startswith("deleted 1 pages, ") for line in out)


@pytest.mark.xfail(strict=True, reason="AC6: not implemented")
def test_sitemap_error_deletes_nothing(job, ingest_main, web):
    fetch = web({SITEMAP: job.FetchError("HTTP 503")})
    store = FakeStore(stored=[f"{BASE}/a"])

    assert ingest_main(fetch, store) == 1

    assert "delete_missing" not in names(store)


@pytest.mark.xfail(strict=True, reason="AC7: not implemented")
def test_run_row_is_opened_before_the_sitemap_and_closed_with_counts(
    ingest_main, web, capsys
):
    fetch = web({SITEMAP: urlset(f"{BASE}/a"), f"{BASE}/a": HTML})
    store = FakeStore(counts=(5, 40))

    assert ingest_main(fetch, store) == 0

    assert store.events[0] == ("open_run", BASE)
    assert store.events[1] == ("fetch", SITEMAP)
    assert store.events[-2:] == [("close_run", 7, "succeeded", None), ("close",)]
    out = capsys.readouterr().out.splitlines()
    assert "index run 7: succeeded, 5 pages, 40 chunks" in out


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_sitemap_error_fails_the_run(job, ingest_main, web, capsys):
    fetch = web({SITEMAP: job.FetchError("HTTP 503")})
    store = FakeStore()

    assert ingest_main(fetch, store) == 1

    error = f"sitemap: can't read {SITEMAP}: HTTP 503"
    assert store.events[-2:] == [("close_run", 7, "failed", error), ("close",)]
    err = capsys.readouterr().err
    assert err.strip().splitlines() == [error]


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_embedding_error_fails_the_run(ingest_main, web):
    from ingest.embed import EmbedCallError

    fetch = web({SITEMAP: urlset(f"{BASE}/a"), f"{BASE}/a": HTML})
    refused = FakeEmbed(error=EmbedCallError("HTTP 400", retry=False))
    store = FakeStore()

    assert ingest_main(fetch, store, embed_batch=refused) == 1

    assert "save_page" not in names(store)
    failed = ("close_run", 7, "failed", "embedding: HTTP 400")
    assert store.events[-2:] == [failed, ("close",)]


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_database_write_error_fails_the_run(ingest_main, web):
    import psycopg

    fetch = web({SITEMAP: urlset(f"{BASE}/a"), f"{BASE}/a": HTML})
    error = psycopg.OperationalError("the connection dropped")
    store = FakeStore(fail_on="save_page", error=error)

    assert ingest_main(fetch, store) == 1

    failed = ("close_run", 7, "failed", "database: OperationalError")
    assert store.events[-2:] == [failed, ("close",)]


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_unset_gemini_key_stops_before_writing(ingest_main, web, capsys, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY")
    fetch = web({SITEMAP: urlset(f"{BASE}/a"), f"{BASE}/a": HTML})
    store = FakeStore()

    assert ingest_main(fetch, store) == 1

    assert "GEMINI_API_KEY is not set" in capsys.readouterr().err
    assert store.events == []


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_errors_never_show_secrets(ingest_main, web, capsys):
    import psycopg

    fetch = web({SITEMAP: urlset(f"{BASE}/a"), f"{BASE}/a": HTML})
    # Driver errors can quote the URL; this one quotes the key too.
    error = psycopg.OperationalError(f"connection to {DB_URL} with {FAKE_KEY} failed")
    store = FakeStore(fail_on="save_page", error=error)

    assert ingest_main(fetch, store) == 1

    captured = capsys.readouterr()
    [close_run] = [event for event in store.events if event[0] == "close_run"]
    for secret in [*DB_URL_PARTS, FAKE_KEY]:
        assert secret not in captured.out + captured.err
        assert secret not in close_run[3]


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_interrupt_closes_the_run_as_failed(ingest_main, web):
    fetch = web({SITEMAP: urlset(f"{BASE}/a"), f"{BASE}/a": HTML})
    # What SIGINT raises; GitHub sends it first when it cancels a job.
    store = FakeStore(fail_on="save_page", error=KeyboardInterrupt())

    assert ingest_main(fetch, store) == 1

    failed = ("close_run", 7, "failed", "interrupted")
    assert store.events[-2:] == [failed, ("close",)]
