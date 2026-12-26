#!/usr/bin/env python3
"""Build assets/data/site-search.json for the Ken Morgan Real Estate Concierge.

Pure Python standard library (zero external dependencies).
Indexes all public HTML pages, deep-linked sections (including Resource Centre
tabs), and all guides inside assets/js/guides-data.js.
Excludes hidden/private pages (404.html, sellers/presentation/, past-sales/).
"""
from __future__ import annotations

import json
import re
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "assets" / "data" / "site-search.json"
GUIDES_JS = ROOT / "assets" / "js" / "guides-data.js"

SKIP_PARTS = {
    ".git",
    "node_modules",
    "scripts",
    "past-sales",
    "presentation",
    "open-house",
    "value",
    "hq",
}
SKIP_FILES = {"404.html", "googlebe075c4c038d467a.html"}


def clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", unescape(text or "")).strip()


class PageExtractor(HTMLParser):
    """Extract clean visible text, title, meta description, and headings."""

    IGNORE_TAGS = {"script", "style", "noscript", "svg", "nav", "header", "footer", "template"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._ignore_depth = 0
        self._in_title = False
        self._heading_tag: str | None = None
        self.title_parts: list[str] = []
        self.meta_desc = ""
        self.headings: list[str] = []
        self._cur_heading: list[str] = []
        self.text_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        ad = dict(attrs)
        if t == "meta" and (ad.get("name") or "").lower() == "description":
            self.meta_desc = clean_ws(ad.get("content") or "")
            return
        if t in self.IGNORE_TAGS:
            self._ignore_depth += 1
            return
        if self._ignore_depth > 0:
            return
        if t == "title":
            self._in_title = True
        elif t in {"h1", "h2", "h3"}:
            self._heading_tag = t
            self._cur_heading = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.IGNORE_TAGS:
            if self._ignore_depth > 0:
                self._ignore_depth -= 1
            return
        if self._ignore_depth > 0:
            return
        if t == "title":
            self._in_title = False
        elif t == self._heading_tag:
            h = clean_ws(" ".join(self._cur_heading))
            if h and len(h) >= 3:
                self.headings.append(h)
            self._heading_tag = None
            self._cur_heading = []

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title_parts.append(data)
            return
        if self._ignore_depth > 0:
            return
        if self._heading_tag is not None:
            self._cur_heading.append(data)
        self.text_parts.append(data)


def strip_html(html: str) -> str:
    html = re.sub(r"<(script|style|svg)[^>]*>.*?</\1>", " ", html, flags=re.S | re.I)
    html = re.sub(r"<[^>]+>", " ", html)
    return clean_ws(html)


def extract_tab_text(html: str, element_id: str) -> str:
    """Roughly extract content inside a <div id="element_id">...</div> block."""
    m = re.search(rf'<div[^>]+id="{re.escape(element_id)}"[^>]*>', html, flags=re.I)
    if not m:
        return ""
    start = m.end()
    depth = 1
    pos = start
    tag_re = re.compile(r"<(/?)div\b[^>]*>", flags=re.I)
    while depth > 0:
        tm = tag_re.search(html, pos)
        if not tm:
            break
        if tm.group(1) == "/":
            depth -= 1
        else:
            depth += 1
        pos = tm.end()
    return strip_html(html[start:pos])


def make_snippet(text: str, limit: int = 165) -> str:
    s = clean_ws(text)
    if len(s) <= limit:
        return s
    cut = s[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(".,;:") + "…"


def page_url_from_path(path: Path) -> str:
    rel = path.relative_to(ROOT).as_posix()
    if rel == "index.html":
        return "index.html"
    if rel.endswith("/index.html"):
        return rel[: -len("index.html")]
    return rel


def clean_title(raw: str) -> str:
    t = clean_ws(raw)
    t = re.sub(r"\s*\|\s*Ken Morgan.*$", "", t, flags=re.I)
    return t or "Ken Morgan Real Estate"


def extract_guides_entries() -> list[dict]:
    """Parse guides from assets/js/guides-data.js without needing Node."""
    if not GUIDES_JS.exists():
        return []
    src = GUIDES_JS.read_text(encoding="utf-8")
    # Split on top-level guide objects by matching id: '...'
    entries: list[dict] = []
    blocks = re.split(r"(?=\n\s*\{\s*\n\s*id:\s*['\"])", src)
    for blk in blocks:
        m_id = re.search(r"\bid:\s*['\"]([^'\"]+)['\"]", blk)
        m_title = re.search(r"\btitle:\s*['\"]([^'\"]+)['\"]", blk)
        if not m_id or not m_title:
            continue
        gid = m_id.group(1)
        gtitle = clean_ws(m_title.group(1))
        m_cat = re.search(r"\bcategory:\s*['\"]([^'\"]+)['\"]", blk)
        m_sum = re.search(r"\bsummary:\s*['\"]([^'\"]+)['\"]", blk)
        cat = clean_ws(m_cat.group(1)) if m_cat else "Guide"
        summary = clean_ws(m_sum.group(1)) if m_sum else ""

        # Grab key text from body backticks/strings for deep search
        m_body = re.search(r"\bcontent:\s*`([\s\S]*?)`", blk)
        body_text = strip_html(m_body.group(1)) if m_body else ""
        # Also pull takeaways array text
        take_text = ""
        m_take = re.search(r"\btakeaways:\s*\[([\s\S]*?)\]", blk)
        if m_take:
            take_text = clean_ws(" ".join(re.findall(r"['\"]([^'\"]+)['\"]", m_take.group(1))))

        # Keep concise searchable text (~900 chars)
        body_blob = clean_ws(f"{cat} {summary} {take_text} {body_text}")[:1200]
        entries.append(
            {
                "title": gtitle,
                "section": f"Guide · {cat}",
                "url": f"guides/#{gid}",
                "snippet": make_snippet(summary or body_text, 160),
                "text": body_blob.lower(),
            }
        )
    return entries


def build_index() -> list[dict]:
    entries: list[dict] = []

    # 1. Public HTML pages
    for html_path in sorted(ROOT.rglob("*.html")):
        rel_parts = set(html_path.relative_to(ROOT).parts)
        if rel_parts & SKIP_PARTS or html_path.name in SKIP_FILES:
            continue

        raw_html = html_path.read_text(encoding="utf-8", errors="ignore")
        parser = PageExtractor()
        parser.feed(raw_html)

        title = clean_title(" ".join(parser.title_parts))
        url = page_url_from_path(html_path)
        body = clean_ws(" ".join(parser.text_parts))
        headings = " · ".join(dict.fromkeys(parser.headings[:10]))
        snippet = make_snippet(parser.meta_desc or body, 160)

        # Compact searchable text (~1400 chars keeps index fast & small)
        searchable = clean_ws(f"{title} {headings} {parser.meta_desc} {body}")[:1400].lower()

        entries.append(
            {
                "title": title,
                "section": "Page",
                "url": url,
                "snippet": snippet,
                "text": searchable,
            }
        )

    # 2. High-value deep-linked tabs on Client Resource Centre
    res_path = ROOT / "resources" / "index.html"
    if res_path.exists():
        res_html = res_path.read_text(encoding="utf-8", errors="ignore")
        res_tabs = [
            ("tab-stats", "Market Stats & News", "resources/#stats", "Official housing market statistics, Cornerstone local stats, TRREB, CREA, Bank of Canada, CMHC, and real estate news."),
            ("tab-cities", "16 City & Transit Portals", "resources/#cities", "Direct links to all 16 local municipal websites, GO Transit, Halton & Hamilton school boards."),
            ("tab-roi", "Renovation Costs & Resale ROI", "resources/#roi", "Approximate Southern Ontario home improvement costs, expected resale ROI percentages, and pre-sale verdicts."),
            ("tab-forms", "Ontario Paperwork Explained", "resources/#forms", "Mandatory RECO Information Guide, FINTRAC digital ID verification, Buyer & Seller timelines, BRA, Listing Agreement, and Agreement of Purchase & Sale."),
            ("tab-moving", "Utilities & Moving Essentials", "resources/#moving", "Ontario Land Transfer Tax, FHSA, Tarion warranty, Ontario One Call, hydro, Enbridge gas, and ServiceOntario links."),
        ]
        for dom_id, label, url, fallback_desc in res_tabs:
            tab_txt = extract_tab_text(res_html, dom_id)
            entries.append(
                {
                    "title": label,
                    "section": "Client Resource Centre",
                    "url": url,
                    "snippet": make_snippet(fallback_desc, 160),
                    "text": clean_ws(f"{label} {fallback_desc} {tab_txt}")[:1800].lower(),
                }
            )

    # 3. High-value anchored tool/section shortcuts
    curated_sections = [
        {
            "title": "Free Home Evaluation Form",
            "section": "Sellers",
            "url": "sellers/#valuation",
            "snippet": "Request a confidential, data-driven home evaluation straight from Ken Morgan with no obligation.",
            "text": "free home evaluation home value worth cma market report appraisal estimate sell my house pricing strategy sellers",
        },
        {
            "title": "Buyer & Seller Market Alerts",
            "section": "Listings",
            "url": "listings/#buyer-alerts",
            "snippet": "Get private alerts for new listings, recent area sales, and price drops in your chosen communities.",
            "text": "buyer alerts seller alerts market alerts new listings recent sales sold prices price drops notifications email alerts",
        },
        {
            "title": "Home Affordability Calculator",
            "section": "Financing Toolkit",
            "url": "tools/home-financing-toolkit/#affordability",
            "snippet": "Calculate how much house you can afford in Ontario including mortgage payments, stress test, and down payment.",
            "text": "affordability calculator mortgage calculator down payment stress test monthly payment closing costs land transfer tax rebate",
        },
    ]
    entries.extend(curated_sections)

    # 4. All Guides (deep-linked to exact guide hash)
    entries.extend(extract_guides_entries())

    return entries


def main() -> None:
    entries = build_index()
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "count": len(entries),
        "entries": entries,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = OUT_PATH.stat().st_size / 1024.0
    print(f"Built {OUT_PATH.relative_to(ROOT)} with {len(entries)} entries ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
