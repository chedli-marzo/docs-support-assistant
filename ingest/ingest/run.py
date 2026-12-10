"""One ingest run: sitemap → pages → chunks. `main` is the shell: settings,
database, HTTP and output. `run` gets its I/O passed in."""

import sys
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from xml.etree import ElementTree

import httpx
import psycopg
from pydantic import SecretStr, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict

from ingest.chunks import Chunk, load_token_counter, split_page
from ingest.pages import Page, extract_page, is_unchanged
from ingest.sitemap import parse_sitemap


class Settings(BaseSettings):
    # hide_input_in_errors: an error must never print the database URL.
    # extra="ignore": ingest/.env also holds GEMINI_API_KEY, which #10 reads.
    model_config = SettingsConfigDict(
        env_file=".env", hide_input_in_errors=True, extra="ignore"
    )

    supabase_db_url: SecretStr


class FetchError(Exception):
    """A URL couldn't be fetched. The message is the reason, such as "HTTP 503"."""


class SitemapError(Exception):
    """The sitemap can't be read or lists no page, so the run stops."""


@dataclass(frozen=True)
class RunResult:
    sitemap_url: str
    urls: list[str]  # every page the sitemap lists; #10 deletes stored pages not here
    unchanged: int
    chunked: list[tuple[Page, list[Chunk]]]
    failed: list[tuple[str, str]]  # (url, reason)
    fetched_at: dict[str, datetime] = field(default_factory=dict)  # processed pages

    @property
    def processed(self) -> int:
        return self.unchanged + len(self.chunked)


def run(
    base_url: str,
    known_hashes: dict[str, str],
    fetch: Callable[[str], str],
    count_tokens: Callable[[str], int],
) -> RunResult:
    sitemap_url = f"{base_url.rstrip('/')}/sitemap.xml"
    urls, children = _read_sitemap(sitemap_url, base_url, fetch)
    for child in children:  # one level, as on docs.n8n.io
        urls += _read_sitemap(child, base_url, fetch)[0]
    urls = list(dict.fromkeys(urls))
    if not urls:
        raise SitemapError(f"{sitemap_url} lists no page under {base_url}")

    unchanged = 0
    chunked: list[tuple[Page, list[Chunk]]] = []
    failed: list[tuple[str, str]] = []
    fetched_at: dict[str, datetime] = {}
    for url in urls:
        try:
            page = extract_page(url, fetch(url))
        except (FetchError, ValueError) as error:  # ValueError: "no main text"
            failed.append((url, str(error)))
            continue
        fetched_at[url] = datetime.now(UTC)
        if is_unchanged(page, known_hashes):
            unchanged += 1
        else:
            chunked.append((page, split_page(page, count_tokens)))
    return RunResult(sitemap_url, urls, unchanged, chunked, failed, fetched_at)


def summary(result: RunResult) -> str:
    chunks = [chunk for _, page_chunks in result.chunked for chunk in page_chunks]
    max_tokens = max((chunk.token_count for chunk in chunks), default=0)
    counts = (
        f"processed {result.processed} (unchanged {result.unchanged}, "
        f"chunked {len(result.chunked)}), failed {len(result.failed)}"
    )
    return "\n".join(
        [
            f"sitemap {result.sitemap_url}: {len(result.urls)} pages",
            f"{counts}, chunks {len(chunks)}, max tokens {max_tokens}",
            *(f"failed {url}: {reason}" for url, reason in result.failed),
        ]
    )


def read_database(db_url: str) -> tuple[str | None, dict[str, str]]:
    """The docs base URL (None when settings has no row) and the stored hashes."""
    with psycopg.connect(db_url, connect_timeout=10) as conn:
        row = conn.execute("select docs_base_url from settings").fetchone()
        rows = conn.execute("select url, content_hash from documents").fetchall()
    return (row[0] if row else None), dict(rows)


def http_fetcher(client: httpx.Client) -> Callable[[str], str]:
    def fetch(url: str) -> str:
        try:
            response = client.get(url)
            response.raise_for_status()
        except httpx.HTTPStatusError as error:
            raise FetchError(f"HTTP {error.response.status_code}") from error
        except httpx.TimeoutException as error:
            raise FetchError("timed out") from error
        except httpx.HTTPError as error:
            raise FetchError(type(error).__name__) from error
        return response.text

    return fetch


def main(
    read_db: Callable[[str], tuple[str | None, dict[str, str]]] = read_database,
    fetch: Callable[[str], str] | None = None,
    count_tokens: Callable[[str], int] | None = None,
) -> int:
    """Runs the job and prints its summary. Returns the exit code."""
    try:
        db_url = Settings().supabase_db_url.get_secret_value()
    except ValidationError:
        db_url = ""
    if not db_url:
        return _fail("SUPABASE_DB_URL is not set")
    try:
        base_url, known_hashes = read_db(db_url)
    # Any error: its message may hold the host, the user or more of the URL,
    # so only its class name is printed, and nothing reaches a traceback.
    except Exception as error:  # noqa: BLE001
        return _fail(f"can't read the database ({type(error).__name__})")
    if base_url is None:
        return _fail("settings has no row")

    with httpx.Client(timeout=30, follow_redirects=True) as client:
        try:
            result = run(
                base_url,
                known_hashes,
                fetch or http_fetcher(client),
                count_tokens or load_token_counter(),
            )
        except SitemapError as error:
            return _fail(str(error))
    print(summary(result))
    return 0


def _fail(message: str) -> int:
    print(message, file=sys.stderr)
    return 1


def _read_sitemap(
    url: str, base_url: str, fetch: Callable[[str], str]
) -> tuple[list[str], list[str]]:
    try:
        return parse_sitemap(fetch(url), base_url)
    except FetchError as error:
        raise SitemapError(f"can't read {url}: {error}") from error
    except ElementTree.ParseError as error:
        raise SitemapError(f"can't read {url}: not XML") from error
