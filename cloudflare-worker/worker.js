/**
 * Ken Morgan Real Estate — CREA DDF® All-of-Canada Live Map Proxy
 * Platform: Cloudflare Workers (Free Tier — 100,000 requests/day)
 *
 * SECURITY:
 *   - Store CREA_CLIENT_ID and CREA_CLIENT_SECRET strictly as encrypted
 *     Cloudflare Worker Secrets (Settings -> Variables and Secrets -> Secret).
 *   - Never hardcode, log, or return credentials or bearer tokens.
 *
 * Endpoints:
 *   GET /health
 *   GET /listings?south=43.2&west=-80.0&north=43.5&east=-79.5&limit=120
 *   GET /listings?city=Niagara-on-the-Lake&limit=120
 *   Optional query params: minPrice, maxPrice, minBeds
 */

const TOKEN_URL = 'https://identity.crea.ca/connect/token';
const API_BASE = 'https://ddfapi.realtor.ca/odata/v1';
const PROPERTY_URL = `${API_BASE}/Property`;
const OFFICE_URL = `${API_BASE}/Office`;

const ALLOWED_ORIGINS = new Set([
    'https://kenmorgan.ca',
    'https://www.kenmorgan.ca',
    'https://kenmorganrealestate.github.io',
]);

const DEFAULT_LIMIT = 120;
const MAX_LIMIT = 200;
const MAX_PHOTOS = 12;
const MAX_REMARKS = 2500;
const EDGE_CACHE_SECONDS = 900; // 15 min edge cache

// Warm-isolate caches (reset automatically when isolate recycles)
let cachedToken = null;
let cachedTokenExpiresAt = 0;
const officeCache = new Map();

const KEEP_UPPER = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'ON', 'BC', 'AB', 'QC', 'NS', 'NB', 'MB', 'SK', 'PE', 'NL', 'YT', 'NT', 'NU', 'II', 'III', 'IV', 'PO', 'RR', 'HWY', 'QEW']);
const KEEP_LOWER = new Set(['of', 'the', 'and', 'at', 'by', 'in', 'on', 'to']);

function getCorsHeaders(request) {
    const origin = request.headers.get('Origin') || '';
    let allowOrigin = 'https://kenmorgan.ca';
    if (
        ALLOWED_ORIGINS.has(origin) ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:') ||
        origin === 'null'
    ) {
        allowOrigin = origin;
    }
    return {
        'Access-Control-Allow-Origin': allowOrigin,
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept',
        'Vary': 'Origin',
    };
}

function jsonResponse(body, status, request, cacheSeconds = 0) {
    const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        ...getCorsHeaders(request),
    };
    if (cacheSeconds > 0) {
        headers['Cache-Control'] = `public, max-age=${Math.min(300, cacheSeconds)}, s-maxage=${cacheSeconds}`;
    } else {
        headers['Cache-Control'] = 'no-store';
    }
    return new Response(JSON.stringify(body), { status, headers });
}

