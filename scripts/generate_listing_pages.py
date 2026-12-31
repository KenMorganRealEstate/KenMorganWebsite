#!/usr/bin/env python3
"""
Generate lightweight static SEO + Open Graph preview pages for every active
MLS® listing in assets/data/listings.json, plus sitemap-listings.xml.

Each page lives at:
    property/<slug>-<mls_id>/index.html

It gives Google and social/SMS link previews the real address, price, photo,
description, and brokerage attribution, then immediately forwards human
visitors to the full cinematic detail view at /listings/?listing=<id>.

Sold/expired listing folders are pruned automatically on every run.
"""

from __future__ import annotations

import html
import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "assets" / "data" / "listings.json"
OUT_DIR = ROOT / "property"
SITEMAP_FILE = ROOT / "sitemap-listings.xml"
SITE_URL = "https://kenmorgan.ca"


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")
    return re.sub(r"-{2,}", "-", s)[:80] or "listing"


def format_price(val) -> str:
    try:
        n = int(round(float(val)))
        return f"${n:,}" if n > 0 else "Contact for Price"
    except (TypeError, ValueError):
        return "Contact for Price"


def build_page(item: dict, slug: str) -> str:
    mls_id = str(item.get("id") or "").strip()
    addr = str(item.get("address") or "Property Listing").strip()
    city = str(item.get("city") or "Ontario").strip()
    prov = str(item.get("province") or "ON").strip()
    postal = str(item.get("postal_code") or "").strip()
    price_str = format_price(item.get("price"))
    office = str(item.get("office") or "Listing Brokerage").strip()
    photo = str(item.get("photo") or f"{SITE_URL}/assets/images/shared/showcase-living-staged.jpg").strip()
    prop_type = str(item.get("property_type") or "Residential").strip()
    beds = item.get("beds")
    baths = item.get("baths")
    sqft = item.get("sqft")

    spec_bits = []
    if beds is not None:
        spec_bits.append(f"{beds} bed")
    if baths is not None:
        spec_bits.append(f"{baths} bath")
    if sqft:
        try:
            spec_bits.append(f"{int(round(float(sqft))):,} sq ft")
        except (TypeError, ValueError):
            pass
    specs_str = " · ".join(spec_bits)

    remarks = re.sub(r"\s+", " ", str(item.get("remarks") or "")).strip()
    snippet = (remarks[:155].rsplit(" ", 1)[0] + "...") if len(remarks) > 160 else remarks

    full_loc = ", ".join(p for p in [addr, city, prov, postal] if p)
    title = f"{addr}, {city} — {price_str} | MLS® {mls_id} | Ken Morgan"
    desc_parts = [f"{prop_type} for sale in {city} at {price_str}"]
    if specs_str:
        desc_parts.append(specs_str)
    if snippet:
        desc_parts.append(snippet)
    desc_parts.append(f"Listed by {office}.")
    description = " | ".join(desc_parts)[:295]

    canonical = f"{SITE_URL}/property/{slug}/"
    target = f"{SITE_URL}/listings/?listing={html.escape(mls_id, quote=True)}"
    target_js = f"/listings/?listing={mls_id}"

    ld = {
        "@context": "https://schema.org",
        "@type": "RealEstateListing",
        "name": f"{addr}, {city}",
        "url": canonical,
        "image": photo,
        "description": description,
        "offers": {
            "@type": "Offer",
            "price": item.get("price") or 0,
            "priceCurrency": "CAD",
        },
        "address": {
            "@type": "PostalAddress",
            "streetAddress": addr,
            "addressLocality": city,
            "addressRegion": prov,
            "postalCode": postal,
            "addressCountry": "CA",
        },
    }

    esc_title = html.escape(title)
    esc_desc = html.escape(description)
    esc_photo = html.escape(photo, quote=True)
    esc_canonical = html.escape(canonical, quote=True)
    esc_addr = html.escape(full_loc)
    esc_price = html.escape(price_str)
    esc_office = html.escape(office)
    esc_mls = html.escape(mls_id)

    esc_remarks = html.escape(remarks) if remarks else ""
    esc_specs = html.escape(specs_str) if specs_str else ""
    esc_type = html.escape(prop_type)
    remarks_html = f'<p class="remarks">{esc_remarks}</p>' if esc_remarks else ""
    specs_html = f'<p class="specs">{esc_specs} &middot; {esc_type}</p>' if esc_specs else f'<p class="specs">{esc_type}</p>'

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{esc_title}</title>
    <meta name="description" content="{esc_desc}" />
    <link rel="canonical" href="{esc_canonical}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Ken Morgan Real Estate" />
    <meta property="og:title" content="{esc_title}" />
    <meta property="og:description" content="{esc_desc}" />
    <meta property="og:image" content="{esc_photo}" />
    <meta property="og:url" content="{esc_canonical}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="{esc_title}" />
    <meta name="twitter:description" content="{esc_desc}" />
    <meta name="twitter:image" content="{esc_photo}" />
    <script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
    <style>
        body {{ margin:0; font-family:Inter,system-ui,sans-serif; background:#001833; color:#fff; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }}
        .card {{ max-width:720px; width:100%; background:#002A5C; border:1px solid rgba(164,194,20,0.45); border-radius:18px; padding:28px; box-shadow:0 24px 60px rgba(0,0,0,0.45); }}
        img {{ width:100%; aspect-ratio:16/10; object-fit:cover; border-radius:12px; margin-bottom:18px; background:#001833; display:block; }}
        .kicker {{ color:#A4C214; font-size:11px; font-weight:700; letter-spacing:0.16em; text-transform:uppercase; margin:0 0 6px; }}
        h1 {{ font-family:Georgia,serif; font-weight:400; font-size:28px; line-height:1.2; margin:0 0 8px; }}
        .price {{ color:#A4C214; font-size:24px; font-weight:700; margin:0 0 6px; }}
        .specs {{ font-size:14px; color:#e2e8f0; margin:0 0 14px; font-weight:600; }}
        .remarks {{ font-size:14.5px; line-height:1.65; color:#dbeafe; margin:0 0 18px; text-align:left; }}
        .meta {{ font-size:12px; color:#cbd5e1; margin:0 0 20px; }}
        .btns {{ display:flex; flex-wrap:wrap; gap:10px; }}
        .btn-primary {{ display:inline-block; background:#A4C214; color:#002A5C; font-weight:700; text-decoration:none; padding:12px 22px; border-radius:8px; font-size:12px; letter-spacing:0.1em; text-transform:uppercase; }}
        .btn-ghost {{ display:inline-block; border:1px solid rgba(255,255,255,0.3); color:#fff; font-weight:600; text-decoration:none; padding:12px 18px; border-radius:8px; font-size:12px; letter-spacing:0.08em; text-transform:uppercase; }}
        .legal {{ margin-top:20px; padding-top:14px; border-top:1px solid rgba(255,255,255,0.14); font-size:11px; color:#94a3b8; line-height:1.5; }}
    </style>
</head>
<body>
    <main class="card">
        <img src="{esc_photo}" alt="{esc_addr}" />
        <p class="kicker">MLS&reg; {esc_mls} &middot; {esc_type}</p>
        <h1>{esc_addr}</h1>
        <p class="price">{esc_price}</p>
        {specs_html}
        {remarks_html}
        <p class="meta">Listed by {esc_office} &middot; Presented by Ken Morgan, Sales Representative, Casora Realty Inc., Brokerage</p>
        <div class="btns">
            <a class="btn-primary" href="{target}">View Full Interactive Tour, Map &amp; Street View &rarr;</a>
            <a class="btn-ghost" href="{SITE_URL}/contact/">Ask Ken / Book a Showing</a>
            <a class="btn-ghost" href="{SITE_URL}/listings/">Search All MLS&reg;</a>
        </div>
        <p class="legal">Details deemed reliable but not guaranteed. Not intended to solicit buyers or sellers currently under contract with a brokerage. The trademarks MLS&reg;, Multiple Listing Service&reg;, and the associated logos are owned by CREA. Direct: 905-630-1225 &middot; Office: 905-332-4111 &middot; sales@kenmorgan.ca</p>
    </main>
</body>
</html>
"""


def main() -> int:
    if not DATA_FILE.exists():
        print(f"Missing {DATA_FILE}")
        return 1

    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    listings = data.get("listings", data) if isinstance(data, dict) else data
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    active_slugs: set[str] = set()
    urls: list[tuple[str, str]] = []
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    for item in listings:
        mls_id = str(item.get("id") or "").strip()
        if not mls_id:
            continue
        addr = str(item.get("address") or "").strip()
        city = str(item.get("city") or "").strip()
        slug = f"{slugify(f'{addr}-{city}')}-{slugify(mls_id)}"
        active_slugs.add(slug)

        page_dir = OUT_DIR / slug
        page_dir.mkdir(parents=True, exist_ok=True)
        index_path = page_dir / "index.html"
        content = build_page(item, slug)
        if not index_path.exists() or index_path.read_text(encoding="utf-8") != content:
            index_path.write_text(content, encoding="utf-8")

        lastmod = str(item.get("modified") or "")[:10] or today
        urls.append((f"{SITE_URL}/property/{slug}/", lastmod))

    # Remove expired/sold listing folders
    removed = 0
    for child in list(OUT_DIR.iterdir()):
        if child.is_dir() and child.name not in active_slugs:
            shutil.rmtree(child)
            removed += 1

    # Write sitemap-listings.xml
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for loc, lastmod in sorted(urls):
        lines.append(f"  <url><loc>{html.escape(loc)}</loc><lastmod>{lastmod}</lastmod></url>")
    lines.append("</urlset>")
    SITEMAP_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(
        f"Generated {len(urls)} SEO listing pages in property/ "
        f"(pruned {removed} sold/expired) and wrote sitemap-listings.xml.",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
