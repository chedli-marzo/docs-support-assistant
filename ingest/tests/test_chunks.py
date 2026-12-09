import pytest

URL = "https://docs.example.com/integrations/google-sheets"
TITLE = "Google Sheets"
PREFIX = "Google Sheets > Operations"  # 4 words


def words(text):
    """Counts words: enough to check structure, with expected chunks easy to read."""
    return len(text.split())


@pytest.fixture
def split():
    from ingest.chunks import split_page

    return split_page


@pytest.fixture
def count():
    from ingest.chunks import load_token_counter

    return load_token_counter()


@pytest.fixture
def make_page():
    from ingest.pages import Page, Section

    def make(*sections, title=TITLE):
        return Page(
            url=URL,
            title=title,
            sections=tuple(Section(*s) for s in sections),
            content_hash="not checked here",
        )

    return make


@pytest.fixture
def long_page(make_page):
    url = "https://docs.example.com/" + "a.b/" * 94  # about 400 tokens, no spaces
    code = "\n".join(f"const value{i} = {i};" for i in range(120))
    return make_page(
        (None, None, "Short intro."),
        ("long-line", "Long line", " ".join(["the"] * 1000)),
        ("long-url", "Long URL", f"See {url} for more."),
        ("code", "Code", code),
    )


def body(chunk):
    return chunk.content.split("\n", 1)[1]


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_short_section_is_one_chunk(split, make_page):
    page = make_page(("operations", "Operations", "Append row\nUpdate row"))
    result = split(page, words)
    assert [c.content for c in result] == [f"{PREFIX}\nAppend row\nUpdate row"]


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_long_section_splits_at_block_boundaries(split, make_page):
    page = make_page(
        ("operations", "Operations", "a1 a2 a3 a4\nb1 b2 b3 b4\nc1 c2 c3 c4")
    )
    result = split(page, words, max_tokens=4 + 8)
    assert [c.content for c in result] == [
        f"{PREFIX}\na1 a2 a3 a4\nb1 b2 b3 b4",
        f"{PREFIX}\nc1 c2 c3 c4",
    ]


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_oversized_block_splits_by_lines_then_words(split, make_page):
    line = " ".join(f"w{i}" for i in range(1, 11))
    page = make_page(("operations", "Operations", f"x1 x2\ny1 y2\n{line}"))
    result = split(page, words, max_tokens=4 + 4)
    assert [body(c) for c in result] == [
        "x1 x2\ny1 y2",
        "w1 w2 w3 w4",
        "w5 w6 w7 w8",
        "w9 w10",
    ]


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_no_chunk_exceeds_200_tokens(split, count, long_page):
    result = split(long_page, count)
    assert len(result) > len(long_page.sections)
    for chunk in result:
        assert 1 <= chunk.token_count <= 200
        assert chunk.token_count == count(chunk.content)


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_chunks_keep_all_body_text_in_order(split, count, long_page):
    result = split(long_page, count)
    expected = "".join("".join(s.body.split()) for s in long_page.sections)
    assert "".join("".join(body(c).split()) for c in result) == expected


@pytest.mark.xfail(strict=True, reason="AC5: not implemented")
def test_token_counter_turns_off_shipped_truncation(count):
    # tokenizer.json ships with truncation and padding at 128 tokens.
    assert count("") == 0
    assert count("hi") == 1
    assert count(" ".join(["the"] * 300)) == 300


@pytest.mark.xfail(strict=True, reason="AC6: not implemented")
def test_chunk_keeps_page_url_and_anchor(split, make_page):
    page = make_page(
        (None, None, "Intro text."), ("operations", "Operations", "Append row")
    )
    result = split(page, words)
    assert [(c.url, c.heading_anchor) for c in result] == [
        (URL, None),
        (URL, "operations"),
    ]


@pytest.mark.xfail(strict=True, reason="AC6: not implemented")
def test_token_count_includes_prefix(split, count, make_page):
    page = make_page(("operations", "Operations", "Append a row to a sheet."))
    [chunk] = split(page, count)
    assert chunk.token_count == count(chunk.content)
    assert chunk.token_count == count(PREFIX) + count("Append a row to a sheet.")


@pytest.mark.xfail(strict=True, reason="AC6: not implemented")
def test_heading_only_section_makes_no_chunk(split, make_page):
    page = make_page(
        ("see-also", "See also", ""), ("operations", "Operations", "Append row")
    )
    result = split(page, words)
    assert [c.heading_anchor for c in result] == ["operations"]


@pytest.mark.xfail(strict=True, reason="AC7: not implemented")
def test_chunk_starts_with_page_title_and_heading(split, make_page):
    page = make_page(("operations", "Operations", "Append row\nUpdate row\nDelete row"))
    result = split(page, words, max_tokens=4 + 2)
    assert [c.content for c in result] == [
        f"{PREFIX}\nAppend row",
        f"{PREFIX}\nUpdate row",
        f"{PREFIX}\nDelete row",
    ]


@pytest.mark.xfail(strict=True, reason="AC7: not implemented")
def test_chunk_before_first_heading_starts_with_page_title(split, make_page):
    page = make_page((None, None, "Intro text."))
    assert [c.content for c in split(page, words)] == ["Google Sheets\nIntro text."]
