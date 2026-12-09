import pytest

BASE = "https://docs.example.com"


@pytest.fixture
def parse_sitemap():
    from ingest.sitemap import parse_sitemap

    return parse_sitemap


@pytest.mark.xfail(strict=True, reason="AC1: not implemented")
def test_off_site_and_duplicate_urls_are_dropped(parse_sitemap):
    xml = f"""<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>{BASE}</loc></url>
  <url><loc>{BASE}/flow-logic/retries</loc></url>
  <url><loc>https://other.example.com/page</loc></url>
  <url><loc>{BASE}.evil.example/page</loc></url>
  <url><loc>{BASE}/flow-logic/retries</loc></url>
</urlset>"""
    # A trailing slash on the base URL changes nothing.
    assert parse_sitemap(xml, f"{BASE}/") == (
        [BASE, f"{BASE}/flow-logic/retries"],
        [],
    )
