import pytest
from fastapi.testclient import TestClient

from app.llm import get_llm
from app.main import app

QUESTION = "How do I retry a failed node?"
LOCAL_ORIGIN = "http://localhost:3000"
ENDPOINTS = ["/v1/ask", "/v1/ask/stream"]


class FakeLLM:
    def __init__(self):
        self.answer_text = ""
        self.chunks = []
        self.error = None
        self.questions = []

    async def answer(self, question):
        self.questions.append(question)
        if self.error:
            raise self.error
        return self.answer_text

    async def stream(self, question):
        self.questions.append(question)
        if self.error:
            raise self.error
        for chunk in self.chunks:
            yield chunk


@pytest.fixture
def fake():
    fake = FakeLLM()
    app.dependency_overrides[get_llm] = lambda: fake
    yield fake
    app.dependency_overrides.clear()


@pytest.fixture
def client(fake):
    return TestClient(app)


def preflight(client, origin):
    return client.options(
        "/v1/ask",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )


# AC1
def test_ask_returns_model_answer(client, fake):
    fake.answer_text = "Use the Retry On Fail setting."

    response = client.post("/v1/ask", json={"question": QUESTION})

    assert response.status_code == 200
    assert response.json() == {"answer": "Use the Retry On Fail setting."}
    assert fake.questions == [QUESTION]


@pytest.mark.xfail(strict=True, reason="scratch: marker for spec 005 AC8")
def test_scratch_xfail_marker():
    assert False


# AC2
def test_ask_stream_returns_answer_as_text_stream(client, fake):
    fake.chunks = ["Use the ", "Retry On Fail ", "setting."]

    with client.stream(
        "POST", "/v1/ask/stream", json={"question": QUESTION}
    ) as response:
        assert response.status_code == 200
        assert response.headers["content-type"] == "text/plain; charset=utf-8"
        assert "".join(response.iter_text()) == "Use the Retry On Fail setting."


# AC6
def test_cors_allows_localhost_3000(client, fake):
    fake.answer_text = "ok"

    allowed = preflight(client, LOCAL_ORIGIN)
    response = client.post(
        "/v1/ask", json={"question": QUESTION}, headers={"Origin": LOCAL_ORIGIN}
    )

    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == LOCAL_ORIGIN
    assert response.headers["access-control-allow-origin"] == LOCAL_ORIGIN


# AC7: only meaningful next to AC6, an app with no CORS at all also passes it.
def test_cors_rejects_other_origins(client):
    response = preflight(client, "http://example.com")

    assert "access-control-allow-origin" not in response.headers


INVALID_BODIES = {
    "missing": {},
    "non-string": {"question": 42},
    "empty": {"question": ""},
    "whitespace": {"question": " \n\t "},
    "1001 characters": {"question": "a" * 1001},
}


# AC8
@pytest.mark.parametrize("path", ENDPOINTS)
@pytest.mark.parametrize("body", INVALID_BODIES.values(), ids=list(INVALID_BODIES))
def test_ask_rejects_invalid_question(client, fake, path, body):
    response = client.post(path, json=body)

    assert response.status_code == 422
    assert fake.questions == []


# AC8
@pytest.mark.parametrize("path", ENDPOINTS)
def test_ask_accepts_question_of_1000_characters(client, fake, path):
    question = "a" * 1000
    fake.answer_text = "ok"
    fake.chunks = ["ok"]

    response = client.post(path, json={"question": question})

    assert response.status_code == 200
    assert fake.questions == [question]


# AC9: the error text holds a fake key; the exact body proves it is not echoed.
def test_ask_returns_502_when_model_fails(client, fake):
    fake.error = RuntimeError("quota exceeded for key fake-key-123")

    response = client.post("/v1/ask", json={"question": QUESTION})

    assert response.status_code == 502
    assert response.json() == {"detail": "Model request failed"}


# AC9
def test_ask_stream_returns_502_when_model_fails_before_first_chunk(client, fake):
    fake.error = RuntimeError("quota exceeded for key fake-key-123")

    response = client.post("/v1/ask/stream", json={"question": QUESTION})

    assert response.status_code == 502
    assert response.json() == {"detail": "Model request failed"}
