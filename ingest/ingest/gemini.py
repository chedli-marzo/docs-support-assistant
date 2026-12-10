"""The Gemini edge: the SDK client, and its errors turned into EmbedCallError."""

from collections.abc import Callable

import httpx
from google import genai
from google.genai import errors, types

from ingest.embed import DIMENSIONS, MODEL, EmbedCallError, Vector

RETRY_CODES = (429, 500, 502, 503, 504)


def gemini_client(
    api_key: str, transport: httpx.BaseTransport | None = None
) -> genai.Client:
    """A client that makes one attempt per call and gives up after 60 s.

    With an httpx client of our own, the SDK uses httpx rather than httpx2, so a
    timeout is an httpx.TimeoutException. The timeout must be set in HttpOptions:
    without it the SDK sends timeout=None, which turns off httpx's own. The SDK
    retries nothing without retry_options; embed_batches does the retrying.
    """
    options = types.HttpOptions(
        httpx_client=httpx.Client(transport=transport), timeout=60_000
    )
    return genai.Client(api_key=api_key, http_options=options)


def gemini_embedder(client: genai.Client) -> Callable[[list[str]], list[Vector]]:
    config = types.EmbedContentConfig(output_dimensionality=DIMENSIONS)

    def embed_batch(texts: list[str]) -> list[Vector]:
        # One Content per text. A list of strings would become the parts of a
        # single Content, and Gemini would return one vector for all of them.
        contents = [types.Content(parts=[types.Part(text=text)]) for text in texts]
        try:
            response = client.models.embed_content(
                model=MODEL, contents=contents, config=config
            )
        except errors.APIError as error:
            # Only the status code: the error's own text comes from the API.
            retry = error.code in RETRY_CODES
            raise EmbedCallError(f"HTTP {error.code}", retry=retry) from error
        except httpx.TimeoutException as error:
            raise EmbedCallError("timed out", retry=True) from error
        return [embedding.values or [] for embedding in response.embeddings or []]

    return embed_batch
