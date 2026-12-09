"""Chunks of at most 200 MiniLM tokens, each starting with its page title and heading."""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from tokenizers import Tokenizer

from ingest.pages import Page

TOKENIZER = Path(__file__).parents[1] / "models" / "all-minilm-l6-v2" / "tokenizer.json"


@dataclass(frozen=True)
class Chunk:
    url: str
    heading_anchor: str | None
    content: str  # "<title> > <heading>" (or "<title>"), a newline, part of the body
    token_count: int  # MiniLM tokens of content, without [CLS] and [SEP]


def load_token_counter(path: Path = TOKENIZER) -> Callable[[str], int]:
    tokenizer = Tokenizer.from_file(str(path))
    # The file ships with truncation and padding at 128: every count would be 128.
    tokenizer.no_truncation()
    tokenizer.no_padding()
    return lambda text: len(tokenizer.encode(text, add_special_tokens=False).ids)


def split_page(
    page: Page, count_tokens: Callable[[str], int], max_tokens: int = 200
) -> list[Chunk]:
    chunks = []
    for section in page.sections:
        if not section.body:
            continue
        prefix = f"{page.title} > {section.heading}" if section.heading else page.title
        # ponytail: a prefix of max_tokens or more isn't handled; titles and
        # headings are a few words.
        budget = max_tokens - count_tokens(prefix)
        for piece in _pieces(section.body, budget, count_tokens):
            content = f"{prefix}\n{piece}"
            chunk = Chunk(page.url, section.anchor, content, count_tokens(content))
            chunks.append(chunk)
    return chunks


def _pieces(
    text: str,
    budget: int,
    count: Callable[[str], int],
    separators: tuple[str, ...] = ("\n", " "),
) -> list[str]:
    """Splits text into pieces of at most `budget` tokens, in order.

    Splits at newlines (blocks and code lines), then spaces (words), then
    characters, and packs neighbouring parts together while they fit.
    """
    if count(text) <= budget:
        return [text]
    if not separators:
        return _cut(text, budget, count)
    separator, rest = separators[0], separators[1:]
    pieces: list[str] = []
    current = ""
    for part in text.split(separator):
        # A part too big to fit comes back as several pieces, each already as
        # full as it can be: only its first and last can join a neighbour.
        first, *others = _pieces(part, budget, count, rest)
        joined = f"{current}{separator}{first}" if current else first
        if count(joined) <= budget:
            current = joined
        else:
            pieces.append(current)
            current = first
        for piece in others:
            pieces.append(current)
            current = piece
    if current:
        pieces.append(current)
    return pieces


def _cut(text: str, budget: int, count: Callable[[str], int]) -> list[str]:
    """Cuts text with no spaces into pieces that fit, such as a long URL."""
    pieces = []
    while text:
        # The longest start of text that fits, by binary search.
        low, high = 1, len(text)
        while low < high:
            middle = (low + high + 1) // 2
            if count(text[:middle]) <= budget:
                low = middle
            else:
                high = middle - 1
        pieces.append(text[:low])
        text = text[low:]
    return pieces
