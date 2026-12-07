from collections.abc import AsyncIterator
from functools import lru_cache

from google import genai

from app.settings import Settings


class GeminiLLM:
    def __init__(self, api_key: str, model: str):
        self.client = genai.Client(api_key=api_key)
        self.model = model

    async def answer(self, question: str) -> str:
        response = await self.client.aio.models.generate_content(
            model=self.model, contents=question
        )
        return response.text or ""

    async def stream(self, question: str) -> AsyncIterator[str]:
        chunks = await self.client.aio.models.generate_content_stream(
            model=self.model, contents=question
        )
        async for chunk in chunks:
            if chunk.text:
                yield chunk.text


# Missing settings fail here on each request (500, ValidationError in the log)
# until api/.env is fixed; lru_cache only keeps a successful result.
@lru_cache
def get_llm() -> GeminiLLM:
    settings = Settings()
    return GeminiLLM(settings.gemini_api_key.get_secret_value(), settings.gemini_model)
