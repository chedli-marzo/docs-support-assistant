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


@pytest.fixture
def stored_hash():
    from ingest.pages import extract_page

    return lambda url: extract_page(url, HTML).content_hash


@pytest.mark.xfail(strict=True, reason="AC1: not implemented")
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


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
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


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
def test_empty_sitemap_stops_the_run(main, web, capsys):
    fetch = web({SITEMAP: urlset("https://other.example.com/page")})
    assert main(fetch) == 1
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1
    assert "no page" in err
    assert fetch.calls == [SITEMAP]


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
def test_missing_settings_row_stops_the_run(main, web, capsys):
    seen = []
    fetch = web({})
    assert main(fetch, read_db=lambda db_url: seen.append(db_url) or (None, {})) == 1
    assert seen == [DB_URL]
    assert "settings has no row" in capsys.readouterr().err
    assert fetch.calls == []


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
def test_unset_database_url_stops_the_run(main, web, capsys, monkeypatch):
    monkeypatch.delenv("SUPABASE_DB_URL")
    seen = []
    fetch = web({})
    assert main(fetch, read_db=lambda db_url: seen.append(db_url)) == 1
    assert "SUPABASE_DB_URL is not set" in capsys.readouterr().err
    assert seen == []
    assert fetch.calls == []


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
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


@pytest.mark.xfail(strict=True, reason="AC9: not implemented")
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


@pytest.mark.xfail(strict=True, reason="AC9: not implemented")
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


@pytest.mark.xfail(strict=True, reason="AC9: not implemented")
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
