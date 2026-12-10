from datetime import UTC, datetime, timedelta

import psycopg
import pytest

BASE = "https://docs.example.com"
START = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)


def no_sleep(seconds):
    raise AssertionError(f"slept {seconds} s with no error to retry")


class FakeEmbed:
    """Numbers each vector it returns (first value 0, 1, 2, …) and logs each call.

    Each call takes the next scripted answer, if any: an exception to raise,
    "short" for one vector too few, or None for a normal answer.
    """

    def __init__(self, events, *answers):
        self.events = events
        self.answers = list(answers)
        self.calls = []
        self.count = 0

    def __call__(self, texts):
        self.calls.append(list(texts))
        self.events.append(f"embed {len(texts)}")
        answer = self.answers.pop(0) if self.answers else None
        if isinstance(answer, Exception):
            raise answer
        vectors = []
        for _ in texts:
            vectors.append([float(self.count)] + [0.0] * 767)
            self.count += 1
        return vectors[:-1] if answer == "short" else vectors


class FakeSave:
    """Records each saved page; raises `error` when asked to save `fail_url`."""

    def __init__(self, events, fail_url=None, error=None):
        self.events = events
        self.fail_url = fail_url
        self.error = error
        self.saved = {}

    def __call__(self, page, fetched_at, chunks, vectors):
        self.events.append(f"save {page.title}")
        if page.url == self.fail_url:
            raise self.error
        contents = [chunk.content for chunk in chunks]
        self.saved[page.url] = (fetched_at, contents, [v[0] for v in vectors])


@pytest.fixture
def save():
    from ingest import save

    return save


@pytest.fixture
def embed():
    from ingest import embed

    return embed


@pytest.fixture
def page():
    """A page named `name` with `count` chunks, and when it was fetched."""
    from ingest.chunks import Chunk
    from ingest.pages import Page

    fetched_at = {}

    def make(name, count):
        url = f"{BASE}/{name}"
        fetched_at[url] = START + timedelta(minutes=len(fetched_at))
        chunks = [Chunk(url, None, f"{name} chunk {i}", 3) for i in range(count)]
        return Page(url, name.upper(), (), f"hash of {name}"), chunks

    make.fetched_at = fetched_at
    return make


@pytest.mark.xfail(strict=True, reason="AC4: not implemented")
def test_page_is_saved_once_all_its_chunks_have_vectors(save, embed, page):
    # Batches of 100: A's 60 chunks and B's first 40, then B's last 20 and C's 10.
    chunked = [page("a", 60), page("b", 60), page("c", 10)]
    events = []
    busy = embed.EmbedCallError("HTTP 429", retry=True)
    fake_embed = FakeEmbed(events, busy)
    fake_save = FakeSave(events)
    waits = []

    stats = save.save_pages(
        chunked, page.fetched_at, fake_embed, fake_save, sleep=waits.append
    )

    assert events == [
        "embed 100",  # 429, retried after 2 s
        "embed 100",
        "save A",
        "embed 30",
        "save B",
        "save C",
    ]
    assert waits == [2]
    assert fake_embed.calls[0][0] == "title: A | text: a chunk 0"
    fetched_b = page.fetched_at[f"{BASE}/b"]
    contents_b = [f"b chunk {i}" for i in range(60)]
    vectors_b = [float(n) for n in range(60, 120)]  # in order, across both batches
    assert fake_save.saved[f"{BASE}/b"] == (fetched_b, contents_b, vectors_b)
    assert stats == save.SaveStats(pages=3, chunks=130, requests=3, retried=1)


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_stop_keeps_pages_saved_before(save, embed, page):
    chunked = [page("a", 60), page("b", 60), page("c", 10)]
    events = []
    refused = embed.EmbedCallError("HTTP 400", retry=False)
    fake_save = FakeSave(events)

    with pytest.raises(embed.EmbeddingError, match="HTTP 400"):
        save.save_pages(
            chunked,
            page.fetched_at,
            FakeEmbed(events, None, refused),
            fake_save,
            sleep=no_sleep,
        )

    assert events == ["embed 100", "save A", "embed 30"]
    assert list(fake_save.saved) == [f"{BASE}/a"]


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_pages_not_saved_are_left_as_stored(save, page):
    chunked = [page("a", 60), page("b", 60), page("c", 10)]
    events = []
    error = psycopg.OperationalError("the connection dropped")
    fake_save = FakeSave(events, fail_url=f"{BASE}/b", error=error)

    with pytest.raises(psycopg.OperationalError):
        save.save_pages(
            chunked, page.fetched_at, FakeEmbed(events), fake_save, sleep=no_sleep
        )

    assert events == ["embed 100", "save A", "embed 30", "save B"]
    assert list(fake_save.saved) == [f"{BASE}/a"]  # C is never written


@pytest.mark.xfail(strict=True, reason="AC3: not implemented")
def test_embedding_error_saves_no_page_of_that_batch(save, embed, page):
    # B's first 40 vectors arrive with batch 1, but batch 2 comes back short.
    chunked = [page("a", 60), page("b", 60), page("c", 10)]
    events = []
    fake_save = FakeSave(events)

    with pytest.raises(embed.EmbeddingError, match="30 texts gave 29 vectors"):
        save.save_pages(
            chunked,
            page.fetched_at,
            FakeEmbed(events, None, "short"),
            fake_save,
            sleep=no_sleep,
        )

    assert list(fake_save.saved) == [f"{BASE}/a"]


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_too_many_failed_pages_fail_the_run(save):
    assert save.run_status(listed=11, failed=2) == (
        "failed",
        "2 of 11 pages failed (over 10%)",
    )


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_failures_at_the_threshold_still_succeed(save):
    assert save.run_status(listed=10, failed=1) == ("succeeded", None)
    assert save.run_status(listed=10, failed=0) == ("succeeded", None)
