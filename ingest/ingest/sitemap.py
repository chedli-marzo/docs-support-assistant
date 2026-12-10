"""Page URLs from a sitemap in the sitemaps.org format."""

# The stdlib parser never loads external entities, and Python 3.12's expat
# limits entity expansion, so a hostile sitemap can't read files or blow up.
from xml.etree import ElementTree

NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


def parse_sitemap(xml: str, base_url: str) -> tuple[list[str], list[str]]:
    """Returns the page URLs under base_url and the child sitemap URLs.

    A <urlset> lists pages, a <sitemapindex> lists child sitemaps. Raises
    ElementTree.ParseError when xml isn't XML.
    """
    root = ElementTree.fromstring(xml)
    locs = [loc.text.strip() for loc in root.iter(f"{NS}loc") if loc.text]
    if root.tag == f"{NS}sitemapindex":
        return [], locs
    base = base_url.rstrip("/")
    pages = [url for url in locs if url == base or url.startswith(f"{base}/")]
    return list(dict.fromkeys(pages)), []
