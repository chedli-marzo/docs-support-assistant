import logging
import os
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from app.llm import GeminiLLM, get_llm

logger = logging.getLogger(__name__)

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_methods=["POST"],
    allow_headers=["Content-Type"],
)

LLM = Annotated[GeminiLLM, Depends(get_llm)]
MODEL_FAILED = "Model request failed"


class AskRequest(BaseModel):
    question: str = Field(max_length=1000)

    @field_validator("question")
    @classmethod
    def not_blank(cls, question: str) -> str:
        if not question.strip():
            raise ValueError("question is blank")
        return question  # not stripped: the model gets it unchanged


@app.post("/v1/ask")
async def ask(request: AskRequest, llm: LLM) -> dict[str, str]:
    try:
        answer = await llm.answer(request.question)
    except Exception:
        logger.exception(MODEL_FAILED)
        raise HTTPException(status_code=502, detail=MODEL_FAILED) from None
    return {"answer": answer}


@app.post("/v1/ask/stream")
async def ask_stream(request: AskRequest, llm: LLM) -> StreamingResponse:
    chunks = llm.stream(request.question)
    # Read the first chunk before the 200 goes out, so an early failure is a 502.
    # ponytail: a failure after it just ends the stream; the v2 forwarding ticket
    # decides the stream format and how errors show in it.
    try:
        first = await anext(chunks, "")
    except Exception:
        logger.exception(MODEL_FAILED)
        raise HTTPException(status_code=502, detail=MODEL_FAILED) from None

    async def body():
        yield first
        async for chunk in chunks:
            yield chunk

    return StreamingResponse(body(), media_type="text/plain")
