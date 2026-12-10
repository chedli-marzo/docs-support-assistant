import itertools
import json

import httpx
import pytest

# Fake. It is put in the fake API's error messages too: no error may repeat it.
FAKE_KEY = "fake-gemini-key-123"
VECTOR = [0.0] * 768


def no_sleep(seconds):
    raise AssertionError(f"slept {seconds} s with no error to retry")


def numbered_vector(text):
    """A 768-value vector whose first value is the number in "text <n>"."""
    return [float(text.split()[-1])] + [0.0] * 767


def scripted(*answers):
    """An embed_batch that raises the scripted errors in order, then succeeds."""
    calls = []

    def embed_batch(texts):
        calls.append(list(texts))
        if len(calls) <= len(answers):
            raise answers[len(calls) - 1]
        return [VECTOR for _ in texts]

    embed_batch.calls = calls
    return embed_batch


class FakeGemini:
    """The Gemini API behind an httpx.MockTransport.

    Answers each request with one vector per text, or with the next scripted
    answer: an HTTP status code or an httpx exception class.
    """

    def __init__(self, *answers):
        self.answers = list(answers)
        self.paths = []
        self.bodies = []

    def __call__(self, request):
        self.paths.append(request.url.path)
        body = json.loads(request.content)
        self.bodies.append(body)
        answer = self.answers.pop(0) if self.answers else 200
        if isinstance(answer, type):
            raise answer("fake network error", request=request)
        if answer != 200:
            error = {"code": answer, "message": f"refused for {FAKE_KEY}"}
            return httpx.Response(answer, json={"error": error})
        texts = [r["content"]["parts"][0]["text"] for r in body["requests"]]
        values = [{"values": numbered_vector(text)} for text in texts]
        return httpx.Response(200, json={"embeddings": values})


@pytest.fixture
def embed():
    from ingest import embed

    return embed


@pytest.fixture
def embedder():
    """gemini_embedder on a real SDK client whose HTTP goes to a FakeGemini."""
    from google import genai
    from google.genai import types
    from ingest.gemini import gemini_embedder

    def make(fake):
        http = httpx.Client(transport=httpx.MockTransport(fake))
        options = types.HttpOptions(httpx_client=http)
        return gemini_embedder(genai.Client(api_key=FAKE_KEY, http_options=options))

    return make


@pytest.mark.xfail(strict=True, reason="AC1: not implemented")
def test_chunks_are_embedded_in_batches_at_768_dimensions(embed, embedder):
    fake = FakeGemini()
    texts = [f"text {i}" for i in range(250)]

    batches = list(embed.embed_batches(texts, embedder(fake), sleep=no_sleep))

    assert [len(batch) for batch in batches] == [100, 100, 50]
    assert [len(body["requests"]) for body in fake.bodies] == [100, 100, 50]
    for path in fake.paths:
        assert path.endswith("/models/gemini-embedding-2:batchEmbedContents")
    for body in fake.bodies:
        for request in body["requests"]:
            assert request["model"] == "models/gemini-embedding-2"
            assert request["outputDimensionality"] == 768
            assert "taskType" not in request  # gemini-embedding-2 refuses it


@pytest.mark.xfail(strict=True, reason="AC1: not implemented")
def test_each_chunk_gets_its_own_vector(embed, embedder):
    fake = FakeGemini()
    texts = [f"text {i}" for i in range(5)]

    [vectors] = embed.embed_batches(texts, embedder(fake), sleep=no_sleep)

    # One Content per text. A list of plain strings would be sent as the parts
    # of a single Content, and Gemini would return one vector for all of them.
    parts = [r["content"]["parts"] for r in fake.bodies[0]["requests"]]
    assert parts == [[{"text": text}] for text in texts]
    assert [vector[0] for vector in vectors] == [0.0, 1.0, 2.0, 3.0, 4.0]


@pytest.mark.xfail(strict=True, reason="AC1: not implemented")
def test_document_text_has_the_documented_format(embed):
    content = "Google Sheets > Operations\nAppend a row to a sheet."

    assert embed.document_text("Google Sheets", content) == (
        "title: Google Sheets | text: Google Sheets > Operations\n"
        "Append a row to a sheet."
    )


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
def test_rate_limited_batch_is_retried_with_growing_waits(embed):
    busy = embed.EmbedCallError("HTTP 429", retry=True)
    embed_batch = scripted(busy, busy)
    waits = []

    batches = list(embed.embed_batches(["a", "b"], embed_batch, sleep=waits.append))

    assert batches == [[VECTOR, VECTOR]]
    assert len(embed_batch.calls) == 3
    assert waits == [2, 4]


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
def test_run_fails_after_the_last_attempt(embed):
    busy = embed.EmbedCallError("HTTP 429", retry=True)
    embed_batch = scripted(*[busy] * 10)
    waits = []

    with pytest.raises(embed.EmbeddingError, match=r"^HTTP 429 after 6 attempts$"):
        list(embed.embed_batches(["a"], embed_batch, sleep=waits.append))

    assert len(embed_batch.calls) == 6
    assert waits == list(embed.WAITS)
    assert all(earlier < later for earlier, later in itertools.pairwise(waits))
    assert sum(waits) > 60  # outlasts one per-minute window


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
def test_bad_request_is_not_retried(embed):
    refused = embed.EmbedCallError("HTTP 400", retry=False)
    embed_batch = scripted(refused)

    with pytest.raises(embed.EmbeddingError, match="HTTP 400"):
        list(embed.embed_batches(["a"], embed_batch, sleep=no_sleep))

    assert len(embed_batch.calls) == 1


@pytest.mark.xfail(strict=True, reason="AC2: not implemented")
@pytest.mark.parametrize(
    ("answer", "message", "retry"),
    [
        (429, "HTTP 429", True),
        (500, "HTTP 500", True),
        (503, "HTTP 503", True),
        (httpx.ReadTimeout, "timed out", True),
        (400, "HTTP 400", False),
        (401, "HTTP 401", False),
        (403, "HTTP 403", False),
    ],
    ids=["429", "500", "503", "timeout", "400", "401", "403"],
)
def test_gemini_errors_are_sorted_into_retried_or_not(
    embed, embedder, answer, message, retry
):
    embed_batch = embedder(FakeGemini(answer))

    with pytest.raises(embed.EmbedCallError) as caught:
        embed_batch(["text 0"])

    assert str(caught.value) == message
    assert caught.value.retry is retry
    assert FAKE_KEY not in str(caught.value)


@pytest.mark.xfail(strict=True, reason="AC3: not implemented")
def test_wrong_vector_count_stops_the_run(embed):
    def embed_batch(texts):  # the second batch, of 50, gets 1 vector back
        return [VECTOR] * (len(texts) if len(texts) == 100 else 1)

    texts = [f"text {i}" for i in range(150)]
    batches = embed.embed_batches(texts, embed_batch, sleep=no_sleep)

    assert len(next(batches)) == 100
    with pytest.raises(embed.EmbeddingError, match=r"^50 texts gave 1 vectors$"):
        next(batches)  # nothing is yielded for the bad batch


@pytest.mark.xfail(strict=True, reason="AC3: not implemented")
def test_wrong_vector_size_stops_the_run(embed):
    def embed_batch(texts):
        return [[0.0] * 3072 for _ in texts]

    with pytest.raises(embed.EmbeddingError, match=r"^vector of 3072 values, not 768$"):
        list(embed.embed_batches(["a", "b"], embed_batch, sleep=no_sleep))
