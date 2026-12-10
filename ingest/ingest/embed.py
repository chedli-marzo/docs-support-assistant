"""Chunk embeddings in batches, with retries. The Gemini call is passed in."""

import itertools
import time
from collections.abc import Callable, Iterable, Iterator

# A constant, not an env variable: embedding_v1, threshold_v1 and the ask
# route's query all depend on this one model (spec 010, decision 5).
MODEL = "gemini-embedding-2"
DIMENSIONS = 768
# Accepted in one call (spec 010, plan step 1). Each text counts as a request.
BATCH_SIZE = 100
# The waits before attempts 2 to 6: 62 s in all, so a per-minute limit resets.
WAITS = (2, 4, 8, 16, 32)

type Vector = list[float]


class EmbedCallError(Exception):
    """One call failed. `retry` says whether trying again may help."""

    def __init__(self, message: str, *, retry: bool):
        super().__init__(message)
        self.retry = retry


class EmbeddingError(Exception):
    """Embedding can't go on, so the run stops."""


def document_text(title: str, content: str) -> str:
    """A chunk in gemini-embedding-2's document format; it takes no task type."""
    return f"title: {title} | text: {content}"


def embed_batches(
    texts: Iterable[str],
    embed_batch: Callable[[list[str]], list[Vector]],
    sleep: Callable[[float], None] = time.sleep,
) -> Iterator[list[Vector]]:
    """Yields the vectors of each batch of texts, in order."""
    for batch in itertools.batched(texts, BATCH_SIZE):
        vectors = _with_retries(list(batch), embed_batch, sleep)
        if len(vectors) != len(batch):
            raise EmbeddingError(f"{len(batch)} texts gave {len(vectors)} vectors")
        for vector in vectors:
            if len(vector) != DIMENSIONS:
                raise EmbeddingError(
                    f"vector of {len(vector)} values, not {DIMENSIONS}"
                )
        yield vectors


def _with_retries(
    batch: list[str],
    embed_batch: Callable[[list[str]], list[Vector]],
    sleep: Callable[[float], None],
) -> list[Vector]:
    for attempt, wait in enumerate((*WAITS, None), start=1):
        try:
            return embed_batch(batch)
        except EmbedCallError as error:
            if not error.retry:
                raise EmbeddingError(str(error)) from error
            if wait is None:
                raise EmbeddingError(f"{error} after {attempt} attempts") from error
        sleep(wait)
    raise AssertionError("unreachable: the last attempt returns or raises")
