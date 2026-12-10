"""Saving each page as soon as all its chunks have vectors, and the run's status."""

import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from ingest.chunks import Chunk
from ingest.embed import Vector, document_text, embed_batches
from ingest.pages import Page


@dataclass(frozen=True)
class SaveStats:
    pages: int  # pages saved
    chunks: int  # chunks embedded
    requests: int  # calls to Gemini, retries included
    retried: int


def save_pages(
    chunked: list[tuple[Page, list[Chunk]]],
    fetched_at: dict[str, datetime],
    embed_batch: Callable[[list[str]], list[Vector]],
    save_page: Callable[[Page, datetime, list[Chunk], list[Vector]], None],
    sleep: Callable[[float], None] = time.sleep,
) -> SaveStats:
    """Embeds every chunk in batches and saves each page once its vectors are in.

    A page is saved whole or not at all. When embedding or a save stops the
    run, the pages saved before stay saved, and the others keep their stored
    rows, so the next run embeds only them.
    """
    texts = [
        document_text(page.title, chunk.content)
        for page, chunks in chunked
        for chunk in chunks
    ]
    pending: list[Vector] = []  # vectors not yet saved, in chunk order
    saved = requests = batches = 0

    def counted(batch: list[str]) -> list[Vector]:
        nonlocal requests
        requests += 1
        return embed_batch(batch)

    def save_ready() -> None:
        nonlocal saved
        while saved < len(chunked) and len(chunked[saved][1]) <= len(pending):
            page, chunks = chunked[saved]
            save_page(page, fetched_at[page.url], chunks, pending[: len(chunks)])
            del pending[: len(chunks)]
            saved += 1

    save_ready()  # a page with no chunk needs no vector
    for vectors in embed_batches(texts, counted, sleep):
        batches += 1
        pending.extend(vectors)
        save_ready()
    return SaveStats(saved, len(texts), requests, requests - batches)


def run_status(listed: int, failed: int) -> tuple[str, str | None]:
    """The run fails when more than 10% of the listed pages failed (decision 7)."""
    if failed * 10 > listed:
        return "failed", f"{failed} of {listed} pages failed (over 10%)"
    return "succeeded", None