function odataEscape(value) {
    return String(value ?? '').replace(/'/g, "''");
}

function toNum(val) {
    if (val === null || val === undefined || typeof val === 'boolean') return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    const cleaned = String(val).replace(/[$,\s]/g, '');
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
}

function toInt(val) {
    const n = toNum(val);
    return n === null ? null : Math.round(n);
}

function smartTitleToken(token, isFirst) {
    if (!token) return token;
    const stripped = token.replace(/^[.,;:()]+|[.,;:()]+$/g, '');
    if (!stripped) return token;
    const upper = stripped.toUpperCase();
    if (KEEP_UPPER.has(upper)) return token.replace(stripped, upper);
    if (/^\d+(st|nd|rd|th)$/i.test(stripped)) return token.replace(stripped, stripped.toLowerCase());
    if (/^#?\d+[A-Za-z]?$/.test(stripped)) return token.toUpperCase();
    if (stripped === upper && stripped.length > 1 && /[A-Z]/.test(stripped)) {
        const lower = stripped.toLowerCase();
        if (!isFirst && KEEP_LOWER.has(lower)) return token.replace(stripped, lower);
        const titled = lower.replace(/[a-z]+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
        return token.replace(stripped, titled);
    }
    return token;
}

function cleanAddress(raw) {
    let text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    text = text.replace(/\s+\b(unit|apt|suite)\s*#\s*/gi, (_, word) => {
        return `, ${word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()} #`;
    });
    const parts = text.split(/(\s+|\/|-)/);
    let idx = 0;
    return parts
        .map((part) => {
            if (!part || /^(\s+|\/|-)$/.test(part)) return part;
            const res = smartTitleToken(part, idx === 0);
            idx += 1;
            return res;
        })
        .join('')
        .replace(/,\s*,/g, ', ')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanSubdivision(raw) {
    let text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    text = text.replace(/^\d{1,4}\s*[-–:]\s*/, '').trim();
    if (!text) return '';
    text = text.replace(/\s*\/\s*/g, ' / ');
    const parts = text.split(/(\s+)/);
    let idx = 0;
    return parts
        .map((part) => {
            if (!part || /^\s+$/.test(part) || part === '/') return part;
            const res = smartTitleToken(part, idx === 0);
            idx += 1;
            return res;
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
}

function joinList(val) {
    if (val === null || val === undefined || typeof val === 'boolean') return null;
    if (Array.isArray(val)) {
        const seen = new Set();
        const items = [];
        for (const v of val) {
            const s = String(v ?? '').replace(/\s+/g, ' ').trim();
            if (s && !seen.has(s.toLowerCase())) {
                seen.add(s.toLowerCase());
                items.push(s);
            }
        }
        return items.length ? items.join(', ') : null;
    }
    const text = String(val).replace(/\s+/g, ' ').trim();
    return text || null;
}

function normalizeUrl(rawUrl, fallbackId) {
    const url = String(rawUrl ?? '').trim();
    if (url) {
        if (url.startsWith('//')) return `https:${url}`;
        if (url.startsWith('http://')) return `https://${url.slice(7)}`;
        if (url.startsWith('https://')) return url;
        return `https://${url.replace(/^\/+/, '')}`;
    }
    if (fallbackId) {
        return `https://www.realtor.ca/map#ReferenceNumber=${encodeURIComponent(fallbackId)}`;
    }
    return 'https://www.realtor.ca/';
}

function extractPhotos(raw) {
    const media = Array.isArray(raw.Media) ? raw.Media : [];
    const candidates = [];
    media.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        let url = String(item.MediaURL ?? '').trim();
        if (!url) return;
        if (url.startsWith('http://')) url = `https://${url.slice(7)}`;
        else if (url.startsWith('//')) url = `https:${url}`;
        else if (!url.startsWith('https://')) return;

        const category = String(item.MediaCategory ?? '').toLowerCase();
        const mime = String(item.MimeType ?? '').toLowerCase();
        if (mime && !mime.startsWith('image/')) return;
        if (category && /video|virtual|tour|document|floor/.test(category)) return;

        const preferred = item.PreferredPhotoYN === true ? 0 : 1;
        const order = toInt(item.Order) ?? toInt(item.MediaOrder) ?? idx;
        candidates.push([preferred, order, url]);
    });
    candidates.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const seen = new Set();
    const urls = [];
    for (const [, , url] of candidates) {
        if (seen.has(url)) continue;
        seen.add(url);
        urls.push(url);
        if (urls.length >= MAX_PHOTOS) break;
    }
    return { photo: urls[0] || null, photos: urls };
}

function buildAddress(raw) {
    const unparsed = String(raw.UnparsedAddress ?? '').trim();
    if (unparsed) return cleanAddress(unparsed);
    const unit = String(raw.UnitNumber ?? '').trim();
    const street = [raw.StreetNumber, raw.StreetName, raw.StreetSuffix, raw.StreetDirSuffix || raw.StreetDirPrefix]
        .map((v) => String(v ?? '').trim())
        .filter(Boolean)
        .join(' ');
    if (unit && street) return cleanAddress(`${unit}-${street}`);
    if (street) return cleanAddress(street);
    return String(raw.City ?? 'Address Available Upon Request').trim();
}

function trimRemarks(val) {
    const text = String(val ?? '').replace(/\s+/g, ' ').trim();
    if (text.length <= MAX_REMARKS) return text;
    const cut = text.slice(0, MAX_REMARKS);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[,;:-]+$/, '')}...`;
}

async function getAccessToken(env, forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedToken && now < cachedTokenExpiresAt - 120000) {
        return cachedToken;
    }
    const clientId = String(env.CREA_CLIENT_ID ?? '').trim();
    const clientSecret = String(env.CREA_CLIENT_SECRET ?? '').trim();
    if (!clientId || !clientSecret) {
        throw new Error('Missing CREA_CLIENT_ID or CREA_CLIENT_SECRET secret in Cloudflare Worker.');
    }

    const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        scope: 'DDFApi_Read',
    });

    const resp = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
    });
    if (!resp.ok) {
        throw new Error(`CREA OAuth2 failed with HTTP ${resp.status}`);
    }
    const data = await resp.json();
    if (!data.access_token) {
        throw new Error('CREA OAuth2 response missing access_token');
    }
    const expiresIn = Number(data.expires_in) || 3600;
    cachedToken = String(data.access_token);
    cachedTokenExpiresAt = now + expiresIn * 1000;
    return cachedToken;
}

async function creaGet(env, url, retry401 = true) {
    const token = await getAccessToken(env, false);
    const resp = await fetch(url, {
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
        },
    });
    if (resp.status === 401 && retry401) {
        await getAccessToken(env, true);
        return creaGet(env, url, false);
    }
    return resp;
}

async function resolveMissingOffices(env, records) {
    const missing = new Set();
    for (const r of records) {
        const direct = String(r.ListOfficeName || r.OfficeName || '').trim();
        const key = String(r.ListOfficeKey || '').trim();
        if (!direct && key && !officeCache.has(key)) {
            missing.add(key);
        }
    }
    const keys = Array.from(missing);
    const chunkSize = 15;
    for (let i = 0; i < keys.length; i += chunkSize) {
        const chunk = keys.slice(i, i + chunkSize);
        const expr = chunk.map((k) => `OfficeKey eq '${odataEscape(k)}'`).join(' or ');
        const url = `${OFFICE_URL}?$filter=${encodeURIComponent(expr)}&$select=OfficeKey,OfficeName&$top=${chunk.length}`;
        try {
            const resp = await creaGet(env, url);
            if (!resp.ok) continue;
            const data = await resp.json();
            const list = Array.isArray(data.value) ? data.value : [];
            for (const rec of list) {
                const k = String(rec.OfficeKey || '').trim();
                const name = String(rec.OfficeName || '').trim();
                if (k && name) officeCache.set(k, name);
            }
        } catch (_) {
            // Keep graceful fallback
        }
    }
}

function normalizeListing(raw) {
    const id = String(raw.ListingId || raw.ListingKey || '').trim();
    const key = String(raw.ListingKey || raw.ListingId || '').trim();
    const lat = toNum(raw.Latitude);
    const lng = toNum(raw.Longitude);
    const validCoords = lat !== null && lng !== null && lat > 40 && lat < 85 && lng < -50 && lng > -145;
    const { photo, photos } = extractPhotos(raw);

    let office = String(raw.ListOfficeName || raw.OfficeName || '').trim();
    if (!office) {
        const officeKey = String(raw.ListOfficeKey || '').trim();
        if (officeKey && officeCache.has(officeKey)) office = officeCache.get(officeKey);
    }
    if (!office) office = String(raw.OriginatingSystemName || '').trim() || 'MLS® Participating Brokerage';

    const bathsRaw = raw.BathroomsTotalInteger ?? raw.BathroomsTotalDecimal;
    const bathsNum = toNum(bathsRaw);
    const baths = bathsNum === null ? null : Math.abs(bathsNum - Math.round(bathsNum)) < 0.01 ? Math.round(bathsNum) : Number(bathsNum.toFixed(1));

    const item = {
        id,
        key,
        price: toNum(raw.ListPrice) || 0,
        address: buildAddress(raw),
        city: String(raw.City || '').trim(),
        subdivision: cleanSubdivision(raw.SubdivisionName || raw.CityRegion || ''),
        province: String(raw.StateOrProvince || '').trim() || 'CA',
        postal_code: String(raw.PostalCode || '').trim(),
        beds: toInt(raw.BedroomsTotal),
        baths,
        property_type: joinList(raw.PropertySubType || raw.StructureType || raw.CommonInterest || raw.PropertyType) || 'Residential',
        sqft: toInt(raw.LivingArea ?? raw.BuildingAreaTotal),
        lat: validCoords ? Number(lat.toFixed(6)) : null,
        lng: validCoords ? Number(lng.toFixed(6)) : null,
        photo,
        photos,
        url: normalizeUrl(raw.ListingURL, id),
        office,
        modified: String(raw.ModificationTimestamp || raw.OriginalEntryTimestamp || '').trim(),
        remarks: trimRemarks(raw.PublicRemarks),
    };

    // Optional rich RESO detail fields
    const optional = {
        rooms: toInt(raw.RoomsTotal),
        stories: toNum(raw.Stories ?? raw.StoriesTotal),
        style: joinList(raw.ArchitecturalStyle),
        year_built: toInt(raw.YearBuilt),
        parking: toInt(raw.ParkingTotal),
        garage: toInt(raw.GarageSpaces),
        lot_size: joinList(raw.LotSizeDimensions),
        heating: joinList(raw.Heating),
        cooling: joinList(raw.Cooling),
        basement: joinList(raw.Basement),
        tax_annual: toNum(raw.TaxAnnualAmount),
        tax_year: toInt(raw.TaxYear),
        condo_fee: toNum(raw.AssociationFee),
        condo_fee_freq: joinList(raw.AssociationFeeFrequency),
        listed_date: String(raw.OriginalEntryTimestamp || raw.ListingContractDate || '').trim() || null,
        directions: joinList(raw.Directions),
    };
    for (const [k, v] of Object.entries(optional)) {
        if (v !== null && v !== '' && v !== 0) item[k] = v;
    }
    return item;
}

export default {
    async fetch(request, env, ctx) {
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: getCorsHeaders(request) });
        }
        if (request.method !== 'GET') {
            return jsonResponse({ error: 'Method not allowed' }, 405, request);
        }

        const url = new URL(request.url);

        if (url.pathname === '/health' || url.pathname === '/') {
            return jsonResponse(
                {
                    ok: true,
                    service: 'kenmorgan-ddf-canada',
                    configured: Boolean(env.CREA_CLIENT_ID && env.CREA_CLIENT_SECRET),
                },
                200,
                request
            );
        }

        if (url.pathname !== '/listings') {
            return jsonResponse({ error: 'Not found' }, 404, request);
        }

        // Check Cloudflare edge cache first
        const cache = caches.default;
        const cacheKey = new Request(url.toString(), { method: 'GET' });
        const cached = await cache.match(cacheKey);
        if (cached) {
            const headers = new Headers(cached.headers);
            const cors = getCorsHeaders(request);
            for (const [k, v] of Object.entries(cors)) headers.set(k, v);
            return new Response(cached.body, { status: cached.status, headers });
        }

        const filters = [];
        const city = (url.searchParams.get('city') || '').trim();
        const south = toNum(url.searchParams.get('south'));
        const west = toNum(url.searchParams.get('west'));
        const north = toNum(url.searchParams.get('north'));
        const east = toNum(url.searchParams.get('east'));

        if (city) {
            filters.push(`City eq '${odataEscape(city)}'`);
        } else if (south !== null && west !== null && north !== null && east !== null) {
            const s = Math.max(41, Math.min(84, south));
            const n = Math.max(41, Math.min(84, north));
            const w = Math.max(-142, Math.min(-52, west));
            const e = Math.max(-142, Math.min(-52, east));
            if (n <= s || e <= w) {
                return jsonResponse({ error: 'Invalid bounding box' }, 400, request);
            }
            filters.push(`Latitude ge ${s.toFixed(5)}`);
            filters.push(`Latitude le ${n.toFixed(5)}`);
            filters.push(`Longitude ge ${w.toFixed(5)}`);
            filters.push(`Longitude le ${e.toFixed(5)}`);
        } else {
            return jsonResponse(
                { error: 'Provide either ?city=<name> or bounding box ?south=&west=&north=&east=' },
                400,
                request
            );
        }

        const minPrice = toNum(url.searchParams.get('minPrice'));
        const maxPrice = toNum(url.searchParams.get('maxPrice'));
        const minBeds = toInt(url.searchParams.get('minBeds'));
        if (minPrice !== null && minPrice > 0) filters.push(`ListPrice ge ${Math.floor(minPrice)}`);
        if (maxPrice !== null && maxPrice > 0) filters.push(`ListPrice le ${Math.ceil(maxPrice)}`);
        if (minBeds !== null && minBeds > 0) filters.push(`BedroomsTotal ge ${minBeds}`);

        const rawLimit = toInt(url.searchParams.get('limit')) ?? DEFAULT_LIMIT;
        const limit = Math.max(1, Math.min(MAX_LIMIT, rawLimit));

        try {
            const apiUrl = `${PROPERTY_URL}?$filter=${encodeURIComponent(filters.join(' and '))}&$top=${Math.min(100, limit)}`;
            const resp = await creaGet(env, apiUrl);
            if (!resp.ok) {
                const detail = (await resp.text()).slice(0, 200);
                return jsonResponse({ error: `CREA API HTTP ${resp.status}`, detail }, 502, request);
            }
            let data = await resp.json();
            let rawRecords = Array.isArray(data.value) ? data.value : [];

            // Grab second page if caller requested > 100 and nextLink exists
            if (rawRecords.length < limit && typeof data['@odata.nextLink'] === 'string') {
                const resp2 = await creaGet(env, data['@odata.nextLink']);
                if (resp2.ok) {
                    const data2 = await resp2.json();
                    if (Array.isArray(data2.value)) {
                        rawRecords = rawRecords.concat(data2.value).slice(0, limit);
                    }
                }
            }

            // Filter residential active records with valid price
            const eligible = rawRecords.filter((r) => {
                const status = String(r.StandardStatus || '').trim().toLowerCase();
                if (status && status !== 'active') return false;
                const ptype = String(r.PropertyType || '').trim().toLowerCase();
                if (ptype && /commercial|business|industrial/.test(ptype)) return false;
                return (toNum(r.ListPrice) || 0) > 0;
            });

            await resolveMissingOffices(env, eligible);
            const listings = eligible.map(normalizeListing);

            const payload = {
                last_updated_utc: new Date().toISOString(),
                source: 'CREA DDF® Web API (Live Canada Map)',
                count: listings.length,
                listings,
            };

            const res = jsonResponse(payload, 200, request, EDGE_CACHE_SECONDS);
            ctx.waitUntil(cache.put(cacheKey, res.clone()));
            return res;
        } catch (err) {
            return jsonResponse({ error: String(err?.message || 'Worker error') }, 500, request);
        }
    },
};
