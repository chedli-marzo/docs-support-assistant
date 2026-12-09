"""One ingest run: sitemap → pages → chunks, with fetching passed in."""

from collections.abc import Callable
from dataclasses import dataclass
from xml.etree import ElementTree

from ingest.chunks import Chunk, split_page
from ingest.pages import Page, extract_page, is_unchanged
from ingest.sitemap import parse_sitemap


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
    for url in urls:
        try:
            page = extract_page(url, fetch(url))
        except (FetchError, ValueError) as error:  # ValueError: "no main text"
            failed.append((url, str(error)))
            continue
        if is_unchanged(page, known_hashes):
            unchanged += 1
        else:
            chunked.append((page, split_page(page, count_tokens)))
    return RunResult(sitemap_url, urls, unchanged, chunked, failed)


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


def _read_sitemap(
    url: str, base_url: str, fetch: Callable[[str], str]
) -> tuple[list[str], list[str]]:
    try:
        return parse_sitemap(fetch(url), base_url)
    except FetchError as error:
        raise SitemapError(f"can't read {url}: {error}") from error
    except ElementTree.ParseError as error:
        raise SitemapError(f"can't read {url}: not XML") from error
