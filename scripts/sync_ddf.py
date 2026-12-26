#!/usr/bin/env python3
"""Sync active Ontario residential MLS® listings from the CREA DDF® Web API.

Writes a clean, static JSON dataset to assets/data/listings.json so the
GitHub Pages site (kenmorgan.ca) can provide fast client-side filtering and
an interactive map at $0 hosting cost.

SECURITY:
  - Reads CREA_CLIENT_ID and CREA_CLIENT_SECRET strictly from environment
    variables (or a local gitignored .env file during manual testing).
  - Never prints, logs, or writes credentials or bearer tokens.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = REPO_ROOT / ".env"
OUTPUT_FILE = REPO_ROOT / "assets" / "data" / "listings.json"

TOKEN_URL = "https://identity.crea.ca/connect/token"
API_BASE = "https://ddfapi.realtor.ca/odata/v1"
PROPERTY_URL = f"{API_BASE}/Property"
OFFICE_URL = f"{API_BASE}/Office"

# Option B — 11 target Ontario markets
TARGET_CITIES: list[str] = [
    "Burlington",
    "Oakville",
    "Waterdown",
    "Hamilton",
    "Ancaster",
    "Stoney Creek",
    "Dundas",
    "Grimsby",
    "Flamborough",
    "Carlisle",
    "Milton",
]

ALLOWED_PROVINCES = {"on", "ontario", ""}
EXCLUDED_TYPE_TERMS = ("commercial", "business", "industrial")

PAGE_SIZE = 100
MAX_PAGES_PER_CITY = 60
OFFICE_BATCH_SIZE = 15
PAGE_DELAY_SECONDS = 0.15
REQUEST_TIMEOUT_SECONDS = 45
MAX_RETRIES = 4
RETRY_STATUS_CODES = {429, 500, 502, 503, 504}
MAX_PHOTOS_PER_LISTING = 20
MAX_REMARKS_LENGTH = 2500


# ---------------------------------------------------------------------------
# Helpers: environment, OAuth2 token, HTTP retries
# ---------------------------------------------------------------------------
def load_dotenv_if_present(path: Path) -> None:
    """Load simple KEY=VALUE entries from a local .env file for unset vars."""
    if not path.is_file():
        return
    try:
        raw_lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for raw_line in raw_lines:
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[7:].strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def require_credentials() -> tuple[str, str]:
    """Read required CREA DDF® credentials from environment variables."""
    client_id = os.environ.get("CREA_CLIENT_ID", "").strip()
    client_secret = os.environ.get("CREA_CLIENT_SECRET", "").strip()
    missing = []
    if not client_id:
        missing.append("CREA_CLIENT_ID")
    if not client_secret:
        missing.append("CREA_CLIENT_SECRET")
    if missing:
        print(
            f"ERROR: Missing required environment variable(s): {', '.join(missing)}. "
            "Configure them in GitHub Actions Secrets or a local gitignored .env file.",
            file=sys.stderr,
        )
        sys.exit(1)
    return client_id, client_secret


class TokenManager:
    """Manages OAuth2 client-credentials tokens without exposing secrets."""

    def __init__(self, session: requests.Session, client_id: str, client_secret: str) -> None:
        self._session = session
        self._client_id = client_id
        self._client_secret = client_secret
        self._access_token: str | None = None
        self._expires_at: float = 0.0

    def get_token(self, force_refresh: bool = False) -> str:
        now = time.monotonic()
        if not force_refresh and self._access_token and now < (self._expires_at - 120):
            return self._access_token
        return self._fetch_token()

    def _fetch_token(self) -> str:
        payload = {
            "grant_type": "client_credentials",
            "client_id": self._client_id,
            "client_secret": self._client_secret,
            "scope": "DDFApi_Read",
        }
        headers = {"Content-Type": "application/x-www-form-urlencoded"}
        last_error: str = "Unknown authentication error"
        for attempt in range(1, MAX_RETRIES + 1):
            try:
                resp = self._session.post(
                    TOKEN_URL,
                    data=payload,
                    headers=headers,
                    timeout=REQUEST_TIMEOUT_SECONDS,
                )
            except requests.RequestException as exc:
                last_error = f"Network error during OAuth2 token request ({type(exc).__name__})"
                if attempt < MAX_RETRIES:
                    time.sleep(2 ** attempt)
                    continue
                raise RuntimeError(last_error) from None

            if resp.status_code == 200:
                data = resp.json()
                token = data.get("access_token")
                if not token:
                    raise RuntimeError("OAuth2 response did not include an access_token.")
                expires_in = int(data.get("expires_in", 3600) or 3600)
                self._access_token = str(token)
                self._expires_at = time.monotonic() + expires_in
                return self._access_token

            if resp.status_code in RETRY_STATUS_CODES and attempt < MAX_RETRIES:
                wait = _retry_after_seconds(resp, attempt)
                time.sleep(wait)
                continue

            raise RuntimeError(
                f"OAuth2 authentication failed with HTTP {resp.status_code}. "
                "Verify CREA_CLIENT_ID and CREA_CLIENT_SECRET in GitHub Secrets."
            )
        raise RuntimeError(last_error)


def _retry_after_seconds(resp: requests.Response, attempt: int) -> float:
    retry_after = resp.headers.get("Retry-After")
    if retry_after:
        try:
            return max(1.0, min(60.0, float(retry_after)))
        except ValueError:
            pass
    return float(min(30, 2 ** attempt))


def odata_escape(value: str) -> str:
    """Escape single quotes for OData string literals."""
    return value.replace("'", "''")


def api_get_json(
    session: requests.Session,
    token_mgr: TokenManager,
    url: str,
    params: dict[str, Any] | None = None,
    allow_not_found: bool = False,
) -> dict[str, Any] | None:
    """Perform an authenticated GET request with automatic token refresh & retry."""
    refreshed_on_401 = False
    for attempt in range(1, MAX_RETRIES + 1):
        token = token_mgr.get_token()
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
        }
        try:
            resp = session.get(
                url,
                params=params,
                headers=headers,
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
        except requests.RequestException as exc:
            if attempt < MAX_RETRIES:
                wait = float(min(30, 2 ** attempt))
                print(
                    f"  Retrying after {type(exc).__name__} (attempt {attempt}/{MAX_RETRIES})...",
                    flush=True,
                )
                time.sleep(wait)
                continue
            raise RuntimeError(f"Request failed after {MAX_RETRIES} attempts: {type(exc).__name__}") from None

        if resp.status_code == 200:
            return resp.json()

        if resp.status_code == 401 and not refreshed_on_401:
            refreshed_on_401 = True
            token_mgr.get_token(force_refresh=True)
            continue

        if allow_not_found and resp.status_code in (400, 404):
            return None

        if resp.status_code in RETRY_STATUS_CODES and attempt < MAX_RETRIES:
            wait = _retry_after_seconds(resp, attempt)
            print(
                f"  HTTP {resp.status_code} received; retrying in {wait:.0f}s "
                f"(attempt {attempt}/{MAX_RETRIES})...",
                flush=True,
            )
            time.sleep(wait)
            continue

        snippet = (resp.text or "")[:240].replace("\n", " ").strip()
        raise RuntimeError(f"API request failed (HTTP {resp.status_code}): {snippet}")

    return None


# ---------------------------------------------------------------------------
# Fetching Properties & Offices
# ---------------------------------------------------------------------------
def fetch_city_properties(
    session: requests.Session,
    token_mgr: TokenManager,
    city: str,
) -> list[dict[str, Any]]:
    """Fetch paginated Property records for a single city."""
    results: list[dict[str, Any]] = []
    escaped_city = odata_escape(city)
    next_url: str | None = PROPERTY_URL
    next_params: dict[str, Any] | None = {
        "$filter": f"City eq '{escaped_city}'",
        "$top": PAGE_SIZE,
    }
    skip = 0

    for page_num in range(1, MAX_PAGES_PER_CITY + 1):
        if page_num > 1 and PAGE_DELAY_SECONDS > 0:
            time.sleep(PAGE_DELAY_SECONDS)

        data = api_get_json(session, token_mgr, next_url, params=next_params)
        if not data:
            break

        batch = data.get("value")
        if not isinstance(batch, list) or not batch:
            break

        results.extend(batch)

        odata_next = data.get("@odata.nextLink")
        if isinstance(odata_next, str) and odata_next.strip():
            next_url = odata_next.strip()
            next_params = None
            continue

        if len(batch) < PAGE_SIZE:
            break

        skip += PAGE_SIZE
        next_url = PROPERTY_URL
        next_params = {
            "$filter": f"City eq '{escaped_city}'",
            "$top": PAGE_SIZE,
            "$skip": skip,
        }

    return results


def is_eligible_listing(raw: dict[str, Any]) -> bool:
    """Filter for active Ontario residential listings with valid list price."""
    province = str(raw.get("StateOrProvince") or "").strip().lower()
    if province not in ALLOWED_PROVINCES:
        return False

    status = str(raw.get("StandardStatus") or "").strip().lower()
    if status and status != "active":
        return False

    prop_type = str(raw.get("PropertyType") or "").strip().lower()
    if prop_type and any(term in prop_type for term in EXCLUDED_TYPE_TERMS):
        return False

    price = _to_number(raw.get("ListPrice"))
    if price is None or price <= 0:
        return False

    return True


def resolve_office_names(
    session: requests.Session,
    token_mgr: TokenManager,
    office_keys: list[str],
) -> dict[str, str]:
    """Resolve missing ListOfficeName values via /odata/v1/Office."""
    office_cache: dict[str, str] = {}
    unique_keys = sorted({k.strip() for k in office_keys if k and str(k).strip()})
    if not unique_keys:
        return office_cache

    print(f"Resolving {len(unique_keys)} brokerage office name(s)...", flush=True)

    # 1. Try batched OData $filter queries first
    unresolved: list[str] = []
    for idx in range(0, len(unique_keys), OFFICE_BATCH_SIZE):
        chunk = unique_keys[idx : idx + OFFICE_BATCH_SIZE]
        expr = " or ".join(f"OfficeKey eq '{odata_escape(k)}'" for k in chunk)
        params = {"$filter": expr, "$select": "OfficeKey,OfficeName", "$top": len(chunk)}
        try:
            data = api_get_json(session, token_mgr, OFFICE_URL, params=params, allow_not_found=True)
        except RuntimeError:
            data = None

        found_keys: set[str] = set()
        if data and isinstance(data.get("value"), list):
            for rec in data["value"]:
                key = str(rec.get("OfficeKey") or "").strip()
                name = str(rec.get("OfficeName") or "").strip()
                if key and name:
                    office_cache[key] = name
                    found_keys.add(key)

        for k in chunk:
            if k not in found_keys:
                unresolved.append(k)

        if PAGE_DELAY_SECONDS > 0:
            time.sleep(PAGE_DELAY_SECONDS)

    # 2. Fall back to single-key lookup for any unresolved keys
    for key in unresolved:
        encoded = quote(odata_escape(key), safe="")
        rec = None
        try:
            rec = api_get_json(
                session,
                token_mgr,
                f"{OFFICE_URL}('{encoded}')",
                allow_not_found=True,
            )
            if not rec:
                rec = api_get_json(
                    session,
                    token_mgr,
                    f"{OFFICE_URL}/{quote(key, safe='')}",
                    allow_not_found=True,
                )
        except RuntimeError:
            rec = None

        if isinstance(rec, dict):
            name = str(rec.get("OfficeName") or "").strip()
            if name:
                office_cache[key] = name

        if PAGE_DELAY_SECONDS > 0:
            time.sleep(PAGE_DELAY_SECONDS)

    return office_cache


# ---------------------------------------------------------------------------
# Field Normalization
# ---------------------------------------------------------------------------
def _to_number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip().replace(",", "").replace("$", "")
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _to_int(value: Any) -> int | None:
    num = _to_number(value)
    if num is None:
        return None
    return int(round(num))


def _format_price(value: Any) -> int | float:
    num = _to_number(value) or 0.0
    if abs(num - round(num)) < 0.005:
        return int(round(num))
    return round(num, 2)


def _normalize_url(raw_url: Any, fallback_id: str) -> str:
    url = str(raw_url or "").strip()
    if url:
        if url.startswith("//"):
            return f"https:{url}"
        if url.startswith("http://"):
            return "https://" + url[7:]
        if url.startswith("https://"):
            return url
        return f"https://{url.lstrip('/')}"
    if fallback_id:
        return f"https://www.realtor.ca/map#ReferenceNumber={quote(fallback_id, safe='')}"
    return "https://www.realtor.ca/"


def _build_address(raw: dict[str, Any]) -> str:
    unparsed = str(raw.get("UnparsedAddress") or "").strip()
    if unparsed:
        # Remove redundant trailing postal/province fragments only if present? Keep clean as provided.
        return re.sub(r"\s+", " ", unparsed)

    unit = str(raw.get("UnitNumber") or "").strip()
    street_num = str(raw.get("StreetNumber") or "").strip()
    street_name = str(raw.get("StreetName") or "").strip()
    street_suffix = str(raw.get("StreetSuffix") or "").strip()
    street_dir = str(raw.get("StreetDirSuffix") or raw.get("StreetDirPrefix") or "").strip()

    street_part = " ".join(part for part in (street_num, street_name, street_suffix, street_dir) if part)
    if unit and street_part:
        return f"{unit}-{street_part}"
    if street_part:
        return street_part
    return str(raw.get("City") or "Address Available Upon Request").strip()


def _extract_property_type(raw: dict[str, Any]) -> str:
    for field in ("PropertySubType", "StructureType", "CommonInterest", "PropertyType"):
        val = raw.get(field)
        if isinstance(val, list):
            joined = ", ".join(str(v).strip() for v in val if v and str(v).strip())
            if joined:
                return joined
        elif val and str(val).strip():
            return str(val).strip()
    return "Residential"


def _extract_photos(raw: dict[str, Any]) -> tuple[str | None, list[str]]:
    media = raw.get("Media")
    if not isinstance(media, list) or not media:
        return None, []

    candidates: list[tuple[int, int, str]] = []
    for idx, item in enumerate(media):
        if not isinstance(item, dict):
            continue
        url = str(item.get("MediaURL") or "").strip()
        if not url:
            continue
        if url.startswith("http://"):
            url = "https://" + url[7:]
        elif url.startswith("//"):
            url = "https:" + url
        elif not url.startswith("https://"):
            continue

        # Skip non-image media when MediaCategory/MimeType explicitly indicates video/document
        category = str(item.get("MediaCategory") or "").strip().lower()
        mime = str(item.get("MimeType") or "").strip().lower()
        if mime and not mime.startswith("image/"):
            continue
        if category and any(skip in category for skip in ("video", "virtual", "tour", "document", "floor")):
            continue

        preferred = 0 if item.get("PreferredPhotoYN") is True else 1
        order_val = _to_int(item.get("Order"))
        if order_val is None:
            order_val = _to_int(item.get("MediaOrder"))
        if order_val is None:
            order_val = idx
        candidates.append((preferred, order_val, url))

    candidates.sort(key=lambda t: (t[0], t[1]))
    seen: set[str] = set()
    urls: list[str] = []
    for _, _, url in candidates:
        if url in seen:
            continue
        seen.add(url)
        urls.append(url)
        if len(urls) >= MAX_PHOTOS_PER_LISTING:
            break

    return (urls[0] if urls else None), urls


def _clean_media_url(value: Any) -> str | None:
    url = str(value or "").strip()
    if not url:
        return None
    if url.startswith("http://"):
        url = "https://" + url[7:]
    elif url.startswith("//"):
        url = "https:" + url
    if not url.startswith("https://"):
        return None
    return url


def _extract_multimedia(raw: dict[str, Any]) -> dict[str, str | None]:
    """Extract optional Virtual Tour, Video, and Floor Plan HTTPS URLs (preferring unbranded)."""
    virtual_tour = _clean_media_url(raw.get("VirtualTourURLUnbranded")) or _clean_media_url(raw.get("VirtualTourURLBranded"))
    video_url: str | None = None
    floor_plan: str | None = None

    media = raw.get("Media")
    if isinstance(media, list):
        for item in media:
            if not isinstance(item, dict):
                continue
            url = _clean_media_url(item.get("MediaURL"))
            if not url:
                continue
            category = str(item.get("MediaCategory") or "").strip().lower()
            desc = str(item.get("LongDescription") or item.get("ShortDescription") or "").strip().lower()
            combined = f"{category} {desc}"
            if not floor_plan and "floor" in combined:
                floor_plan = url
            elif not video_url and "video" in combined:
                video_url = url
            elif not virtual_tour and ("virtual" in combined or "tour" in combined):
                virtual_tour = url

    return {
        "virtual_tour": virtual_tour,
        "video_url": video_url,
        "floor_plan": floor_plan,
    }


def _extract_coords(raw: dict[str, Any]) -> tuple[float | None, float | None]:
    lat = _to_number(raw.get("Latitude"))
    lng = _to_number(raw.get("Longitude"))
    if lat is not None and lng is not None and 40.0 < lat < 85.0 and -145.0 < lng < -50.0:
        return round(lat, 6), round(lng, 6)
    return None, None


def _trim_remarks(value: Any) -> str:
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    if len(text) <= MAX_REMARKS_LENGTH:
        return text
    cut = text[:MAX_REMARKS_LENGTH].rsplit(" ", 1)[0].rstrip(",;:-")
    return f"{cut}..."


_KEEP_UPPER = {"N", "S", "E", "W", "NE", "NW", "SE", "SW", "ON", "II", "III", "IV", "PO", "RR", "HWY", "QEW"}
_KEEP_LOWER = {"of", "the", "and", "at", "by", "in", "on", "to"}


def _smart_title_token(token: str, is_first: bool) -> str:
    if not token:
        return token
    stripped = token.strip(".,;:()")
    upper = stripped.upper()
    if upper in _KEEP_UPPER:
        return token.replace(stripped, upper)
    # Keep alphanumeric unit/ordinal tokens neat (e.g. 1st, 2nd, #30)
    if re.match(r"^\d+(st|nd|rd|th)$", stripped, flags=re.I):
        return token.replace(stripped, stripped.lower())
    if re.match(r"^[#]?\d+[A-Za-z]?$", stripped):
        return token.upper()
    # Only convert ALL-CAPS words (or mixed casing like Unit#) carefully
    if stripped.isupper() and len(stripped) > 1:
        lower = stripped.lower()
        if not is_first and lower in _KEEP_LOWER:
            return token.replace(stripped, lower)
        # Handle Mc/Mac lightly and hyphenated/slashed words
        titled = re.sub(r"[A-Za-z]+", lambda m: m.group(0).capitalize(), lower)
        return token.replace(stripped, titled)
    return token


def _clean_address(raw_addr: str) -> str:
    text = re.sub(r"\s+", " ", str(raw_addr or "")).strip()
    if not text:
        return ""
    # Normalize "Unit# 30" / "Unit #30" / "Apt# 5"
    text = re.sub(r"\s+\b(unit|apt|suite)\s*#\s*", lambda m: f", {m.group(1).capitalize()} #", text, flags=re.I)
    # Smart title-case words that are ALL CAPS
    parts = re.split(r"(\s+|/|-)", text)
    out: list[str] = []
    word_idx = 0
    for part in parts:
        if not part or re.match(r"^(\s+|/|-)$", part):
            out.append(part)
            continue
        out.append(_smart_title_token(part, word_idx == 0))
        word_idx += 1
    cleaned = "".join(out)
    cleaned = re.sub(r",\s*,", ", ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _clean_subdivision(raw_sub: str) -> str:
    text = re.sub(r"\s+", " ", str(raw_sub or "")).strip()
    if not text:
        return ""
    # Strip leading MLS board numeric codes like "153 - SOUTHAM/DONNINGTON" or "500 -"
    text = re.sub(r"^\d{1,4}\s*[-–:]\s*", "", text).strip()
    if not text:
        return ""
    # Add clean spacing around slashes
    text = re.sub(r"\s*/\s*", " / ", text)
    parts = re.split(r"(\s+)", text)
    out: list[str] = []
    word_idx = 0
    for part in parts:
        if not part or part.isspace() or part == "/":
            out.append(part)
            continue
        out.append(_smart_title_token(part, word_idx == 0))
        word_idx += 1
    return re.sub(r"\s+", " ", "".join(out)).strip()


def _join_list(value: Any) -> str | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, list):
        items: list[str] = []
        seen: set[str] = set()
        for v in value:
            s = re.sub(r"\s+", " ", str(v or "")).strip()
            if s and s.lower() not in seen:
                seen.add(s.lower())
                items.append(s)
        return ", ".join(items) if items else None
    text = re.sub(r"\s+", " ", str(value)).strip()
    return text or None


def _extract_lot_size(raw: dict[str, Any]) -> str | None:
    dims = str(raw.get("LotSizeDimensions") or "").strip()
    if dims:
        return dims
    area = raw.get("LotSizeArea")
    if area is not None and str(area).strip():
        units = str(raw.get("LotSizeUnits") or "").strip()
        num = _to_number(area)
        if num is not None and num > 0:
            formatted = f"{num:,.2f}".rstrip("0").rstrip(".")
            return f"{formatted} {units}".strip()
    return None


def _extract_fireplace(raw: dict[str, Any]) -> str | None:
    count = _to_int(raw.get("FireplacesTotal"))
    if count is not None and count > 0:
        return f"Yes ({count})"
    if raw.get("FireplaceYN") is True:
        return "Yes"
    return None


def normalize_listing(
    raw: dict[str, Any],
    fallback_city: str,
    office_cache: dict[str, str],
) -> dict[str, Any]:
    listing_id = str(raw.get("ListingId") or raw.get("ListingKey") or "").strip()
    listing_key = str(raw.get("ListingKey") or raw.get("ListingId") or "").strip()

    city = str(raw.get("City") or fallback_city).strip()
    subdivision = _clean_subdivision(str(raw.get("SubdivisionName") or raw.get("CityRegion") or ""))
    postal_code = str(raw.get("PostalCode") or "").strip()

    beds = _to_int(raw.get("BedroomsTotal"))
    baths_raw = raw.get("BathroomsTotalInteger")
    if baths_raw is None:
        baths_raw = raw.get("BathroomsTotalDecimal")
    baths_num = _to_number(baths_raw)
    baths: int | float | None = None
    if baths_num is not None:
        baths = int(baths_num) if abs(baths_num - round(baths_num)) < 0.01 else round(baths_num, 1)

    sqft = _to_int(raw.get("LivingArea"))
    if sqft is None:
        sqft = _to_int(raw.get("BuildingAreaTotal"))

    lat, lng = _extract_coords(raw)
    primary_photo, photos = _extract_photos(raw)

    # Resolve brokerage attribution
    office_name = str(raw.get("ListOfficeName") or raw.get("OfficeName") or "").strip()
    if not office_name:
        office_key = str(raw.get("ListOfficeKey") or "").strip()
        if office_key and office_key in office_cache:
            office_name = office_cache[office_key]
    if not office_name:
        orig_sys = str(raw.get("OriginatingSystemName") or "").strip()
        office_name = orig_sys if orig_sys else "MLS® Participating Brokerage"

    modified = str(raw.get("ModificationTimestamp") or raw.get("OriginalEntryTimestamp") or "").strip()

    item: dict[str, Any] = {
        "id": listing_id,
        "key": listing_key,
        "price": _format_price(raw.get("ListPrice")),
        "address": _clean_address(_build_address(raw)),
        "city": city,
        "subdivision": subdivision,
        "province": "ON",
        "postal_code": postal_code,
        "beds": beds,
        "baths": baths,
        "property_type": _extract_property_type(raw),
        "sqft": sqft,
        "lat": lat,
        "lng": lng,
        "photo": primary_photo,
        "photos": photos,
        "url": _normalize_url(raw.get("ListingURL"), listing_id),
        "office": office_name,
        "modified": modified,
        "remarks": _trim_remarks(raw.get("PublicRemarks")),
    }

    multimedia = _extract_multimedia(raw)

    # Optional rich RESO detail fields (included only when populated to keep JSON lean)
    optional_fields: dict[str, Any] = {
        "virtual_tour": multimedia["virtual_tour"],
        "video_url": multimedia["video_url"],
        "floor_plan": multimedia["floor_plan"],
        "rooms": _to_int(raw.get("RoomsTotal")),
        "stories": _to_number(raw.get("Stories") if raw.get("Stories") is not None else raw.get("StoriesTotal")),
        "style": _join_list(raw.get("ArchitecturalStyle")),
        "year_built": _to_int(raw.get("YearBuilt")),
        "parking": _to_int(raw.get("ParkingTotal")),
        "garage": _to_int(raw.get("GarageSpaces")),
        "parking_features": _join_list(raw.get("ParkingFeatures")),
        "lot_size": _extract_lot_size(raw),
        "heating": _join_list(raw.get("Heating")),
        "cooling": _join_list(raw.get("Cooling")),
        "basement": _join_list(raw.get("Basement")),
        "exterior": _join_list(raw.get("ExteriorFeatures") or raw.get("ConstructionMaterials")),
        "roof": _join_list(raw.get("Roof")),
        "water": _join_list(raw.get("WaterSource")),
        "sewer": _join_list(raw.get("Sewer")),
        "appliances": _join_list(raw.get("Appliances")),
        "interior": _join_list(raw.get("InteriorFeatures")),
        "fireplace": _extract_fireplace(raw),
        "waterfront": "Yes" if raw.get("WaterfrontYN") is True else None,
        "pool": _join_list(raw.get("PoolFeatures")),
        "tax_annual": _format_price(raw.get("TaxAnnualAmount")) if (_to_number(raw.get("TaxAnnualAmount")) or 0) > 0 else None,
        "tax_year": _to_int(raw.get("TaxYear")),
        "condo_fee": _format_price(raw.get("AssociationFee")) if (_to_number(raw.get("AssociationFee")) or 0) > 0 else None,
        "condo_fee_freq": _join_list(raw.get("AssociationFeeFrequency")),
        "condo_includes": _join_list(raw.get("AssociationFeeIncludes")),
        "listed_date": str(raw.get("OriginalEntryTimestamp") or raw.get("ListingContractDate") or "").strip() or None,
        "directions": _join_list(raw.get("Directions")),
    }
    for key, val in optional_fields.items():
        if val is not None and val != "":
            if key == "stories" and isinstance(val, float) and abs(val - round(val)) < 0.01:
                val = int(round(val))
            item[key] = val

    return item


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main() -> int:
    load_dotenv_if_present(ENV_FILE)
    client_id, client_secret = require_credentials()

    session = requests.Session()
    session.headers.update({"User-Agent": "KenMorganWebsite-DDFSync/1.0"})
    token_mgr = TokenManager(session, client_id, client_secret)

    print("Authenticating with CREA DDF® OAuth2 identity server...", flush=True)
    token_mgr.get_token()
    print("Authentication successful.", flush=True)

    raw_by_key: dict[str, tuple[dict[str, Any], str]] = {}
    city_counts: dict[str, int] = {}

    for city in TARGET_CITIES:
        print(f"Fetching listings for {city}, ON...", flush=True)
        records = fetch_city_properties(session, token_mgr, city)
        kept = 0
        for rec in records:
            if not is_eligible_listing(rec):
                continue
            dedup_key = str(rec.get("ListingKey") or rec.get("ListingId") or "").strip()
            if not dedup_key:
                continue
            if dedup_key not in raw_by_key:
                raw_by_key[dedup_key] = (rec, city)
                kept += 1
        city_counts[city] = kept
        print(f"  {city}: {len(records)} fetched, {kept} eligible unique active listings.", flush=True)

    # Collect missing office keys to batch-resolve
    missing_office_keys: list[str] = []
    for rec, _ in raw_by_key.values():
        direct_name = str(rec.get("ListOfficeName") or rec.get("OfficeName") or "").strip()
        if not direct_name:
            office_key = str(rec.get("ListOfficeKey") or "").strip()
            if office_key:
                missing_office_keys.append(office_key)

    office_cache = resolve_office_names(session, token_mgr, missing_office_keys)

    listings = [
        normalize_listing(rec, fallback_city, office_cache)
        for rec, fallback_city in raw_by_key.values()
    ]
    listings.sort(key=lambda item: item.get("modified") or "", reverse=True)

    payload = {
        "last_updated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "CREA DDF® Web API",
        "target_cities": TARGET_CITIES,
        "count": len(listings),
        "listings": listings,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp_file = OUTPUT_FILE.with_suffix(".json.tmp")
    tmp_file.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    os.replace(tmp_file, OUTPUT_FILE)

    mapped_count = sum(1 for item in listings if item["lat"] is not None and item["lng"] is not None)
    size_kb = OUTPUT_FILE.stat().st_size / 1024.0
    print(
        f"Sync complete: {len(listings)} active listings ({mapped_count} with map coordinates) "
        f"written to assets/data/listings.json ({size_kb:.1f} KB).",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
