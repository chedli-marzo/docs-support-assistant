import re
from pathlib import Path

import pytest

URL = "https://docs.example.com/flow-logic/retries"
HTML = (Path(__file__).parent / "fixtures" / "gitbook_page.html").read_text()

RETRY_BODY = [
    "Open the node's Settings tab and turn on Retry On Fail.",
    "Max Tries: how many times the node runs.",
    "Wait Between Tries: the pause in milliseconds.",
    "Good to know",
    "Retries count as separate executions.",
    "const tries = 3;",
    "await retry(tries);",
]

# Text outside the page's main text, from the site, the page header and footer
# blocks, scripts and styles. None of it may reach a section.
CHROME = [
    "Example Docs",
    "Build",
    "Flow logic",
    "On this page",
    "Previous",
    "Next",
    "Last updated",
    "1 month ago",
    "Was this helpful",
    "Copy",
    "Direct link",
    "siteConfig",
    "display: none",
]


@pytest.fixture
def pages():
    from ingest import pages

    return pages


@pytest.fixture
def page(pages):
    return pages.extract_page(URL, HTML)


def section(page, anchor):
    return next(s for s in page.sections if s.anchor == anchor)


def all_text(page):
    return "\n".join(f"{s.heading or ''}\n{s.body}" for s in page.sections)


@pytest.mark.xfail(strict=True, reason="AC3: not implemented")
def test_main_text_drops_navigation_and_page_chrome(page):
    text = all_text(page)
    assert "A node can run again when it fails." in text
    assert "An error workflow runs when the last try fails." in text
    for chrome in CHROME:
        assert chrome not in text


@pytest.mark.xfail(strict=True, reason="AC3: not implemented")
def test_title_comes_from_h1(page):
    assert page.title == "Retry failed nodes"


@pytest.mark.xfail(strict=True, reason="AC3: not implemented")
def test_streamed_blocks_are_put_back_in_place(page):
    # GitBook leaves <template id="B:1"> in <main> and streams its content in
    # <div hidden id="S:1"> after <main>. It belongs where the template is.
    assert section(page, "retry-on-fail").body.splitlines() == RETRY_BODY


@pytest.mark.xfail(strict=True, reason="AC4: not implemented")
def test_each_anchored_heading_starts_a_section(page):
    assert [(s.anchor, s.heading) for s in page.sections] == [
        (None, None),
        ("retry-on-fail", "Retry On Fail"),
        ("limits", "Limits"),
        ("see-also", "See also"),
        ("error-workflows", "Error workflows"),
    ]
    assert section(page, "limits").body == "Setting | Maximum\nMax Tries | 5"
    assert section(page, "see-also").body == ""


@pytest.mark.xfail(strict=True, reason="AC4: not implemented")
def test_text_before_first_heading_has_no_anchor(pages, page):
    assert page.sections[0] == pages.Section(
        anchor=None, heading=None, body="A node can run again when it fails."
    )


@pytest.mark.xfail(strict=True, reason="AC4: not implemented")
def test_heading_without_id_stays_in_current_section(page):
    assert "Good to know" not in [s.heading for s in page.sections]
    assert "Good to know" in section(page, "retry-on-fail").body.splitlines()


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_unchanged_page_is_skipped(pages, page):
    assert re.fullmatch(r"[0-9a-f]{64}", page.content_hash)
    again = pages.extract_page(URL, HTML)
    assert pages.is_unchanged(again, {URL: page.content_hash})


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_changed_or_new_page_is_chunked(pages, page):
    edited = HTML.replace(
        "Retries count as separate executions.", "Retries count as one execution."
    )
    changed = pages.extract_page(URL, edited)
    assert changed.content_hash != page.content_hash
    assert not pages.is_unchanged(changed, {URL: page.content_hash})
    assert not pages.is_unchanged(page, {})
    assert not pages.is_unchanged(page, {f"{URL}/other": page.content_hash})


@pytest.mark.xfail(strict=True, reason="AC8: not implemented")
def test_hash_ignores_markup_outside_main_text(pages, page):
    rebuilt = (
        HTML.replace("1 month ago", "2 months ago")
        .replace("2026-11-09T10:00:00.000Z", "2026-10-09T10:00:00.000Z")
        .replace('build: "a1b2c3"', 'build: "d4e5f6"')
        .replace('class="min-w-0 grow"', 'class="min-w-0 grow flex"')
        .replace("Example Docs footer", "Example Docs footer, 2027")
        .replace("B:1", "B:7")
        .replace("S:1", "S:7")
    )
    assert rebuilt != HTML
    assert pages.extract_page(URL, rebuilt).content_hash == page.content_hash
