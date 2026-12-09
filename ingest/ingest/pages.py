"""A docs page's title and sections, read from its HTML (GitBook's markup)."""

import hashlib
import json
from dataclasses import dataclass

from bs4 import BeautifulSoup

# Page chrome inside <main>'s first child, plus markup that holds no text.
DROP = ["header", "nav", "script", "style", "svg", "button", "template"]
# Each of these ends a line of text.
BLOCKS = ["p", "li", "pre", "tr", "blockquote", "figcaption", "h1"]
SECTION_HEADINGS = ["h2", "h3", "h4", "h5", "h6"]  # the h1 is the title
CELLS = ["td", "th"]
CELL_ROLES = ["cell", "columnheader", "rowheader"]
MARK = "\x00"  # starts a heading line; docs text never holds NUL


@dataclass(frozen=True)
class Section:
    anchor: str | None  # the heading's id; None before the first anchored heading
    heading: str | None  # the heading text; None before the first anchored heading
    body: str  # the text up to the next anchored heading, one block per line


@dataclass(frozen=True)
class Page:
    url: str  # as listed in the sitemap, no anchor
    title: str  # the h1 text
    sections: tuple[Section, ...]
    content_hash: str  # sha256 of the title and every section


def extract_page(url: str, html: str) -> Page:
    """Reads the main text; raises ValueError("no main text") if there is none."""
    soup = BeautifulSoup(html, "html.parser")
    # GitBook streams some blocks: an empty <template id="B:n"> sits in <main>,
    # and its content arrives in <div hidden id="S:n"> after it.
    for template in soup.find_all("template", id=lambda v: v and v.startswith("B:")):
        streamed = soup.find(id="S:" + template["id"][2:])
        if streamed:
            template.replace_with(streamed.extract())

    main = soup.find("main")
    h1 = main.find("h1") if main else None
    if h1 is None:
        raise ValueError("no main text")
    title = _clean(h1.get_text())
    # <main>'s first child is the page header and the body. Previous/Next,
    # "Last updated" and the feedback widget are its later children.
    body = main.find(recursive=False)
    for tag in body.find_all(DROP):
        tag.decompose()

    for heading in body.find_all(SECTION_HEADINGS, id=True):
        text = _clean(heading.get_text())
        heading.replace_with(f"\n{MARK}{heading['id']}{MARK}{text}\n")
    for cell in body.find_all(CELLS) + body.find_all(role=CELL_ROLES):
        if cell.find_previous_sibling():
            cell.insert_before(" | ")
    for block in body.find_all(BLOCKS + SECTION_HEADINGS) + body.find_all(role="row"):
        block.append("\n")

    lines = [_clean(line) for line in body.get_text().splitlines()]
    sections = _sections([line for line in lines if line])
    if not sections:
        raise ValueError("no main text")
    return Page(url, title, sections, _hash(title, sections))


def is_unchanged(page: Page, known_hashes: dict[str, str]) -> bool:
    return known_hashes.get(page.url) == page.content_hash


def _clean(text: str) -> str:
    return " ".join(text.split())


def _sections(lines: list[str]) -> tuple[Section, ...]:
    sections = []
    anchor = heading = None
    body: list[str] = []
    for line in lines + [MARK + MARK]:  # the sentinel closes the last section
        if not line.startswith(MARK):
            body.append(line)
            continue
        if anchor or body:
            sections.append(Section(anchor, heading, "\n".join(body)))
        _, anchor, heading = line.split(MARK, 2)
        body = []
    return tuple(sections)


def _hash(title: str, sections: tuple[Section, ...]) -> str:
    data = [title, [[s.anchor, s.heading, s.body] for s in sections]]
    return hashlib.sha256(json.dumps(data).encode()).hexdigest()
