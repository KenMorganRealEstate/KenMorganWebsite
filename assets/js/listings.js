(() => {
    'use strict';

    const DATA_URL = '../assets/data/listings.json';
    const CANADA_WORKER_URL = 'https://kenmorgan-ddf-canada.kenmorgan3001-132.workers.dev';
    const BADGE_URL = '../assets/images/logos/powered-by-realtor-ca.svg';
    const HEADSHOT_URL = '../assets/images/shared/ken-morgan-suit-headshot.png';
    const PLACEHOLDER_IMG = '../assets/images/shared/showcase-living-staged.jpg';
    const WEB3FORMS_KEY = '603499e7-1839-4fb6-b948-7654608b8ef1';
    const PAGE_SIZE = 24;
    const DEFAULT_CENTER = [43.3255, -79.7990]; // Burlington / Hamilton corridor
    const DEFAULT_ZOOM = 10;

    const FALLBACK_CITIES = [
        'Burlington',
        'Oakville',
        'Waterdown',
        'Hamilton',
        'Ancaster',
        'Stoney Creek',
        'Dundas',
        'Grimsby',
        'Flamborough',
        'Carlisle',
        'Milton',
    ];

    const state = {
        allListings: [],
        filteredListings: [],
        targetCities: FALLBACK_CITIES.slice(),
        lastUpdatedUtc: null,
        currentPage: 1,
        mode: 'local', // 'local' (Halton & Hamilton JSON) | 'canada' (live Cloudflare Worker)
        canadaListings: [],
        canadaFetching: false,
        canadaFetchTimer: null,
        canadaLastBboxKey: '',
        view: 'grid', // 'grid' | 'map'
        map: null,
        clusterGroup: null,
        detailMap: null,
        activeListing: null,
        activePhotoIndex: 0,
        savedScrollY: 0,
        lightboxOpen: false,
        calcDownPct: 20,
        calcRatePct: 4.79,
        calcAmortYears: 25,
    };

    const el = {};

    function cacheElements() {
        el.browseView = document.getElementById('mls-browse-view');
        el.detailView = document.getElementById('mls-detail-view');
        el.statusBar = document.getElementById('mls-last-updated');
        el.resultsSummary = document.getElementById('mls-results-summary');
        el.searchInput = document.getElementById('mls-filter-keyword');
        el.citySelect = document.getElementById('mls-filter-city');
        el.priceSelect = document.getElementById('mls-filter-price');
        el.bedsSelect = document.getElementById('mls-filter-beds');
        el.typeSelect = document.getElementById('mls-filter-type');
        el.sortSelect = document.getElementById('mls-filter-sort');
        el.applyBtn = document.getElementById('mls-filter-apply');
        el.resetBtn = document.getElementById('mls-filter-reset');
        el.viewGridBtn = document.getElementById('mls-view-grid');
        el.viewMapBtn = document.getElementById('mls-view-map');
        el.modeLocalBtn = document.getElementById('mls-mode-local');
        el.modeCanadaBtn = document.getElementById('mls-mode-canada');
        el.canadaJumpBar = document.getElementById('mls-canada-jumpbar');
        el.canadaRefreshBtn = document.getElementById('mls-canada-search-area');
        el.gridContainer = document.getElementById('mls-grid');
        el.pagination = document.getElementById('mls-pagination');
        el.mapWrapper = document.getElementById('mls-map-wrapper');
        el.mapBanner = document.getElementById('mls-map-banner');
        el.mapCanvas = document.getElementById('mls-map');
        el.lightbox = document.getElementById('mls-lightbox');
        el.lightboxClose = document.getElementById('mls-lightbox-close');
        el.lightboxPrev = document.getElementById('mls-lightbox-prev');
        el.lightboxNext = document.getElementById('mls-lightbox-next');
        el.lightboxPhoto = document.getElementById('mls-lightbox-photo');
        el.lightboxCounter = document.getElementById('mls-lightbox-counter');
        el.inquiryModal = document.getElementById('mls-inquiry-modal');
        el.inquiryClose = document.getElementById('mls-inquiry-close');
        el.inquiryCancel = document.getElementById('mls-inquiry-cancel');
        el.inquiryContinue = document.getElementById('mls-inquiry-continue');
        el.inquiryPropertyCard = document.getElementById('mls-inquiry-property-card');
        el.inquiryForm = document.getElementById('mls-inquiry-form');
        el.inquirySubject = document.getElementById('mls-inquiry-subject');
        el.inquiryMls = document.getElementById('mls-inquiry-mls');
        el.inquiryAddress = document.getElementById('mls-inquiry-address');
        el.inquiryName = document.getElementById('mls-inq-name');
        el.inquiryMessage = document.getElementById('mls-inq-message');
        el.inquiryStatus = document.getElementById('mls-inquiry-status');
        el.inquirySuccess = document.getElementById('mls-inquiry-success');
    }

    // -----------------------------------------------------------------------
    // Security & Display Formatters
    // -----------------------------------------------------------------------
    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeHttpUrl(url, fallback) {
        const raw = String(url ?? '').trim();
        if (!raw) return fallback;
        try {
            const parsed = new URL(raw, window.location.href);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
        } catch (_) {
            // Fall through
        }
        return fallback;
    }

    const KEEP_UPPER = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'ON', 'II', 'III', 'IV', 'PO', 'RR', 'HWY', 'QEW']);
    const KEEP_LOWER = new Set(['of', 'the', 'and', 'at', 'by', 'in', 'on', 'to']);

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

    function formatCleanAddress(addr) {
        let text = String(addr ?? '').replace(/\s+/g, ' ').trim();
        if (!text) return 'Address Available Upon Request';
        text = text.replace(/\s+\b(unit|apt|suite)\s*#\s*/gi, (_, word) => {
            return `, ${word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()} #`;
        });
        const parts = text.split(/(\s+|\/|-)/);
        let wordIdx = 0;
        return parts
            .map((part) => {
                if (!part || /^(\s+|\/|-)$/.test(part)) return part;
                const result = smartTitleToken(part, wordIdx === 0);
                wordIdx += 1;
                return result;
            })
            .join('')
            .replace(/,\s*,/g, ', ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function formatCleanSubdivision(sub) {
        let text = String(sub ?? '').replace(/\s+/g, ' ').trim();
        if (!text) return '';
        text = text.replace(/^\d{1,4}\s*[-–:]\s*/, '').trim();
        if (!text) return '';
        text = text.replace(/\s*\/\s*/g, ' / ');
        const parts = text.split(/(\s+)/);
        let wordIdx = 0;
        return parts
            .map((part) => {
                if (!part || /^\s+$/.test(part) || part === '/') return part;
                const result = smartTitleToken(part, wordIdx === 0);
                wordIdx += 1;
                return result;
            })
            .join('')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function formatCurrency(price) {
        const num = Number(price);
        if (!Number.isFinite(num) || num <= 0) return 'Price Upon Request';
        return new Intl.NumberFormat('en-CA', {
            style: 'currency',
            currency: 'CAD',
            maximumFractionDigits: 0,
        }).format(num);
    }

    function formatShortPrice(price) {
        const num = Number(price);
        if (!Number.isFinite(num) || num <= 0) return 'TBD';
        if (num >= 1000000) {
            const m = num / 1000000;
            return `$${m >= 10 ? m.toFixed(1) : m.toFixed(2).replace(/\.?0+$/, '')}M`;
        }
        if (num >= 1000) return `$${Math.round(num / 1000)}K`;
        return `$${Math.round(num)}`;
    }

    function formatTimestamp(isoString) {
        if (!isoString) return null;
        const dt = new Date(isoString);
        if (Number.isNaN(dt.getTime())) return null;
        try {
            return new Intl.DateTimeFormat('en-CA', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                timeZoneName: 'short',
            }).format(dt);
        } catch (_) {
            return dt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
        }
    }

    function formatDateShort(isoString) {
        if (!isoString) return null;
        const dt = new Date(isoString);
        if (Number.isNaN(dt.getTime())) return null;
        try {
            return new Intl.DateTimeFormat('en-CA', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
            }).format(dt);
        } catch (_) {
            return dt.toISOString().slice(0, 10);
        }
    }

    // True Canadian semi-annual compounding mortgage payment formula
    function calcCanadianMonthlyPayment(price, downPct, annualRatePct, amortYears) {
        const p = Math.max(0, Number(price) || 0);
        const down = Math.max(0, Math.min(95, Number(downPct) || 0));
        const loan = p * (1 - down / 100);
        const n = Math.max(1, (Number(amortYears) || 25) * 12);
        const annual = Math.max(0, Number(annualRatePct) || 0) / 100;
        if (loan <= 0) return 0;
        if (annual <= 0) return loan / n;
        const monthlyRate = Math.pow(1 + annual / 2, 2 / 12) - 1;
        return (loan * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -n));
    }

    function getInquiryHref(listing) {
        const cleanAddr = formatCleanAddress(listing.address);
        const addrParts = [cleanAddr, listing.city, listing.province].filter(Boolean);
        const params = new URLSearchParams();
        if (listing.id) params.set('mls', String(listing.id));
        if (addrParts.length) params.set('address', addrParts.join(', '));
        return `../contact/?${params.toString()}`;
    }

    function getRealtorCaUrl(listing) {
        const fallback = listing.id
            ? `https://www.realtor.ca/map#ReferenceNumber=${encodeURIComponent(listing.id)}`
            : 'https://www.realtor.ca/';
        return safeHttpUrl(listing.url, fallback);
    }

    function getPrimaryPhoto(listing) {
        return safeHttpUrl(listing.photo, PLACEHOLDER_IMG);
    }

    function getListingPhotos(listing) {
        const list = Array.isArray(listing.photos) ? listing.photos : [];
        const cleaned = [];
        list.forEach((p) => {
            const safe = safeHttpUrl(p, '');
            if (safe && !cleaned.includes(safe)) cleaned.push(safe);
        });
        if (!cleaned.length) cleaned.push(getPrimaryPhoto(listing));
        return cleaned;
    }

    function isPreSyncState() {
        return !state.lastUpdatedUtc && state.allListings.length === 0;
    }

    function findListingByKey(key) {
        if (!key) return null;
        const k = String(key);
        const match = (item) => String(item.key || item.id) === k || String(item.id) === k;
        return state.allListings.find(match) || state.canadaListings.find(match) || null;
    }

    // -----------------------------------------------------------------------
    // Data Loading & Dropdown Hydration
    // -----------------------------------------------------------------------
    async function loadListings() {
        renderLoadingState();
        const hourlyBucket = Math.floor(Date.now() / (1000 * 60 * 60));
        try {
            const response = await fetch(`${DATA_URL}?v=${hourlyBucket}`, {
                headers: { Accept: 'application/json' },
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            state.lastUpdatedUtc = data.last_updated_utc || null;
            state.targetCities =
                Array.isArray(data.target_cities) && data.target_cities.length
                    ? data.target_cities
                    : FALLBACK_CITIES.slice();
            state.allListings = Array.isArray(data.listings) ? data.listings : [];
        } catch (_) {
            renderErrorState();
            return;
        }

        populateCityDropdown();
        populatePropertyTypeDropdown();
        applyQueryPreselection();
        updateLastUpdatedLabel();
        applyFilters(true);

        // Auto-open shared direct listing URL (?listing=<id>)
        const sharedId = (new URLSearchParams(window.location.search).get('listing') || '').trim();
        if (sharedId) {
            const found = findListingByKey(sharedId);
            if (found) openDetailByKey(found.key || found.id, 'none');
        }
    }

    // Ordered to match communities/ and #buyer-alerts cohesively
    const CORE_CITY_ORDER = [
        'Burlington', 'Oakville', 'Hamilton', 'Ancaster', 'Waterdown',
        'Stoney Creek', 'Dundas', 'Grimsby', 'Flamborough', 'Carlisle', 'Milton'
    ];
    const EXTENDED_LIVE_CITIES = {
        'Mississauga': [43.5890, -79.6441, 12],
        'Toronto': [43.6532, -79.3832, 12],
        'Niagara-on-the-Lake': [43.2557, -79.0717, 12],
        'St. Catharines': [43.1594, -79.2469, 12],
        'Niagara Falls': [43.0896, -79.0849, 12],
    };

    function populateCityDropdown() {
        if (!el.citySelect) return;
        const counts = new Map();
        state.targetCities.forEach((c) => counts.set(c, 0));
        state.allListings.forEach((item) => {
            const c = String(item.city || '').trim();
            if (c) counts.set(c, (counts.get(c) || 0) + 1);
        });
        const orderedCore = [
            ...CORE_CITY_ORDER.filter((c) => counts.has(c)),
            ...Array.from(counts.keys()).filter((c) => !CORE_CITY_ORDER.includes(c)).sort((a, b) => a.localeCompare(b)),
        ];
        const options = ['<option value="">All 11 Core Markets</option>'];
        options.push('<optgroup label="Halton &amp; Hamilton (Instant Local Feed)" class="text-slate-900 bg-white">');
        orderedCore.forEach((city) => {
            const cnt = counts.get(city) || 0;
            const label = state.allListings.length > 0 ? `${city} (${cnt})` : city;
            options.push(`<option value="${escapeHtml(city)}" class="text-slate-900 bg-white">${escapeHtml(label)}</option>`);
        });
        options.push('</optgroup>');
        options.push('<optgroup label="Extended Communities (Live Map Search)" class="text-slate-900 bg-white">');
        Object.keys(EXTENDED_LIVE_CITIES).forEach((city) => {
            options.push(`<option value="${escapeHtml(city)}" class="text-slate-900 bg-white">${escapeHtml(city)} (Live)</option>`);
        });
        options.push('</optgroup>');
        el.citySelect.innerHTML = options.join('');
    }

    function populatePropertyTypeDropdown() {
        if (!el.typeSelect) return;
        const types = new Set();
        state.allListings.forEach((item) => {
            const t = String(item.property_type || '').trim();
            if (t) types.add(t);
        });
        const base = ['<option value="">All Types</option>'];
        if (types.size === 0) {
            ['Single Family', 'Condo / Apartment', 'Townhouse', 'Semi-Detached', 'Vacant Land'].forEach((t) => {
                base.push(`<option value="${escapeHtml(t)}" class="text-slate-900 bg-white">${escapeHtml(t)}</option>`);
            });
        } else {
            Array.from(types)
                .sort((a, b) => a.localeCompare(b))
                .forEach((t) => {
                    base.push(`<option value="${escapeHtml(t)}" class="text-slate-900 bg-white">${escapeHtml(t)}</option>`);
                });
        }
        el.typeSelect.innerHTML = base.join('');
        // Default initial load to Single Family unless URL specifies type or a multi-MLS/keyword search
        const urlParamsInit = new URLSearchParams(window.location.search);
        const hasUrlTypeOrKw = urlParamsInit.has('type') || !!(urlParamsInit.get('keyword') || urlParamsInit.get('q') || '').trim();
        if (!state._didDefaultType && !hasUrlTypeOrKw && Array.from(el.typeSelect.options).some((o) => o.value === 'Single Family')) {
            el.typeSelect.value = 'Single Family';
            state._didDefaultType = true;
        } else {
            state._didDefaultType = true;
        }
        const mfType = document.getElementById('mls-mf-type');
        if (mfType) {
            mfType.innerHTML = base.join('');
            mfType.value = el.typeSelect.value || '';
        }
    }

    function applyQueryPreselection() {
        const params = new URLSearchParams(window.location.search);
        const queryKeyword = (params.get('keyword') || params.get('q') || '').trim();
        const queryCity = (params.get('city') || params.get('area') || '').trim();

        // Check if keyword or city matches one of the 5 extended live communities (e.g., Niagara Falls, Toronto)
        const liveMatchName = Object.keys(EXTENDED_LIVE_CITIES).find(
            (name) =>
                name.toLowerCase() === queryKeyword.toLowerCase() ||
                name.toLowerCase() === queryCity.toLowerCase()
        );
        if (liveMatchName && !params.get('listing') && window.location.hash !== '#buyer-alerts') {
            if (el.searchInput) el.searchInput.value = '';
            const [lat, lng, zoom] = EXTENDED_LIVE_CITIES[liveMatchName];
            const matchingPill = document.querySelector(`.mls-area-pill[data-quick-area="${liveMatchName}"]`);
            if (matchingPill) {
                matchingPill.classList.add('bg-brand-navy', 'text-white', 'border-brand-lime');
                matchingPill.classList.remove('bg-white', 'text-brand-navy', 'border-stone-200');
            }
            fetchCanadaByCenter(lat, lng, `${liveMatchName}, Ontario`, zoom);
            return;
        }

        if (queryKeyword && el.searchInput) {
            el.searchInput.value = queryKeyword;
        }
        // Hydrate full shareable filter criteria from URL params (Mini OneHome links!)
        const setSel = (node, val) => { if (node && val !== null && val !== undefined) node.value = val; };
        const setId = (id, val) => { const n = document.getElementById(id); if (n && val) n.value = val; };
        const setChk = (id, flag) => { const n = document.getElementById(id); if (n && flag === '1') n.checked = true; };
        if (params.get('price')) setSel(el.priceSelect, params.get('price'));
        if (params.get('beds')) setSel(el.bedsSelect, params.get('beds'));
        if (params.has('type')) setSel(el.typeSelect, params.get('type') || '');
        if (params.get('sort')) setSel(el.sortSelect, params.get('sort'));
        setId('mls-mf-baths', params.get('baths'));
        setId('mls-mf-sqft-min', params.get('sqftMin'));
        setId('mls-mf-sqft-max', params.get('sqftMax'));
        setId('mls-mf-days', params.get('days'));
        setId('mls-mf-style', params.get('style'));
        setId('mls-mf-condo-max', params.get('condoMax'));
        setId('mls-mf-tax-max', params.get('taxMax'));
        setId('mls-mf-year-min', params.get('yearMin'));
        setChk('mls-mf-garage', params.get('garage'));
        setChk('mls-mf-pool', params.get('pool'));
        setChk('mls-mf-fireplace', params.get('fireplace'));
        setChk('mls-mf-waterfront', params.get('waterfront'));
        setChk('mls-mf-basement', params.get('basement'));
        if (params.get('office') === 'casora') {
            state.officeOnly = true;
            const offPill = document.getElementById('mls-office-pill');
            if (offPill) {
                offPill.classList.add('bg-brand-navy', 'text-white', 'border-brand-lime', 'km-pill-glow');
                offPill.classList.remove('bg-[#f4f7ec]', 'text-brand-navy', 'border-brand-lime/70');
            }
        }
        if (typeof syncCoreFiltersToPanel === 'function') syncCoreFiltersToPanel();
        if (queryCity) {
            state.activeCityFilter = queryCity;
            if (el.searchInput) el.searchInput.value = '';
            syncAlertFormLocation(queryCity);
            const matchingPill = document.querySelector(`.mls-area-pill[data-quick-area="${queryCity}"]`);
            if (matchingPill) {
                matchingPill.classList.add('bg-brand-navy', 'text-white', 'border-brand-lime');
                matchingPill.classList.remove('bg-white', 'text-brand-navy', 'border-stone-200');
            }
        }
        if (queryCity && el.citySelect) {
            const target = Array.from(el.citySelect.options).find(
                (opt) => opt.value.toLowerCase() === queryCity.toLowerCase()
            );
            if (target) el.citySelect.value = target.value;
        }
        if ((params.get('view') || '').trim().toLowerCase() === 'map') {
            setView('map', false);
        }
        if (window.location.hash === '#buyer-alerts' && !params.get('listing')) {
            setTimeout(() => {
                document.getElementById('buyer-alerts')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 150);
        } else if ((queryKeyword || queryCity) && !params.get('listing')) {
            setTimeout(() => {
                document.getElementById('mls-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                // If keyword/city yields 0 matches in the 11 local markets, automatically search all of Canada live!
                if (queryKeyword && state.filteredListings.length === 0 && !/^[A-Z]?\d{6,}$/i.test(queryKeyword)) {
                    searchAnywhereInCanada(queryKeyword);
                }
            }, 220);
        }
    }

    function updateLastUpdatedLabel() {
        if (!el.statusBar) return;
        const formatted = formatTimestamp(state.lastUpdatedUtc);
        el.statusBar.textContent = formatted
            ? `Last Synced: ${formatted}`
            : 'Sync Status: Awaiting Initial CREA DDF® Run';
    }

    // -----------------------------------------------------------------------
    // Filtering & Sorting
    // -----------------------------------------------------------------------
    function applyFilters(resetPage = false) {
        if (resetPage) state.currentPage = 1;

        if (state.mode === 'canada') {
            applyCanadaFiltersAndRender(resetPage);
            return;
        }

        const keyword = (el.searchInput?.value || '').trim().toLowerCase();
        const city = ((state.activeCityFilter || '') || (el.citySelect?.value || '')).trim().toLowerCase();
        const priceRange = (el.priceSelect?.value || '').trim();
        const bedsFilter = parseBedsFilter(el.bedsSelect?.value);
        const propType = (el.typeSelect?.value || '').trim().toLowerCase();
        const sortBy = el.sortSelect?.value || 'newest';
        const mf = getMoreFilters();

        let minPrice = 0;
        let maxPrice = Infinity;
        if (priceRange) {
            const [lo, hi] = priceRange.split('-');
            minPrice = lo ? Number(lo) : 0;
            maxPrice = hi ? Number(hi) : Infinity;
        }

        const filtered = state.allListings.filter((item) => {
            if (state.officeOnly && !/casora/i.test(String(item.office || ''))) return false;
            if (city && String(item.city || '').trim().toLowerCase() !== city) return false;
            const price = Number(item.price) || 0;
            if (price < minPrice || price > maxPrice) return false;
            if (!matchesBedsFilter(item.beds, bedsFilter)) return false;
            if (propType && !String(item.property_type || '').toLowerCase().includes(propType)) return false;
            if (!matchesMoreFilters(item, mf)) return false;
            if (keyword) {
                const haystack = [
                    item.id,
                    item.address,
                    item.city,
                    item.subdivision,
                    formatCleanSubdivision(item.subdivision),
                    item.postal_code,
                    item.office,
                    item.property_type,
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                const isMultiComma = keyword.includes(',');
                const rawTokens = isMultiComma
                    ? keyword.split(',').map((t) => t.trim()).filter(Boolean)
                    : keyword.split(/\s+/).filter(Boolean);
                const allMlsTokens = rawTokens.length > 1 && rawTokens.every((t) => /^[a-z]?\d{6,}$/i.test(t));
                if (isMultiComma || allMlsTokens) {
                    if (!rawTokens.some((tok) => haystack.includes(tok))) return false;
                } else {
                    if (!haystack.includes(keyword)) return false;
                }
            }
            return true;
        });

        filtered.sort((a, b) => {
            if (sortBy === 'price-asc') return (Number(a.price) || 0) - (Number(b.price) || 0);
            if (sortBy === 'price-desc') return (Number(b.price) || 0) - (Number(a.price) || 0);
            return (Date.parse(b.modified || '') || 0) - (Date.parse(a.modified || '') || 0);
        });

        state.filteredListings = filtered;
        updateSummaryLabel();
        if (typeof syncCoreFiltersToPanel === 'function') syncCoreFiltersToPanel();

        if (state.view === 'map') renderMapMarkers();
        else renderGrid();
    }

    function updateSummaryLabel() {
        if (!el.resultsSummary) return;
        if (isPreSyncState()) {
            el.resultsSummary.textContent = 'Ready for first automated MLS® feed sync (11 markets configured)';
            return;
        }
        const total = state.filteredListings.length;
        const all = state.allListings.length;
        el.resultsSummary.textContent =
            total === all
                ? `${total.toLocaleString('en-CA')} properties found`
                : `Showing ${total.toLocaleString('en-CA')} of ${all.toLocaleString('en-CA')} properties`;
    }

    function resetFilters() {
        state.activeCityFilter = '';
        state.officeOnly = false;
        const offPill = document.getElementById('mls-office-pill');
        if (offPill) {
            offPill.classList.remove('bg-brand-navy', 'text-white', 'border-brand-lime', 'km-pill-glow');
            offPill.classList.add('bg-[#f4f7ec]', 'text-brand-navy', 'border-brand-lime/70');
        }
        if (el.searchInput) el.searchInput.value = '';
        if (el.citySelect) el.citySelect.value = '';
        if (el.priceSelect) el.priceSelect.value = '';
        if (el.bedsSelect) el.bedsSelect.value = '0';
        if (el.typeSelect) el.typeSelect.value = '';
        if (el.sortSelect) el.sortSelect.value = 'newest';
        document.querySelectorAll('.mls-area-pill').forEach((p) => {
            p.classList.remove('bg-brand-navy', 'text-white', 'border-brand-lime', 'km-pill-glow');
            p.classList.add('bg-white', 'text-brand-navy', 'border-stone-200');
        });
        ['mls-mf-baths', 'mls-mf-sqft-min', 'mls-mf-sqft-max', 'mls-mf-days', 'mls-mf-style', 'mls-mf-condo-max', 'mls-mf-tax-max', 'mls-mf-year-min'].forEach((id) => {
            const node = document.getElementById(id);
            if (node) node.value = '';
        });
        ['mls-mf-garage', 'mls-mf-pool', 'mls-mf-fireplace', 'mls-mf-waterfront', 'mls-mf-basement'].forEach((id) => {
            const node = document.getElementById(id);
            if (node) node.checked = false;
        });
        if (typeof updateMoreFiltersBadge === 'function') updateMoreFiltersBadge();
        if (state.mode === 'canada') {
            setMode('local');
            return;
        }
        applyFilters(true);
    }

    function setMode(nextMode, initialView = null) {
        const target = nextMode === 'canada' ? 'canada' : 'local';
        const modeChanged = state.mode !== target;
        if (!modeChanged && !initialView) return;
        state.mode = target;
        state.canadaLastBboxKey = '';

        const activeCls = ['bg-brand-navy', 'text-white'];
        const inactiveCls = ['text-brand-navy', 'hover:text-brand-lime'];
        const styleBtn = (btn, isActive) => {
            if (!btn) return;
            btn.setAttribute('aria-pressed', String(isActive));
            btn.classList.remove(...activeCls, ...inactiveCls);
            btn.classList.add(...(isActive ? activeCls : inactiveCls));
        };
        styleBtn(el.modeLocalBtn, target === 'local');
        styleBtn(el.modeCanadaBtn, target === 'canada');

        if (target === 'canada') {
            el.canadaJumpBar?.classList.remove('hidden');
            setView('map', false);
            ensureMapInitialized();
            if (state.map) {
                const [vLat, vLng, vZoom] = Array.isArray(initialView) ? initialView : [43.6532, -79.3832, 10];
                state.map.setView([vLat, vLng], vZoom);
                setTimeout(() => {
                    state.map.invalidateSize();
                    fetchCanadaViewportListings(true);
                }, 120);
            }
            if (el.statusBar) el.statusBar.textContent = 'Live Mode: All of Canada (via CREA DDF® Cloudflare Worker)';
        } else {
            el.canadaJumpBar?.classList.add('hidden');
            updateLastUpdatedLabel();
            applyFilters(true);
        }
    }

    function parseBedsFilter(raw) {
        const s = String(raw || '').trim();
        if (s.startsWith('exact:')) {
            const count = parseInt(s.slice(6), 10) || 0;
            return { exact: true, count };
        }
        return { exact: false, count: parseInt(s, 10) || 0 };
    }

    function matchesBedsFilter(itemBeds, bedsFilter) {
        if (!bedsFilter || bedsFilter.count <= 0) return true;
        const beds = Number(itemBeds);
        if (!Number.isFinite(beds)) return false;
        return bedsFilter.exact ? beds === bedsFilter.count : beds >= bedsFilter.count;
    }

    function applyCanadaFiltersAndRender(resetPage = false) {
        if (resetPage) state.currentPage = 1;
        const keyword = (el.searchInput?.value || '').trim().toLowerCase();
        const priceRange = (el.priceSelect?.value || '').trim();
        const bedsFilter = parseBedsFilter(el.bedsSelect?.value);
        const propType = (el.typeSelect?.value || '').trim().toLowerCase();
        const sortBy = el.sortSelect?.value || 'newest';
        const mf = getMoreFilters();

        let minPrice = 0;
        let maxPrice = Infinity;
        if (priceRange) {
            const [lo, hi] = priceRange.split('-');
            minPrice = lo ? Number(lo) : 0;
            maxPrice = hi ? Number(hi) : Infinity;
        }

        const filtered = state.canadaListings.filter((item) => {
            const price = Number(item.price) || 0;
            if (price < minPrice || price > maxPrice) return false;
            if (!matchesBedsFilter(item.beds, bedsFilter)) return false;
            if (propType && !String(item.property_type || '').toLowerCase().includes(propType)) return false;
            if (!matchesMoreFilters(item, mf)) return false;
            if (keyword) {
                const hay = [item.id, item.address, item.city, item.province, item.subdivision, item.office].filter(Boolean).join(' ').toLowerCase();
                if (!hay.includes(keyword)) return false;
            }
            return true;
        });

        filtered.sort((a, b) => {
            if (sortBy === 'price-asc') return (Number(a.price) || 0) - (Number(b.price) || 0);
            if (sortBy === 'price-desc') return (Number(b.price) || 0) - (Number(a.price) || 0);
            return (Date.parse(b.modified || '') || 0) - (Date.parse(a.modified || '') || 0);
        });

        state.filteredListings = filtered;
        if (el.resultsSummary) {
            el.resultsSummary.textContent = `${filtered.length.toLocaleString('en-CA')} live listings in view (All of Canada)`;
        }
        if (state.view === 'map') renderMapMarkers(true);
        else renderGrid();
    }

    async function fetchCanadaViewportListings(force = false) {
        if (state.mode !== 'canada' || !state.map) return;
        const bounds = state.map.getBounds();
        const zoom = state.map.getZoom();
        const s = bounds.getSouth().toFixed(4);
        const w = bounds.getWest().toFixed(4);
        const n = bounds.getNorth().toFixed(4);
        const e = bounds.getEast().toFixed(4);
        const priceRange = (el.priceSelect?.value || '').trim();
        const minBeds = parseBedsFilter(el.bedsSelect?.value).count;
        const key = `${s},${w},${n},${e}|${priceRange}|${minBeds}`;
        if (!force && key === state.canadaLastBboxKey) return;
        state.canadaLastBboxKey = key;

        if (zoom < 6) {
            if (el.mapBanner) el.mapBanner.textContent = 'All of Canada Live Mode — Zoom in (or click a city pill above) to load live MLS® listings for that region.';
            return;
        }

        const params = new URLSearchParams({ south: s, west: w, north: n, east: e, limit: '150' });
        if (priceRange) {
            const [lo, hi] = priceRange.split('-');
            if (lo) params.set('minPrice', lo);
            if (hi) params.set('maxPrice', hi);
        }
        if (minBeds > 0) params.set('minBeds', String(minBeds));

        state.canadaFetching = true;
        if (el.mapBanner) el.mapBanner.textContent = 'Searching live CREA DDF® listings across this map area...';

        try {
            const resp = await fetch(`${CANADA_WORKER_URL}/listings?${params.toString()}`, {
                headers: { Accept: 'application/json' },
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            const incoming = Array.isArray(data.listings) ? data.listings : [];
            state.canadaListings = incoming;
            state.canadaFetching = false;
            applyCanadaFiltersAndRender(true);
            if (el.mapBanner) {
                el.mapBanner.textContent = `All of Canada Live Map — Showing ${incoming.length} active MLS® listing${incoming.length === 1 ? '' : 's'} in this area. Pan or zoom anywhere in Canada!`;
            }
        } catch (_) {
            state.canadaFetching = false;
            if (el.mapBanner) el.mapBanner.textContent = 'Unable to reach live Canada search right now. Click "Refresh This Area" or switch back to Halton & Hamilton.';
        }
    }

    // -----------------------------------------------------------------------
    // View Switcher (Grid vs. Interactive Map)
    // -----------------------------------------------------------------------
    function setView(viewName, triggerRender = true) {
        state.view = viewName === 'map' ? 'map' : 'grid';
        const activeClasses = ['bg-brand-navy', 'text-white', 'border-brand-navy'];
        const inactiveClasses = ['bg-white', 'text-brand-navy', 'border-stone-300', 'hover:border-brand-navy'];

        if (el.viewGridBtn && el.viewMapBtn) {
            const setBtn = (btn, isActive) => {
                btn.setAttribute('aria-pressed', String(isActive));
                btn.classList.remove(...activeClasses, ...inactiveClasses);
                btn.classList.add(...(isActive ? activeClasses : inactiveClasses));
            };
            setBtn(el.viewGridBtn, state.view === 'grid');
            setBtn(el.viewMapBtn, state.view === 'map');
        }

        if (state.view === 'map') {
            el.gridContainer?.classList.add('hidden');
            el.pagination?.classList.add('hidden');
            el.mapWrapper?.classList.remove('hidden');
            ensureMapInitialized();
            if (state.map) setTimeout(() => state.map.invalidateSize(), 60);
            if (triggerRender) renderMapMarkers();
        } else {
            el.mapWrapper?.classList.add('hidden');
            el.gridContainer?.classList.remove('hidden');
            el.pagination?.classList.remove('hidden');
            if (triggerRender) renderGrid();
        }
    }

    // -----------------------------------------------------------------------
    // Ultra-Clean Rounded Luxury Listing Cards
    // -----------------------------------------------------------------------
    function renderLoadingState() {
        if (!el.gridContainer) return;
        el.gridContainer.innerHTML = `
            <div class="col-span-full rounded-xl bg-white border border-stone-200 p-12 text-center">
                <p class="text-xs font-semibold uppercase tracking-[0.22em] text-brand-lime mb-2">Loading Inventory</p>
                <p class="font-serif text-2xl font-light text-brand-navy">Fetching active MLS&reg; listings...</p>
            </div>
        `;
    }

    function renderErrorState() {
        if (!el.gridContainer) return;
        if (el.resultsSummary) el.resultsSummary.textContent = 'Live feed temporarily unavailable';
        el.gridContainer.innerHTML = `
            <div class="col-span-full rounded-xl bg-white border border-stone-200 p-10 md:p-14 text-center">
                <p class="text-xs font-semibold uppercase tracking-[0.24em] text-brand-lime mb-3">Feed Notice</p>
                <h3 class="font-serif text-3xl font-light text-brand-navy mb-4">Unable to Load Listing Data</h3>
                <p class="text-stone-500 text-sm font-light max-w-xl mx-auto mb-8">
                    Please refresh in a moment, browse Canada-wide listings directly on REALTOR.ca, or request custom alerts below.
                </p>
                <div class="flex flex-wrap justify-center gap-4">
                    <a href="#buyer-alerts" class="rounded-lg inline-flex items-center gap-2 bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-7 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] transition-colors">Get Private Alerts</a>
                    <a href="https://www.realtor.ca/" target="_blank" rel="noopener noreferrer" class="rounded-lg inline-flex items-center gap-2 border border-brand-navy text-brand-navy hover:bg-stone-50 px-7 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] transition-colors">Explore REALTOR.ca &rarr;</a>
                </div>
            </div>
        `;
    }

    function renderPreSyncState() {
        const citiesChips = state.targetCities
            .map((city) => `<span class="rounded-full border border-stone-200 bg-stone-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-navy">${escapeHtml(city)}</span>`)
            .join('');
        return `
            <div class="col-span-full rounded-xl bg-white border border-stone-200 border-t-4 border-t-brand-lime p-8 md:p-14 text-center shadow-sm">
                <span class="block text-brand-lime text-[11px] font-semibold uppercase tracking-[0.26em] mb-3">CREA DDF&reg; Integration Ready</span>
                <h3 class="font-serif text-3xl md:text-4xl font-light text-brand-navy mb-4">Live MLS&reg; Sync Awaiting First Workflow Run</h3>
                <p class="text-stone-500 text-sm md:text-base font-light max-w-2xl mx-auto leading-relaxed mb-7">
                    Your automated twice-daily CREA DDF&reg; listing feed is wired for all 11 local Ontario markets.
                </p>
                <div class="flex flex-wrap justify-center gap-2 max-w-3xl mx-auto mb-9">${citiesChips}</div>
                <a href="#buyer-alerts" class="rounded-lg inline-flex items-center gap-2 bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-8 py-4 text-xs font-semibold uppercase tracking-[0.2em] transition-all duration-300">Get Private Area Alerts</a>
            </div>
        `;
    }

    function syncAlertFormLocation(cityName) {
        const clean = String(cityName || '').trim();
        if (!clean) return;
        const boxes = Array.from(document.querySelectorAll('input[name="markets[]"]'));
        const otherInput = document.getElementById('alert-other-city');
        const match = boxes.find((b) => b.value.toLowerCase() === clean.toLowerCase());
        boxes.forEach((b) => { b.checked = false; });
        if (match) {
            match.checked = true;
            if (otherInput) {
                otherInput.value = '';
                otherInput.classList.remove('border-brand-lime', 'ring-1', 'ring-brand-lime');
            }
        } else if (otherInput) {
            otherInput.value = clean;
            otherInput.classList.add('border-brand-lime', 'ring-1', 'ring-brand-lime');
        }
    }

    async function fetchCanadaByCenter(lat, lng, label, zoom = 12) {
        state.mode = 'canada';
        state.canadaListings = [];
        state.canadaLastBboxKey = '';
        state.canadaPendingCenter = [lat, lng, zoom];
        el.canadaJumpBar?.classList.remove('hidden');
        syncAlertFormLocation(label);
        setView('grid', false);

        const latPad = 0.12;
        const lngPad = 0.18;
        const s = (lat - latPad).toFixed(4);
        const n = (lat + latPad).toFixed(4);
        const w = (lng - lngPad).toFixed(4);
        const e = (lng + lngPad).toFixed(4);
        const params = new URLSearchParams({ south: s, west: w, north: n, east: e, limit: '150' });
        const priceRange = (el.priceSelect?.value || '').trim();
        const minBeds = parseInt(el.bedsSelect?.value || '0', 10) || 0;
        if (priceRange) {
            const [lo, hi] = priceRange.split('-');
            if (lo) params.set('minPrice', lo);
            if (hi) params.set('maxPrice', hi);
        }
        if (minBeds > 0) params.set('minBeds', String(minBeds));

        if (el.statusBar) el.statusBar.textContent = `Searching live MLS® listings near ${label}...`;
        if (el.gridContainer) {
            el.gridContainer.innerHTML = `<div class="col-span-full rounded-xl bg-white border border-stone-200 p-12 text-center text-stone-500 text-sm font-light">Loading live MLS&reg; listings near <strong class="text-brand-navy font-medium">${escapeHtml(label)}</strong>&hellip;</div>`;
        }

        try {
            const resp = await fetch(`${CANADA_WORKER_URL}/listings?${params.toString()}`, {
                headers: { Accept: 'application/json' },
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            state.canadaListings = Array.isArray(data.listings) ? data.listings : [];
            if (state.map) state.map.setView([lat, lng], zoom);
            applyCanadaFiltersAndRender(true);
            if (el.statusBar) el.statusBar.textContent = `Live Mode: Active MLS® listings near ${label} (via CREA DDF®)`;
            document.getElementById('mls-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (err) {
            console.error('[fetchCanadaByCenter]', err);
            if (el.statusBar) el.statusBar.textContent = `Unable to load live listings near ${label} right now.`;
            if (el.gridContainer) el.gridContainer.innerHTML = renderNoMatchesState();
        }
    }

    async function searchAnywhereInCanada(rawQuery) {
        const query = String(rawQuery || '').trim();
        if (!query || query.length < 2) return;

        // Clear local city dropdown so it doesn't fight Canada-wide search
        if (el.citySelect) el.citySelect.value = '';
        if (el.statusBar) el.statusBar.textContent = `Searching Canada for "${query}"...`;
        if (el.mapBanner) el.mapBanner.textContent = `Locating "${query}" across Canada...`;

        try {
            // Silently default to Ontario unless user specified another Canadian province/territory
            const hasProvince = /(?:^|[\s,])(?:on|ontario|bc|british columbia|ab|alberta|sk|saskatchewan|mb|manitoba|qc|quebec|québec|nb|new brunswick|ns|nova scotia|pe|pei|prince edward island|nl|newfoundland|labrador|yt|yukon|nt|nwt|northwest territories|nu|nunavut)\.?(?:$|[\s,])/i.test(query);
            const geoQuery = hasProvince ? query : `${query}, Ontario`;
            const geoUrl = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=ca&limit=1&q=${encodeURIComponent(geoQuery)}`;
            const resp = await fetch(geoUrl, { headers: { Accept: 'application/json' } });
            if (!resp.ok) throw new Error(`Geocoder HTTP ${resp.status}`);
            const results = await resp.json();
            if (!Array.isArray(results) || results.length === 0) {
                if (el.statusBar) el.statusBar.textContent = `Could not locate "${query}" in Canada. Try adding the province (e.g., "Kamloops, BC" or "Tweed, ON").`;
                if (el.mapBanner) el.mapBanner.textContent = `No Canadian location found for "${query}". Try "City, ON" or zoom the map manually.`;
                return;
            }
            const place = results[0];
            const lat = Number(place.lat);
            const lng = Number(place.lon);
            const parts = String(place.display_name || query).split(',').map((s) => s.trim()).filter(Boolean);
            const label = parts.length >= 2 ? `${parts[0]}, ${parts[parts.length - 2] === 'Canada' ? parts[parts.length - 3] || parts[1] : parts[1]}` : (parts[0] || query);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('Invalid coordinates');

            if (el.searchInput) el.searchInput.value = '';
            fetchCanadaByCenter(lat, lng, label, 12);
        } catch (err) {
            console.error('[searchAnywhereInCanada]', err);
            if (el.statusBar) el.statusBar.textContent = `Unable to search "${query}" right now — try switching to Interactive Map View.`;
        }
    }

    function renderNoMatchesState() {
        const currentQuery = (el.searchInput?.value || '').trim();
        const canadaBtn = currentQuery.length >= 2
            ? `<button type="button" data-action="search-canada-live" data-query="${escapeHtml(currentQuery)}" class="rounded-lg inline-flex items-center gap-2 bg-brand-lime hover:bg-brand-limeHover text-brand-navy px-8 py-3.5 text-xs font-bold uppercase tracking-[0.2em] transition-colors cursor-pointer">
                    Search All of Canada Live for &ldquo;${escapeHtml(currentQuery)}&rdquo; &rarr;
                </button>`
            : '';
        return `
            <div class="col-span-full rounded-xl bg-white border border-stone-200 p-10 md:p-14 text-center">
                <p class="text-xs font-semibold uppercase tracking-[0.22em] text-brand-lime mb-2">Outside 16 Core Markets?</p>
                <h3 class="font-serif text-3xl font-light text-brand-navy mb-3">No Matches in the Local Feed</h3>
                <p class="text-stone-500 text-sm font-light max-w-lg mx-auto mb-7">
                    ${currentQuery ? `We didn&rsquo;t find &ldquo;${escapeHtml(currentQuery)}&rdquo; in the 11 core Halton &amp; Hamilton markets—search live across all of Canada instead!` : 'Try widening your price range, lowering the minimum bedrooms, or clearing filters to view all active listings.'}
                </p>
                <div class="flex flex-wrap items-center justify-center gap-3">
                    ${canadaBtn}
                    <button type="button" data-action="reset-filters" class="rounded-lg inline-flex items-center gap-2 bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-8 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] transition-colors cursor-pointer">
                        Reset All Filters
                    </button>
                </div>
            </div>
        `;
    }

    function buildCardHtml(listing) {
        const photoUrl = getPrimaryPhoto(listing);
        const office = listing.office || 'MLS® Participating Brokerage';
        const cleanAddr = formatCleanAddress(listing.address);
        const cleanSub = formatCleanSubdivision(listing.subdivision);
        const locationLabel = [cleanSub, listing.city ? `${listing.city}, ON` : 'Ontario'].filter(Boolean).join(' · ');
        const keyAttr = escapeHtml(listing.key || listing.id || '');

        const iconBed = '<svg class="w-3.5 h-3.5 text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/></svg>';
        const iconBath = '<svg class="w-3.5 h-3.5 text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6 6.5 3.5a1.5 1.5 0 0 0-1-.5C4.683 3 4 3.683 4 4.5V17a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><line x1="10" x2="8" y1="5" y2="7"/><line x1="2" x2="22" y1="12" y2="12"/><line x1="7" x2="7" y1="19" y2="21"/><line x1="17" x2="17" y1="19" y2="21"/></svg>';
        const iconSqft = '<svg class="w-3.5 h-3.5 text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>';
        const iconHome = '<svg class="w-3.5 h-3.5 text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>';

        const specItems = [];
        if (listing.beds != null) specItems.push(`<span class="inline-flex items-center gap-1.5">${iconBed}<span>${escapeHtml(listing.beds)} Bd</span></span>`);
        if (listing.baths != null) specItems.push(`<span class="inline-flex items-center gap-1.5">${iconBath}<span>${escapeHtml(listing.baths)} Ba</span></span>`);
        if (listing.sqft) specItems.push(`<span class="inline-flex items-center gap-1.5">${iconSqft}<span>${escapeHtml(Number(listing.sqft).toLocaleString('en-CA'))} Sq Ft</span></span>`);
        if (listing.property_type) specItems.push(`<span class="inline-flex items-center gap-1.5 text-stone-500">${iconHome}<span class="truncate max-w-[115px]">${escapeHtml(listing.property_type)}</span></span>`);

        return `
            <article
                data-action="open-detail"
                data-listing-key="${keyAttr}"
                role="button"
                tabindex="0"
                aria-label="View details for ${escapeHtml(cleanAddr)} — ${escapeHtml(formatCurrency(listing.price))}"
                class="rounded-xl overflow-hidden bg-white border border-stone-200/80 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 flex flex-col group cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-lime"
            >
                <!-- Native 3:2 landscape photo; top-left REALTOR® watermark remains uncovered -->
                <div class="relative w-full aspect-[3/2] bg-brand-navyDeep overflow-hidden">
                    <img
                        src="${escapeHtml(photoUrl)}"
                        alt="${escapeHtml(cleanAddr)}"
                        loading="lazy"
                        class="w-full h-full object-cover object-center transition-transform duration-700 group-hover:scale-105"
                    />
                    <div class="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent pointer-events-none"></div>
                    <div class="absolute top-0 right-0 flex items-center">
                        <button
                            type="button"
                            data-action="toggle-save"
                            data-listing-key="${keyAttr}"
                            aria-label="${isListingSaved(listing.key || listing.id) ? 'Remove from saved homes' : 'Save home'}"
                            aria-pressed="${isListingSaved(listing.key || listing.id) ? 'true' : 'false'}"
                            class="w-9 h-8 flex items-center justify-center bg-black/55 hover:bg-black/75 backdrop-blur-sm text-base transition-colors cursor-pointer ${isListingSaved(listing.key || listing.id) ? 'text-rose-400' : 'text-white/90 hover:text-rose-300'}"
                        >${isListingSaved(listing.key || listing.id) ? '&#9829;' : '&#9825;'}</button>
                        <span class="bg-brand-lime text-brand-navy text-[10px] font-bold uppercase tracking-[0.2em] px-3.5 py-1.5 shadow">
                            For Sale
                        </span>
                    </div>
                    <span class="absolute bottom-3 left-3 rounded-r-md bg-brand-navy/95 backdrop-blur-sm text-white border-l-2 border-brand-lime px-3.5 py-1.5 text-base font-semibold tracking-tight shadow-lg">
                        ${escapeHtml(formatCurrency(listing.price))}
                    </span>
                    ${listing.id ? `<span class="absolute bottom-3 right-3 rounded bg-black/55 backdrop-blur-sm text-white/90 text-[10px] font-medium tracking-[0.1em] px-2 py-0.5 opacity-85 group-hover:opacity-100 transition-opacity">MLS&reg; ${escapeHtml(listing.id)}</span>` : ''}
                </div>

                <!-- Clean Uncluttered Editorial Card Body -->
                <div class="p-5 flex flex-col flex-1">
                    <h3 class="font-serif text-lg font-medium text-brand-navy group-hover:text-brand-lime transition-colors leading-snug mb-1 line-clamp-1" title="${escapeHtml(cleanAddr)}">
                        ${escapeHtml(cleanAddr)}
                    </h3>
                    <p class="text-xs text-stone-500 font-light tracking-wide mb-3.5 truncate" title="${escapeHtml(locationLabel)}">
                        ${escapeHtml(locationLabel)}
                    </p>

                    ${specItems.length ? `<div class="border-t border-stone-100 pt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-slate-600">${specItems.join('')}</div>` : ''}

                    <!-- Whisper-subtle Ontario RECO/CREA brokerage attribution -->
                    <p class="mt-auto pt-2.5 mt-3 border-t border-stone-100 text-[10px] text-stone-400/90 font-light truncate" title="Listing Brokerage: ${escapeHtml(office)}">
                        ${escapeHtml(office)}
                    </p>
                </div>
            </article>
        `;
    }

    function renderGrid() {
        if (!el.gridContainer) return;
        if (isPreSyncState()) {
            el.gridContainer.innerHTML = renderPreSyncState();
            if (el.pagination) el.pagination.innerHTML = '';
            return;
        }
        if (state.filteredListings.length === 0) {
            el.gridContainer.innerHTML = renderNoMatchesState();
            if (el.pagination) el.pagination.innerHTML = '';
            return;
        }
        const totalPages = Math.max(1, Math.ceil(state.filteredListings.length / PAGE_SIZE));
        if (state.currentPage > totalPages) state.currentPage = totalPages;
        const start = (state.currentPage - 1) * PAGE_SIZE;
        el.gridContainer.innerHTML = state.filteredListings.slice(start, start + PAGE_SIZE).map(buildCardHtml).join('');
        renderPagination(totalPages);
    }

    function renderPagination(totalPages) {
        if (!el.pagination) return;
        if (totalPages <= 1) {
            el.pagination.innerHTML = '';
            return;
        }
        const cur = state.currentPage;
        const buttons = [];
        const makeBtn = (label, page, disabled, active) => {
            if (disabled) {
                return `<button type="button" disabled class="rounded-lg px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] border border-stone-200 text-stone-300 cursor-not-allowed">${label}</button>`;
            }
            const cls = active
                ? 'bg-brand-navy text-white border-brand-navy'
                : 'bg-white text-brand-navy border-stone-300 hover:border-brand-navy';
            return `<button type="button" data-action="goto-page" data-page="${page}" class="rounded-lg px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] border ${cls} transition-colors cursor-pointer">${label}</button>`;
        };
        buttons.push(makeBtn('&larr; Prev', cur - 1, cur === 1, false));
        const pagesToShow = new Set([1, totalPages, cur - 1, cur, cur + 1]);
        let prev = 0;
        Array.from(pagesToShow)
            .filter((p) => p >= 1 && p <= totalPages)
            .sort((a, b) => a - b)
            .forEach((p) => {
                if (prev && p - prev > 1) buttons.push('<span class="px-2 text-stone-400 text-xs">&hellip;</span>');
                buttons.push(makeBtn(String(p), p, false, p === cur));
                prev = p;
            });
        buttons.push(makeBtn('Next &rarr;', cur + 1, cur === totalPages, false));
        el.pagination.innerHTML = buttons.join('');
    }

    // -----------------------------------------------------------------------
    // Interactive Leaflet Map View
    // -----------------------------------------------------------------------
    function ensureMapInitialized() {
        if (state.map || !el.mapCanvas || typeof window.L === 'undefined') return;
        const map = window.L.map(el.mapCanvas, {
            center: DEFAULT_CENTER,
            zoom: DEFAULT_ZOOM,
            scrollWheelZoom: true,
        });
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
        }).addTo(map);
        if (typeof window.L.markerClusterGroup === 'function') {
            state.clusterGroup = window.L.markerClusterGroup({
                maxClusterRadius: 48,
                showCoverageOnHover: false,
                iconCreateFunction: (cluster) =>
                    window.L.divIcon({
                        html: `<div class="mls-cluster-icon"><span>${cluster.getChildCount()}</span></div>`,
                        className: 'mls-cluster-wrapper',
                        iconSize: [42, 42],
                    }),
            });
            map.addLayer(state.clusterGroup);
        } else {
            state.clusterGroup = window.L.layerGroup().addTo(map);
        }
        state.map = map;
        map.on('moveend', () => {
            if (state.mode !== 'canada') return;
            clearTimeout(state.canadaFetchTimer);
            state.canadaFetchTimer = setTimeout(() => fetchCanadaViewportListings(false), 450);
        });
    }

    function buildPopupHtml(listing) {
        const photoUrl = getPrimaryPhoto(listing);
        const realtorUrl = getRealtorCaUrl(listing);
        const inquiryHref = getInquiryHref(listing);
        const office = listing.office || 'MLS® Participating Brokerage';
        const cleanAddr = formatCleanAddress(listing.address);
        const keyAttr = escapeHtml(listing.key || listing.id || '');
        const specs = [];
        if (listing.beds != null) specs.push(`${listing.beds} Bd`);
        if (listing.baths != null) specs.push(`${listing.baths} Ba`);

        return `
            <div class="mls-popup-card">
                <div class="relative w-full aspect-[4/3] bg-brand-navyDeep rounded-lg overflow-hidden mb-2.5">
                    <img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(cleanAddr)}" class="w-full h-full object-contain" />
                </div>
                <p class="font-serif text-lg font-medium text-brand-navy leading-tight m-0">${escapeHtml(formatCurrency(listing.price))}</p>
                <p class="text-xs font-medium text-slate-800 leading-snug mt-0.5 mb-1">${escapeHtml(cleanAddr)}${listing.city ? `, ${escapeHtml(listing.city)}` : ''}</p>
                ${specs.length ? `<p class="text-[11px] text-stone-500 mb-2">${escapeHtml(specs.join(' · '))}${listing.id ? ` &middot; MLS&reg; ${escapeHtml(listing.id)}` : ''}</p>` : ''}
                <div class="flex items-center justify-between gap-2 pt-2 border-t border-stone-200 mb-2.5">
                    <div class="min-w-0">
                        <span class="block text-[9px] font-semibold uppercase tracking-wider text-stone-400">Listed by</span>
                        <span class="block text-[10px] font-medium text-brand-navy leading-tight">${escapeHtml(office)}</span>
                    </div>
                    <a href="${escapeHtml(realtorUrl)}" target="_blank" rel="noopener noreferrer" class="flex-shrink-0 block w-[90px] h-[90px] min-w-[90px] aspect-square" aria-label="Powered by REALTOR.ca®">
                        <img src="${BADGE_URL}" alt="Powered by REALTOR.ca®" width="90" height="90" class="w-[90px] h-[90px] aspect-square object-contain" />
                    </a>
                </div>
                <div class="flex gap-1.5">
                    <button type="button" data-action="open-detail" data-listing-key="${keyAttr}" class="flex-1 rounded-md bg-white border border-brand-navy text-brand-navy px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider cursor-pointer hover:bg-stone-50">
                        Details
                    </button>
                    <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${keyAttr}" class="flex-1 rounded-md bg-brand-navy text-white text-center px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider hover:bg-brand-lime hover:text-brand-navy">
                        Showing
                    </a>
                </div>
            </div>
        `;
    }

    function renderMapMarkers(skipFitBounds = false) {
        ensureMapInitialized();
        if (!state.map || !state.clusterGroup) return;
        state.clusterGroup.clearLayers();
        const totalMatching = state.filteredListings.length;
        const mappable = state.filteredListings.filter((item) => {
            const lat = Number(item.lat);
            const lng = Number(item.lng);
            return Number.isFinite(lat) && Number.isFinite(lng) && lat > 40 && lat < 85 && lng < -50 && lng > -145;
        });
        if (el.mapBanner && !skipFitBounds) {
            el.mapBanner.textContent = isPreSyncState()
                ? 'Interactive map is ready and centered on Burlington & Hamilton.'
                : `Showing ${mappable.length.toLocaleString('en-CA')} mapped listing${mappable.length === 1 ? '' : 's'} out of ${totalMatching.toLocaleString('en-CA')} matching propert${totalMatching === 1 ? 'y' : 'ies'}.`;
        }
        if (mappable.length === 0) {
            if (!skipFitBounds) state.map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
            return;
        }
        const bounds = [];
        mappable.forEach((listing) => {
            const lat = Number(listing.lat);
            const lng = Number(listing.lng);
            bounds.push([lat, lng]);
            const marker = window.L.marker([lat, lng], {
                icon: window.L.divIcon({
                    className: 'mls-price-pin-wrapper',
                    html: `<div class="mls-price-pin">${escapeHtml(formatShortPrice(listing.price))}</div>`,
                    iconSize: [null, null],
                    iconAnchor: [32, 16],
                    popupAnchor: [0, -14],
                }),
            });
            marker.bindPopup(() => buildPopupHtml(listing), {
                maxWidth: 310,
                minWidth: 260,
                className: 'mls-leaflet-popup',
            });
            state.clusterGroup.addLayer(marker);
        });
        if (!skipFitBounds) {
            if (bounds.length === 1) state.map.setView(bounds[0], 14);
            else state.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
        }
    }

    // -----------------------------------------------------------------------
    // In-Page Property Detail View (#mls-detail-view — Header Stays Visible!)
    // -----------------------------------------------------------------------
    function destroyDetailMap() {
        if (state.detailMap) {
            try {
                state.detailMap.remove();
            } catch (_) {
                // Ignore
            }
            state.detailMap = null;
        }
    }

    function initDetailMap(listing) {
        destroyDetailMap();
        const container = document.getElementById('mls-detail-map');
        if (!container || typeof window.L === 'undefined') return;
        const lat = Number(listing.lat);
        const lng = Number(listing.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat <= 40 || lat >= 85 || lng >= -50 || lng <= -145) return;

        const map = window.L.map(container, { center: [lat, lng], zoom: 15, scrollWheelZoom: false });
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors',
        }).addTo(map);
        const fullAddrText = [listing.address, listing.city, listing.province || 'ON', listing.postal_code].filter(Boolean).join(', ');
        const mapSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddrText || `${listing.city || ''}, ON`)}`;
        const popupThumb = listing.photo ? `<img src="${escapeHtml(listing.photo)}" alt="" style="width:100%;height:110px;object-fit:cover;border-radius:8px;margin-bottom:8px;" />` : '';
        const popupHtml = `
            <div style="min-width:210px;font-family:Inter,system-ui,sans-serif;">
                ${popupThumb}
                <div style="font-family:'Playfair Display',Georgia,serif;font-size:18px;color:#002A5C;font-weight:500;">${escapeHtml(formatCurrency(listing.price))}</div>
                <div style="font-size:12px;color:#1e293b;font-weight:600;margin-top:2px;">${escapeHtml(listing.address || fullAddrText)}</div>
                <div style="font-size:11px;color:#64748b;margin-top:2px;">${escapeHtml([listing.city, listing.province || 'ON'].filter(Boolean).join(', '))}</div>
                <a href="${escapeHtml(mapSearchUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#002A5C;text-decoration:underline;">Open in Google Maps &#8599;</a>
            </div>
        `;
        window.L.marker([lat, lng], {
            zIndexOffset: 1000,
            icon: window.L.divIcon({
                className: 'mls-price-pin-wrapper',
                html: `<div class="mls-price-pin" style="background:#A4C214;color:#002A5C;border-color:#002A5C;cursor:pointer;" title="This Listing">${escapeHtml(formatShortPrice(listing.price))}</div>`,
                iconSize: [null, null],
                iconAnchor: [32, 16],
            }),
        }).addTo(map).bindPopup(popupHtml, { maxWidth: 260, closeButton: true });

        // Add up to 25 nearby active listings for true neighbourhood price context
        const pool = state.mode === 'canada' && state.canadaListings.length ? state.canadaListings : state.allListings;
        const targetId = String(listing.id || '');
        const nearby = pool
            .filter((x) => {
                if (String(x.id || '') === targetId) return false;
                const xLat = Number(x.lat);
                const xLng = Number(x.lng);
                if (!Number.isFinite(xLat) || !Number.isFinite(xLng)) return false;
                const dLat = Math.abs(xLat - lat);
                const dLng = Math.abs(xLng - lng);
                return dLat <= 0.035 && dLng <= 0.05;
            })
            .sort((a, b) => (Math.hypot(a.lat - lat, a.lng - lng)) - (Math.hypot(b.lat - lat, b.lng - lng)))
            .slice(0, 25);

        nearby.forEach((sim) => {
            const sLat = Number(sim.lat);
            const sLng = Number(sim.lng);
            const sKey = escapeHtml(sim.key || sim.id);
            const sThumb = sim.photo ? `<img src="${escapeHtml(sim.photo)}" alt="" style="width:100%;height:96px;object-fit:cover;border-radius:6px;margin-bottom:6px;" />` : '';
            const sPopup = `
                <div style="min-width:190px;font-family:Inter,system-ui,sans-serif;">
                    ${sThumb}
                    <div style="font-family:'Playfair Display',Georgia,serif;font-size:16px;color:#002A5C;font-weight:500;">${escapeHtml(formatCurrency(sim.price))}</div>
                    <div style="font-size:11px;color:#1e293b;font-weight:600;margin-top:2px;">${escapeHtml(sim.address || '')}</div>
                    <button type="button" data-action="open-detail" data-listing-key="${sKey}" style="margin-top:6px;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#002A5C;text-decoration:underline;background:none;border:0;padding:0;cursor:pointer;">View Listing &rarr;</button>
                </div>
            `;
            window.L.marker([sLat, sLng], {
                icon: window.L.divIcon({
                    className: 'mls-price-pin-wrapper',
                    html: `<div class="mls-price-pin" style="cursor:pointer;opacity:0.92;" title="${escapeHtml(sim.address || '')}">${escapeHtml(formatShortPrice(sim.price))}</div>`,
                    iconSize: [null, null],
                    iconAnchor: [28, 14],
                }),
            }).addTo(map).bindPopup(sPopup, { maxWidth: 230, closeButton: true });
        });

        state.detailMap = map;
        setTimeout(() => map.invalidateSize(), 150);
    }

    function getSimilarListings(listing) {
        const targetCity = String(listing.city || '').toLowerCase();
        const targetPrice = Number(listing.price) || 0;
        const selfKey = String(listing.key || listing.id || '');
        const sameCity = state.allListings.filter(
            (item) => String(item.key || item.id || '') !== selfKey && String(item.city || '').toLowerCase() === targetCity
        );
        const pool = sameCity.length >= 2
            ? sameCity
            : state.allListings.filter((item) => String(item.key || item.id || '') !== selfKey);
        return pool
            .slice()
            .sort((a, b) => Math.abs((Number(a.price) || 0) - targetPrice) - Math.abs((Number(b.price) || 0) - targetPrice))
            .slice(0, 4);
    }

    function openDetailByKey(key, historyMode = 'push') {
        const found = findListingByKey(key);
        if (!found || !el.detailView || !el.browseView) return;

        if (!state.activeListing) {
            state.savedScrollY = window.scrollY;
        }
        state.activeListing = found;
        state.activePhotoIndex = 0;
        state.calcDownPct = 20;
        state.calcRatePct = 4.79;
        state.calcAmortYears = 25;

        renderDetailView();
        el.browseView.classList.add('hidden');
        el.detailView.classList.remove('hidden');

        if (historyMode !== 'none' && found.id) {
            try {
                const url = new URL(window.location.href);
                url.searchParams.set('listing', String(found.id));
                const full = url.pathname + url.search;
                if (historyMode === 'push') window.history.pushState({ listingKey: found.key || found.id }, '', full);
                else window.history.replaceState({ listingKey: found.key || found.id }, '', full);
            } catch (_) {
                // Ignore
            }
        }

        window.scrollTo({ top: 0, behavior: 'auto' });
        const tabGoogle = document.getElementById('mls-dmap-tab-google');
        const tabNearby = document.getElementById('mls-dmap-tab-nearby');
        const googleWrap = document.getElementById('mls-detail-google-wrap');
        const nearbyWrap = document.getElementById('mls-detail-nearby-wrap');
        tabGoogle?.addEventListener('click', () => {
            tabGoogle.className = 'rounded-lg bg-brand-navy text-white px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] cursor-pointer';
            if (tabNearby) tabNearby.className = 'rounded-lg bg-white border border-stone-300 hover:border-brand-navy text-brand-navy px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer';
            googleWrap?.classList.remove('hidden');
            nearbyWrap?.classList.add('hidden');
        });
        tabNearby?.addEventListener('click', () => {
            tabNearby.className = 'rounded-lg bg-brand-navy text-white px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] cursor-pointer';
            if (tabGoogle) tabGoogle.className = 'rounded-lg bg-white border border-stone-300 hover:border-brand-navy text-brand-navy px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer';
            googleWrap?.classList.add('hidden');
            nearbyWrap?.classList.remove('hidden');
            if (!state.detailMap) initDetailMap(found);
            else setTimeout(() => state.detailMap.invalidateSize(), 100);
        });
    }

    function closeDetailView(fromPopState = false) {
        if (!el.detailView || !el.browseView) return;
        destroyDetailMap();
        closeLightbox();
        state.activeListing = null;
        el.detailView.classList.add('hidden');
        el.detailView.innerHTML = '';
        el.browseView.classList.remove('hidden');

        if (!fromPopState) {
            try {
                const url = new URL(window.location.href);
                if (url.searchParams.has('listing')) {
                    url.searchParams.delete('listing');
                    window.history.pushState({}, '', url.pathname + url.search + url.hash);
                }
            } catch (_) {
                // Ignore
            }
        }

        if (state.view === 'map' && state.map) {
            setTimeout(() => state.map.invalidateSize(), 60);
        }
        window.scrollTo({ top: state.savedScrollY || 0, behavior: 'auto' });
    }

    function syncActivePhotoUI() {
        if (!state.activeListing) return;
        const photos = getListingPhotos(state.activeListing);
        const url = photos[state.activePhotoIndex] || PLACEHOLDER_IMG;
        const counterText = `${state.activePhotoIndex + 1} / ${photos.length}`;

        const mainImg = document.getElementById('mls-detail-photo');
        const counter = document.getElementById('mls-detail-photo-counter');
        if (mainImg) mainImg.src = url;
        if (counter) counter.textContent = counterText;

        document.querySelectorAll('[data-action="detail-thumb"]').forEach((btn) => {
            const idx = parseInt(btn.getAttribute('data-photo-index') || '-1', 10);
            if (idx === state.activePhotoIndex) {
                btn.classList.add('ring-2', 'ring-brand-lime', 'opacity-100');
                btn.classList.remove('opacity-60');
                btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
            } else {
                btn.classList.remove('ring-2', 'ring-brand-lime', 'opacity-100');
                btn.classList.add('opacity-60');
            }
        });

        if (state.lightboxOpen && el.lightboxPhoto && el.lightboxCounter) {
            el.lightboxPhoto.src = url;
            el.lightboxCounter.textContent = counterText;
        }
    }

    function stepActivePhoto(delta) {
        if (!state.activeListing) return;
        const photos = getListingPhotos(state.activeListing);
        if (photos.length <= 1) return;
        state.activePhotoIndex = (state.activePhotoIndex + delta + photos.length) % photos.length;
        syncActivePhotoUI();
    }

    function openLightbox() {
        if (!state.activeListing || !el.lightbox) return;
        const photos = getListingPhotos(state.activeListing);
        state.lightboxOpen = true;
        if (el.lightboxPhoto) el.lightboxPhoto.src = photos[state.activePhotoIndex] || PLACEHOLDER_IMG;
        if (el.lightboxCounter) el.lightboxCounter.textContent = `${state.activePhotoIndex + 1} / ${photos.length}`;
        const showNav = photos.length > 1;
        el.lightboxPrev?.classList.toggle('hidden', !showNav);
        el.lightboxNext?.classList.toggle('hidden', !showNav);
        el.lightbox.classList.remove('hidden');
    }

    function closeLightbox() {
        state.lightboxOpen = false;
        el.lightbox?.classList.add('hidden');
    }

    function getDaysOnMarketDays(rawDate) {
        if (!rawDate) return null;
        const dt = new Date(rawDate);
        if (Number.isNaN(dt.getTime())) return null;
        return Math.max(0, Math.floor((Date.now() - dt.getTime()) / 86400000));
    }

    function getDaysOnMarketLabel(rawDate) {
        const diffDays = getDaysOnMarketDays(rawDate);
        if (diffDays === null) return '';
        if (diffDays === 0) return 'New Today';
        if (diffDays === 1) return '1 Day on Market';
        return `${diffDays} Days on Market`;
    }

    function updateMortgageReadout() {
        if (!state.activeListing) return;
        const price = Number(state.activeListing.price) || 0;
        const downDollar = Math.round(price * (state.calcDownPct / 100));
        const monthly = calcCanadianMonthlyPayment(price, state.calcDownPct, state.calcRatePct, state.calcAmortYears);

        const rateEl = document.getElementById('mls-calc-rate-val');
        const downEl = document.getElementById('mls-calc-down-val');
        const downPctEl = document.getElementById('mls-calc-down-pct');
        const downInput = document.getElementById('mls-calc-down-input');
        const monthlyEl = document.getElementById('mls-calc-monthly');
        if (rateEl) rateEl.textContent = `${state.calcRatePct.toFixed(2)}%`;
        if (downEl) downEl.textContent = formatCurrency(downDollar);
        if (downPctEl) downPctEl.textContent = `${Math.round(state.calcDownPct)}%`;
        if (downInput && document.activeElement !== downInput) {
            downInput.value = downDollar > 0 ? String(downDollar) : '';
        }
        if (monthlyEl) monthlyEl.textContent = formatCurrency(monthly);

        document.querySelectorAll('[data-calc-down]').forEach((btn) => {
            const active = Math.abs(Number(btn.getAttribute('data-calc-down')) - state.calcDownPct) < 0.5;
            btn.classList.toggle('bg-brand-lime', active);
            btn.classList.toggle('text-brand-navy', active);
            btn.classList.toggle('border-brand-lime', active);
            btn.classList.toggle('bg-white/5', !active);
            btn.classList.toggle('text-stone-300', !active);
            btn.classList.toggle('border-white/15', !active);
        });
        document.querySelectorAll('[data-calc-amort]').forEach((btn) => {
            const active = Number(btn.getAttribute('data-calc-amort')) === state.calcAmortYears;
            btn.classList.toggle('bg-brand-lime', active);
            btn.classList.toggle('text-brand-navy', active);
            btn.classList.toggle('border-brand-lime', active);
            btn.classList.toggle('bg-white/5', !active);
            btn.classList.toggle('text-stone-300', !active);
            btn.classList.toggle('border-white/15', !active);
        });
    }

    function renderAccordionGroup(title, rows, openByDefault = false) {
        const cleanRows = rows.filter(([, val]) => val !== null && val !== undefined && String(val).trim() !== '');
        if (!cleanRows.length) return '';
        const rowsHtml = cleanRows
            .map(
                ([label, val]) => `
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-2.5 border-b border-stone-100 last:border-b-0">
                    <span class="text-xs font-medium uppercase tracking-[0.12em] text-stone-400">${escapeHtml(label)}</span>
                    <span class="text-sm text-brand-navy font-normal sm:text-right">${escapeHtml(val)}</span>
                </div>
            `
            )
            .join('');
        return `
            <details ${openByDefault ? 'open' : ''} class="rounded-xl bg-white border border-stone-200 overflow-hidden">
                <summary class="flex items-center justify-between gap-4 px-6 py-4 cursor-pointer select-none hover:bg-stone-50 transition-colors">
                    <span class="font-serif text-xl font-light text-brand-navy">${escapeHtml(title)}</span>
                    <svg class="mls-chevron w-4 h-4 text-brand-lime shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
                </summary>
                <div class="px-6 pb-5 pt-1 border-t border-stone-100">${rowsHtml}</div>
            </details>
        `;
    }

    function renderDetailView() {
        const listing = state.activeListing;
        if (!listing || !el.detailView) return;
        recordRecentlyViewed(listing);

        const photos = getListingPhotos(listing);
        const currentPhoto = photos[state.activePhotoIndex] || PLACEHOLDER_IMG;
        const cleanAddr = formatCleanAddress(listing.address);
        const cleanSub = formatCleanSubdivision(listing.subdivision);
        const locationLine = [cleanSub, listing.city, listing.province, listing.postal_code].filter(Boolean).join(', ');
        const fullAddr = [cleanAddr, listing.city, listing.province].filter(Boolean).join(', ');
        const realtorUrl = getRealtorCaUrl(listing);
        const inquiryHref = getInquiryHref(listing);
        const keyAttr = escapeHtml(listing.key || listing.id || '');
        const office = listing.office || 'MLS® Participating Brokerage';
        const priceNum = Number(listing.price) || 0;
        const listedDateStr = formatDateShort(listing.listed_date || listing.modified);
        const domDays = getDaysOnMarketDays(listing.listed_date);
        const domLabel = getDaysOnMarketLabel(listing.listed_date);
        const sqftNum = Number(listing.sqft) || 0;
        const pricePerSqft = priceNum > 0 && sqftNum > 100 ? Math.round(priceNum / sqftNum) : 0;
        let domAdvisorHtml = '';
        if (domDays !== null && domDays <= 3) {
            const prefillEarly = `Hi Ken, I noticed ${cleanAddr}${listing.id ? ` (MLS® #${listing.id})` : ''} was just listed. Could we arrange a private early showing?`;
            domAdvisorHtml = `<button type="button" data-action="prefill-inquiry" data-msg="${escapeHtml(prefillEarly)}" class="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-navy hover:text-brand-lime underline cursor-pointer">Just listed &mdash; request a private early showing &rarr;</button>`;
        } else if (domDays !== null && domDays >= 30) {
            const prefillComps = `Hi Ken, I noticed ${cleanAddr}${listing.id ? ` (MLS® #${listing.id})` : ''} has been on the market for ${domDays} days. Could you share recent comparable sales and your thoughts on negotiation insight?`;
            domAdvisorHtml = `<button type="button" data-action="prefill-inquiry" data-msg="${escapeHtml(prefillComps)}" class="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-navy hover:text-brand-lime underline cursor-pointer">Active ${domDays} days &mdash; ask for recent comps &amp; negotiation insight &rarr;</button>`;
        }
        const isOpenHouseMode = new URLSearchParams(window.location.search).get('openhouse') === '1';
        const ohStorageKey = `km_oh_unlocked_${listing.id || listing.key || 'open'}`;
        let ohUnlocked = false;
        try { ohUnlocked = sessionStorage.getItem(ohStorageKey) === '1'; } catch (_) { ohUnlocked = false; }
        const ohPreviewBypass = new URLSearchParams(window.location.search).get('preview') === '1';
        const showOhOverlay = isOpenHouseMode && !ohUnlocked && !ohPreviewBypass;
        const updatedStr = formatTimestamp(listing.modified);
        const initDownDollar = priceNum * (state.calcDownPct / 100);
        const initMonthly = calcCanadianMonthlyPayment(priceNum, state.calcDownPct, state.calcRatePct, state.calcAmortYears);

        // Thumbnail strip
        const thumbsHtml =
            photos.length > 1
                ? `
                    <div class="bg-[#00142C] border-t border-white/10">
                        <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-3">
                            <div class="mls-thumbs-strip flex items-center gap-2.5 overflow-x-auto pb-1">
                                ${photos
                                    .map(
                                        (url, idx) => `
                                        <button
                                            type="button"
                                            data-action="detail-thumb"
                                            data-photo-index="${idx}"
                                            aria-label="View photo ${idx + 1}"
                                            class="flex-shrink-0 w-24 h-16 rounded-lg bg-brand-navyDeep overflow-hidden cursor-pointer transition-all ${idx === state.activePhotoIndex ? 'ring-2 ring-brand-lime opacity-100' : 'opacity-60 hover:opacity-90'}"
                                        >
                                            <img src="${escapeHtml(url)}" alt="Thumbnail ${idx + 1}" loading="lazy" class="w-full h-full object-cover" />
                                        </button>
                                    `
                                    )
                                    .join('')}
                            </div>
                        </div>
                    </div>
                `
                : '';

        // 6-Column KPI Strip with circular icon badges
        const kpis = [
            { label: 'Bedrooms', value: listing.beds != null ? listing.beds : '—', icon: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>' },
            { label: 'Bathrooms', value: listing.baths != null ? listing.baths : '—', icon: '<path d="M9 6 6.5 3.5a1.5 1.5 0 0 0-1-.5C4.683 3 4 3.683 4 4.5V17a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><line x1="2" x2="22" y1="12" y2="12"/>' },
            { label: 'Living Area', value: listing.sqft ? `${Number(listing.sqft).toLocaleString('en-CA')} Sq Ft` : '—', icon: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/>' },
            { label: 'Property Type', value: listing.property_type || 'Residential', icon: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>' },
            { label: 'Parking', value: listing.parking != null ? `${listing.parking} Space${listing.parking === 1 ? '' : 's'}` : listing.garage != null ? `${listing.garage} Garage` : '—', icon: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>' },
            { label: listing.lot_size ? 'Lot Size' : 'Year Built', value: listing.lot_size || listing.year_built || '—', icon: '<rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>' },
        ];
        const kpiStripHtml = kpis
            .map(
                (k) => `
                <div class="px-4 py-5 flex flex-col items-center text-center border-r border-stone-200 last:border-r-0">
                    <span class="w-10 h-10 rounded-full bg-brand-lime/15 text-brand-navy flex items-center justify-center mb-2.5">
                        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${k.icon}</svg>
                    </span>
                    <span class="font-serif text-lg sm:text-xl font-normal text-brand-navy leading-tight">${escapeHtml(k.value)}</span>
                    <span class="block text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-400 mt-1">${escapeHtml(k.label)}</span>
                </div>
            `
            )
            .join('');

        // Key Features checkmarks
        const featurePairs = [
            listing.property_type && `Type: ${listing.property_type}`,
            listing.style && `Style: ${listing.style}`,
            listing.sqft && `Living Area: ${Number(listing.sqft).toLocaleString('en-CA')} Sq Ft`,
            listing.beds != null && `${listing.beds} Bedroom${listing.beds === 1 ? '' : 's'}`,
            listing.baths != null && `${listing.baths} Bathroom${listing.baths === 1 ? '' : 's'}`,
            listing.rooms != null && `${listing.rooms} Total Rooms`,
            listing.cooling && `Cooling: ${listing.cooling}`,
            listing.heating && `Heating: ${listing.heating}`,
            listing.basement && `Basement: ${listing.basement}`,
            listing.parking != null && `Parking: ${listing.parking} Total`,
            listing.garage != null && `Garage: ${listing.garage} Space${listing.garage === 1 ? '' : 's'}`,
            listing.lot_size && `Lot: ${listing.lot_size}`,
            listing.fireplace && `Fireplace: ${listing.fireplace}`,
            listing.waterfront && 'Waterfront Property',
            listing.pool && `Pool: ${listing.pool}`,
            listing.tax_annual && `Taxes: ${formatCurrency(listing.tax_annual)}${listing.tax_year ? ` (${listing.tax_year})` : '/yr'}`,
            listing.condo_fee && `Condo/HOA: ${formatCurrency(listing.condo_fee)}${listing.condo_fee_freq ? ` / ${listing.condo_fee_freq}` : ''}`,
        ].filter(Boolean);

        const featuresHtml = featurePairs.length
            ? `
                <section>
                    <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Highlights</span>
                    <h2 class="font-serif text-3xl font-light text-brand-navy mb-5">Key Features</h2>
                    <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
                        ${featurePairs
                            .map(
                                (feat) => `
                                <div class="rounded-xl flex items-start gap-2.5 bg-white border border-stone-200 px-4 py-3 text-sm text-slate-700 font-light">
                                    <svg class="w-4 h-4 text-brand-lime shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
                                    <span>${escapeHtml(feat)}</span>
                                </div>
                            `
                            )
                            .join('')}
                    </div>
                </section>
            `
            : '';

        // Property Description with Read More toggle
        const remarksText = String(listing.remarks || '').trim();
        const isLongRemarks = remarksText.length > 420;
        const remarksHtml = remarksText
            ? `
                <section class="rounded-xl bg-white border border-stone-200 p-6 sm:p-8 shadow-sm">
                    <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Overview</span>
                    <h2 class="font-serif text-3xl font-light text-brand-navy mb-4">Property Description</h2>
                    <div class="relative">
                        <p id="mls-remarks-text" data-expanded="false" class="text-stone-600 text-sm sm:text-base font-light leading-relaxed ${isLongRemarks ? 'max-h-36 overflow-hidden' : ''}">${escapeHtml(remarksText)}</p>
                        ${isLongRemarks ? '<div id="mls-remarks-fade" class="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-white to-transparent pointer-events-none"></div>' : ''}
                    </div>
                    ${isLongRemarks ? '<button type="button" data-action="toggle-remarks" class="mt-3 text-xs font-semibold uppercase tracking-[0.18em] text-brand-navy hover:text-brand-lime transition-colors cursor-pointer">Read More &darr;</button>' : ''}
                </section>
            `
            : '';

        // Accordions
        const accordionsHtml = [
            renderAccordionGroup(
                'Home Snapshot',
                [
                    ['Property Type', listing.property_type],
                    ['Architectural Style', listing.style],
                    ['Bedrooms', listing.beds],
                    ['Bathrooms', listing.baths],
                    ['Total Rooms', listing.rooms],
                    ['Stories', listing.stories],
                    ['Living Area', listing.sqft ? `${Number(listing.sqft).toLocaleString('en-CA')} Sq Ft` : null],
                    ['Year Built', listing.year_built],
                ],
                true
            ),
            renderAccordionGroup('Building & Systems', [
                ['Heating', listing.heating],
                ['Cooling', listing.cooling],
                ['Basement', listing.basement],
                ['Exterior', listing.exterior],
                ['Roof', listing.roof],
                ['Water Source', listing.water],
                ['Sewer', listing.sewer],
                ['Fireplace', listing.fireplace],
                ['Appliances', listing.appliances],
                ['Interior Features', listing.interior],
            ]),
            renderAccordionGroup('Condo Fees & Taxes', [
                ['Annual Property Taxes', listing.tax_annual ? `${formatCurrency(listing.tax_annual)}${listing.tax_year ? ` (${listing.tax_year})` : ''}` : null],
                ['Association / Condo Fee', listing.condo_fee ? `${formatCurrency(listing.condo_fee)}${listing.condo_fee_freq ? ` / ${listing.condo_fee_freq}` : ''}` : null],
                ['Fee Includes', listing.condo_includes],
            ]),
            renderAccordionGroup('Lot & Parking', [
                ['Lot Dimensions / Size', listing.lot_size],
                ['Total Parking Spaces', listing.parking],
                ['Garage Spaces', listing.garage],
                ['Parking Features', listing.parking_features],
                ['Pool', listing.pool],
                ['Waterfront', listing.waterfront],
                ['Directions', listing.directions],
            ]),
            renderAccordionGroup('Listing Timeline & Source', [
                ['MLS® Number', listing.id],
                ['Listed / Contract Date', formatDateShort(listing.listed_date)],
                ['Last Updated', updatedStr],
                ['Listing Brokerage', office],
                ['Advertised By', 'Casora Realty Inc.'],
            ]),
        ]
            .filter(Boolean)
            .join('');

        // Auto-populated Property FAQs
        const faqItems = [
            {
                q: `What is the asking price for ${cleanAddr}?`,
                a: `${cleanAddr}${listing.city ? ` in ${listing.city}` : ''} is currently offered at ${formatCurrency(listing.price)}${listing.id ? ` (MLS® #${listing.id})` : ''}. Contact Ken Morgan for comparable sales and market context.`,
            },
            {
                q: 'How many bedrooms, bathrooms, and square feet does this home have?',
                a: `This ${listing.property_type || 'residential property'} features ${listing.beds != null ? `${listing.beds} bedroom${listing.beds === 1 ? '' : 's'}` : 'bedroom details upon request'}, ${listing.baths != null ? `${listing.baths} bathroom${listing.baths === 1 ? '' : 's'}` : 'bathroom details upon request'}${listing.sqft ? `, and approximately ${Number(listing.sqft).toLocaleString('en-CA')} sq ft of living area` : ''}.`,
            },
            {
                q: 'What would the estimated monthly mortgage payment be?',
                a: `With 20% down (${formatCurrency(initDownDollar)}) at ${state.calcRatePct.toFixed(2)}% over ${state.calcAmortYears} years, the estimated principal & interest payment is approximately ${formatCurrency(initMonthly)}/month (excluding property taxes, utilities, or condo fees). Adjust the slider in the Mortgage Calculator card on this page to explore scenarios.`,
            },
            {
                q: 'How can I schedule a private showing?',
                a: 'Use the "Ask About This Property" form in the sidebar, click "Book a Showing", or call/text Ken Morgan directly at 905-630-1225 to arrange a convenient private tour.',
            },
            {
                q: 'Which brokerage lists this property?',
                a: `This property is listed by ${office} and advertised via the CREA Data Distribution Facility (DDF®) by Ken Morgan, REALTOR® with Casora Realty Inc. Official listing details are linked directly to REALTOR.ca.`,
            },
        ];
        const faqHtml = `
            <section>
                <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Quick Answers</span>
                <h2 class="font-serif text-3xl font-light text-brand-navy mb-5">Frequently Asked Questions</h2>
                <div class="rounded-xl bg-white border border-stone-200 divide-y divide-stone-100 overflow-hidden shadow-sm">
                    ${faqItems
                        .map(
                            (faq) => `
                            <details class="group">
                                <summary class="flex items-center justify-between gap-4 px-6 py-4 cursor-pointer select-none hover:bg-stone-50 transition-colors">
                                    <span class="text-sm font-medium text-brand-navy">${escapeHtml(faq.q)}</span>
                                    <span class="text-brand-lime text-xl font-light leading-none transition-transform group-open:rotate-45 shrink-0">+</span>
                                </summary>
                                <p class="px-6 pb-5 text-sm text-stone-600 font-light leading-relaxed">${escapeHtml(faq.a)}</p>
                            </details>
                        `
                        )
                        .join('')}
                </div>
            </section>
        `;

        // Single-Property Location Map & Street View (free $0/mo Google embeds + Nearby Active Homes toggle)
        const latNum = Number(listing.lat);
        const lngNum = Number(listing.lng);
        const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum) && latNum > 40 && latNum < 85 && lngNum < -50 && lngNum > -145;
        const mapAddressQuery = encodeURIComponent([cleanAddr, listing.city || '', listing.province || 'ON', listing.postal_code || '', 'Canada'].filter(Boolean).join(', '));
        const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${mapAddressQuery}`;
        const streetViewUrl = hasCoords
            ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latNum},${lngNum}`
            : `https://www.google.com/maps/place/${mapAddressQuery}`;
        const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${mapAddressQuery}`;
        const googleEmbedUrl = `https://maps.google.com/maps?q=${hasCoords ? `${latNum},${lngNum}` : mapAddressQuery}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
        const streetEmbedUrl = hasCoords ? `https://maps.google.com/maps?q=&layer=c&cbll=${latNum},${lngNum}&cbp=11,0,0,0,0&output=svembed` : '';
        const nearTarget = hasCoords ? `${latNum},${lngNum}` : mapAddressQuery;
        const nbhdLinks = [
            { label: 'Schools Nearby', href: `https://www.google.com/maps/search/schools/@${nearTarget},14z` },
            { label: 'Parks & Trails', href: `https://www.google.com/maps/search/parks/@${nearTarget},14z` },
            { label: 'GO Transit & Commute', href: `https://www.google.com/maps/search/GO+station+transit/@${nearTarget},12z` },
            { label: 'Grocery & Dining', href: `https://www.google.com/maps/search/grocery+restaurants/@${nearTarget},14z` },
            { label: 'Coffee & Essentials', href: `https://www.google.com/maps/search/coffee/@${nearTarget},14z` },
        ];
        if (!hasCoords) {
            nbhdLinks[0].href = `https://www.google.com/maps/search/${encodeURIComponent('schools near ' + fullAddr)}`;
            nbhdLinks[1].href = `https://www.google.com/maps/search/${encodeURIComponent('parks near ' + fullAddr)}`;
            nbhdLinks[2].href = `https://www.google.com/maps/search/${encodeURIComponent('GO station near ' + fullAddr)}`;
            nbhdLinks[3].href = `https://www.google.com/maps/search/${encodeURIComponent('grocery and restaurants near ' + fullAddr)}`;
            nbhdLinks[4].href = `https://www.google.com/maps/search/${encodeURIComponent('coffee near ' + fullAddr)}`;
        }

        const locationSectionHtml = `
            <section id="mls-detail-map-section" class="bg-stone-100 border-t border-b border-stone-200 py-14 sm:py-16 scroll-mt-24">
                <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10">
                    <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
                        <div>
                            <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Location</span>
                            <h2 class="font-serif text-3xl font-light text-brand-navy">Map &amp; Street View</h2>
                            <p class="text-sm text-brand-navy font-medium mt-1.5">${escapeHtml(fullAddr)}</p>
                            <p class="text-xs text-stone-500 font-light mt-0.5">${escapeHtml(locationLine)}</p>
                        </div>
                        <div class="flex flex-wrap gap-2">
                            <button id="mls-dmap-tab-google" type="button" class="rounded-lg bg-brand-navy text-white px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] cursor-pointer">Map &amp; Street View</button>
                            ${hasCoords ? '<button id="mls-dmap-tab-nearby" type="button" class="rounded-lg bg-white border border-stone-300 hover:border-brand-navy text-brand-navy px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer">Nearby Active Homes</button>' : ''}
                            <a href="${escapeHtml(directionsUrl)}" target="_blank" rel="noopener noreferrer" title="Open turn-by-turn directions in Google Maps" class="rounded-lg bg-white border border-stone-300 hover:border-brand-navy text-brand-navy px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors">Get Directions &#8599;</a>
                            <a href="${escapeHtml(googleMapsUrl)}" target="_blank" rel="noopener noreferrer" class="rounded-lg bg-white border border-stone-300 hover:border-brand-navy text-brand-navy px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors">Open in Google Maps &#8599;</a>
                        </div>
                    </div>
                    <div id="mls-detail-google-wrap" class="grid grid-cols-1 ${hasCoords ? 'lg:grid-cols-2' : ''} gap-4">
                        <div class="relative rounded-xl overflow-hidden border border-stone-200 bg-white shadow-sm h-[380px]">
                            <iframe src="${escapeHtml(googleEmbedUrl)}" title="Google Map for ${escapeHtml(fullAddr)}" class="w-full h-full border-0" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
                            <a href="${escapeHtml(googleMapsUrl)}" target="_blank" rel="noopener noreferrer" class="absolute bottom-3 left-3 rounded-lg bg-white/95 backdrop-blur-sm border border-stone-200 hover:border-brand-navy text-brand-navy px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] shadow-sm transition-colors">Open in Google Maps &#8599;</a>
                        </div>
                        ${hasCoords ? `
                        <div class="relative rounded-xl overflow-hidden border border-stone-200 bg-stone-900 shadow-sm h-[380px]">
                            <iframe src="${escapeHtml(streetEmbedUrl)}" title="Google Street View for ${escapeHtml(fullAddr)}" class="w-full h-full border-0" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
                            <a href="${escapeHtml(streetViewUrl)}" target="_blank" rel="noopener noreferrer" class="absolute bottom-3 left-3 rounded-lg bg-white/95 backdrop-blur-sm border border-stone-200 hover:border-brand-navy text-brand-navy px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] shadow-sm transition-colors">View 360&deg; on Google Maps &#8599;</a>
                        </div>
                        ` : ''}
                    </div>
                    ${hasCoords ? '<div id="mls-detail-nearby-wrap" class="hidden"><div id="mls-detail-map" class="w-full h-[380px] rounded-xl overflow-hidden border border-stone-200 bg-white shadow-sm"></div><p class="text-[11px] text-stone-400 font-light mt-2">Green pin shows this listing; navy pins show up to 25 nearby active listings for quick neighbourhood price context.</p></div>' : ''}
                    <div class="mt-5 pt-4 border-t border-stone-200/80 flex flex-wrap items-center gap-2">
                        <span class="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-navy mr-1">Explore This Neighbourhood:</span>
                        ${nbhdLinks.map((n) => `<a href="${escapeHtml(n.href)}" target="_blank" rel="noopener noreferrer" class="rounded-full bg-white hover:bg-brand-navy hover:text-white border border-stone-300 hover:border-brand-navy text-brand-navy px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] transition-colors">${escapeHtml(n.label)} &#8599;</a>`).join('')}
                    </div>
                    <p class="text-[11px] text-stone-400 font-light mt-2.5">Note: Street View availability depends on Google&rsquo;s coverage for this street (rural or new-build addresses may open a blank pane — use &ldquo;Open in Google Maps&rdquo; above).</p>
                </div>
            </section>
        `;

        // Similar Properties Strip
        const similar = getSimilarListings(listing);
        const similarHtml = similar.length
            ? `
                <section class="bg-white py-14 sm:py-16">
                    <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10">
                        <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                            <div>
                                <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Similar</span>
                                <h2 class="font-serif text-3xl font-light text-brand-navy">Similar Properties${listing.city ? ` in ${escapeHtml(listing.city)}` : ''}</h2>
                            </div>
                            <button type="button" data-action="close-detail" class="text-xs font-semibold uppercase tracking-[0.18em] text-brand-navy hover:text-brand-lime transition-colors cursor-pointer self-start sm:self-auto">
                                &larr; Back to All Listings
                            </button>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                            ${similar
                                .map((sim) => {
                                    const simKey = escapeHtml(sim.key || sim.id || '');
                                    const simAddr = formatCleanAddress(sim.address);
                                    const simSpecs = [sim.beds != null ? `${sim.beds} Bd` : null, sim.baths != null ? `${sim.baths} Ba` : null, sim.sqft ? `${Number(sim.sqft).toLocaleString('en-CA')} Sq Ft` : null].filter(Boolean).join(' · ');
                                    return `
                                        <button type="button" data-action="open-detail" data-listing-key="${simKey}" class="rounded-xl bg-stone-50 border border-stone-200 hover:border-brand-navy/35 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 text-left overflow-hidden flex flex-col cursor-pointer group">
                                            <div class="relative w-full aspect-[3/2] bg-brand-navyDeep overflow-hidden">
                                                <img src="${escapeHtml(getPrimaryPhoto(sim))}" alt="${escapeHtml(simAddr)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                                                <span class="absolute bottom-2 left-2 rounded-r-md bg-brand-navy/95 text-white border-l-2 border-brand-lime px-2.5 py-1 text-xs font-semibold">${escapeHtml(formatCurrency(sim.price))}</span>
                                            </div>
                                            <div class="p-4 flex flex-col flex-1">
                                                <p class="font-serif text-base text-brand-navy group-hover:text-brand-lime transition-colors leading-snug line-clamp-1 mb-0.5">${escapeHtml(simAddr)}</p>
                                                <p class="text-[11px] text-stone-500 font-light mb-2">${escapeHtml(sim.city || '')}</p>
                                                ${simSpecs ? `<p class="text-[11px] text-slate-600 font-medium mb-2">${escapeHtml(simSpecs)}</p>` : ''}
                                                <p class="mt-auto text-[10px] text-stone-400/90 font-light truncate">${escapeHtml(sim.office || 'MLS® Brokerage')}</p>
                                            </div>
                                        </button>
                                    `;
                                })
                                .join('')}
                        </div>
                    </div>
                </section>
            `
            : '';

        const prefillMsg = `I would like to request more information / book a showing for ${fullAddr}${listing.id ? ` (MLS® #${listing.id})` : ''}.`;
        const subjectLine = `Property Inquiry — ${listing.id ? `MLS® #${listing.id} — ` : ''}${fullAddr} | KenMorgan.ca`;

        el.detailView.innerHTML = `
            <!-- Sub-Header Breadcrumb Bar (Sits directly beneath the real flagship site header) -->
            <div class="bg-stone-100 border-b border-stone-200">
                <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-3 min-w-0">
                        <button type="button" data-action="close-detail" class="rounded-full inline-flex items-center gap-1.5 bg-white border border-stone-300 hover:border-brand-navy text-brand-navy px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] transition-colors cursor-pointer shrink-0">
                            <span aria-hidden="true">&larr;</span><span>Back to All Listings</span>
                        </button>
                        <span class="rounded-full bg-brand-lime/25 text-brand-navy text-[10px] font-bold uppercase tracking-[0.18em] px-3 py-1">For Sale</span>
                        ${listing.id ? `<span class="text-xs text-stone-500 font-medium">MLS&reg; #${escapeHtml(listing.id)}</span>` : ''}
                    </div>
                    <div class="flex flex-wrap items-center gap-2 shrink-0">
                        <button type="button" data-action="toggle-save" data-listing-key="${keyAttr}" aria-pressed="${isListingSaved(listing.key || listing.id) ? 'true' : 'false'}" class="rounded-lg inline-flex items-center gap-1.5 bg-white border border-stone-300 hover:border-rose-300 hover:bg-rose-50 text-brand-navy px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.15em] transition-colors cursor-pointer">
                            <span class="km-save-heart ${isListingSaved(listing.key || listing.id) ? 'text-rose-500' : 'text-stone-400'}">${isListingSaved(listing.key || listing.id) ? '&#9829;' : '&#9825;'}</span>
                            <span class="km-save-label">${isListingSaved(listing.key || listing.id) ? 'Saved' : 'Save'}</span>
                        </button>
                        <button type="button" data-action="goto-area-alerts" data-city="${escapeHtml(listing.city || '')}" class="rounded-lg inline-flex items-center gap-1.5 bg-white border border-stone-300 hover:border-brand-lime hover:bg-brand-lime/15 text-brand-navy px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.15em] transition-colors cursor-pointer">
                            <span aria-hidden="true">&#128276;</span>
                            <span>Alerts${listing.city ? `: ${escapeHtml(listing.city)}` : ''}</span>
                        </button>
                        <div class="relative inline-flex">
                            <button type="button" data-action="share-listing" class="rounded-lg inline-flex items-center gap-1.5 bg-white border border-stone-300 hover:border-brand-navy text-brand-navy px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer">
                                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/></svg>
                                <span id="mls-share-label">Share</span>
                            </button>
                            <div class="mls-share-menu hidden absolute right-0 top-full mt-2 w-56 rounded-xl bg-white border border-stone-200 shadow-xl p-2 z-50">
                                <button type="button" data-action="copy-listing-url" class="w-full text-left px-3 py-2.5 rounded-lg text-xs font-semibold text-brand-navy hover:bg-stone-100 transition-colors cursor-pointer">Copy Shareable Link</button>
                                <a href="mailto:?subject=${encodeURIComponent(`Take a look at ${fullAddr} (${formatCurrency(listing.price)})`)}&amp;body=${encodeURIComponent(`I found this listing on KenMorgan.ca and wanted to share it with you:\n\n${fullAddr}\n${formatCurrency(listing.price)}\n${window.location.href}`)}" class="block px-3 py-2.5 rounded-lg text-xs font-semibold text-brand-navy hover:bg-stone-100 transition-colors">Email to a Friend &rarr;</a>
                                <button type="button" data-action="native-share-listing" class="w-full text-left px-3 py-2.5 rounded-lg text-xs font-semibold text-brand-navy hover:bg-stone-100 transition-colors cursor-pointer">Share via Text / App&hellip;</button>
                                ${(() => { try { return localStorage.getItem('km_owner_mode_v1') === '1'; } catch { return false; } })() ? `<button type="button" data-action="owner-copy-single-card" class="w-full text-left px-3 py-2.5 mt-1 rounded-lg text-xs font-bold text-brand-navy bg-[#f7fbe9] border border-brand-lime hover:bg-brand-lime transition-colors cursor-pointer">Copy Email Card (Owner)</button>` : ''}
                            </div>
                        </div>
                        <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${keyAttr}" class="rounded-lg inline-flex items-center justify-center bg-brand-lime hover:bg-brand-limeHover text-brand-navy px-4 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] transition-colors whitespace-nowrap">
                            Book a Showing
                        </a>
                    </div>
                </div>
            </div>

            <!-- Full-Bleed Cinematic Hero -->
            <section class="relative bg-brand-navyDeep text-white min-h-[460px] lg:min-h-[540px] flex items-end overflow-hidden border-b border-white/10">
                <img src="${escapeHtml(getPrimaryPhoto(listing))}" alt="${escapeHtml(fullAddr)}" class="absolute inset-0 w-full h-full object-cover opacity-80" />
                <div class="absolute inset-0 bg-gradient-to-t from-[#00142A] via-[#00142A]/45 to-[#00142A]/15"></div>
                <div class="relative z-10 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 pt-24 pb-9">
                    <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                        <div>
                            <div class="flex flex-wrap items-center gap-2 mb-3">
                                <span class="rounded-full bg-white/15 backdrop-blur-md border border-white/25 px-3 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em]">${escapeHtml(listing.property_type || 'For Sale')}</span>
                                ${listing.id ? `<span class="rounded-full bg-black/40 border border-white/20 px-3 py-0.5 text-[10px] font-semibold tracking-[0.12em]">MLS&reg; ${escapeHtml(listing.id)}</span>` : ''}
                                ${domLabel ? `<span class="rounded-full bg-brand-lime/20 border border-brand-lime/50 text-brand-lime px-3 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em]">${escapeHtml(domLabel)}</span>` : ''}
                            </div>
                            <h1 class="font-serif text-4xl sm:text-5xl lg:text-6xl font-light leading-tight tracking-tight text-white">${escapeHtml(cleanAddr)}</h1>
                            <p class="text-stone-200 text-sm sm:text-base font-light mt-2">${escapeHtml(locationLine)}</p>
                        </div>
                        <div class="lg:text-right shrink-0">
                            <p class="font-serif text-4xl sm:text-5xl font-light text-white">${escapeHtml(formatCurrency(listing.price))}</p>
                            ${initMonthly > 0 ? `<a href="#mls-calc-down-input" class="inline-block text-xs text-brand-lime hover:underline mt-1">Est. ${escapeHtml(formatCurrency(initMonthly))}/mo (${Math.round(state.calcDownPct)}% down) &middot; Adjust &rarr;</a>` : ''}
                            ${listing.office ? `<p class="text-[11px] text-stone-300 mt-1">${escapeHtml(listing.office)}</p>` : ''}
                        </div>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mt-7">
                        ${kpis
                            .map(
                                (k) => `
                        <div class="rounded-xl px-4 py-3 text-center" style="background:rgba(0,24,51,0.72);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.14);">
                            <p class="text-[9px] font-bold uppercase tracking-[0.2em] text-brand-lime">${escapeHtml(k.label)}</p>
                            <p class="font-serif text-lg sm:text-xl text-white mt-0.5">${escapeHtml(k.value)}</p>
                        </div>`
                            )
                            .join('')}
                    </div>
                </div>
            </section>

            <!-- Dark Navy Cinematic Gallery Stage + Scrollable Thumbnails -->
            ${
                isOpenHouseMode
                    ? `<div id="oh-gate-overlay" class="${showOhOverlay ? 'flex' : 'hidden'} fixed inset-0 z-[90] items-center justify-center p-4 bg-brand-navyDeep/55 backdrop-blur-md overflow-y-auto transition-opacity duration-500">
                        <div class="w-full max-w-md bg-white border-t-4 border-brand-lime shadow-2xl rounded-xl p-6 sm:p-7 my-auto text-slate-800 relative">
                            <div class="flex items-center gap-3 pb-4 mb-4 border-b border-stone-200">
                                <img src="../assets/images/shared/ken-morgan-suit-headshot.png" alt="Ken Morgan" class="w-12 h-12 rounded-full object-cover object-top border-2 border-brand-lime shrink-0" />
                                <div class="min-w-0">
                                    <span class="block text-[9.5px] font-bold uppercase tracking-[0.24em] text-brand-lime">Open House Welcome</span>
                                    <h2 class="font-serif text-xl text-brand-navy leading-tight truncate">${escapeHtml(cleanAddr)}</h2>
                                    <p class="text-[11px] text-stone-500">${escapeHtml([listing.city, formatCurrency(listing.price)].filter(Boolean).join(' · '))}</p>
                                </div>
                            </div>
                            <p class="text-xs text-stone-600 font-light leading-relaxed mb-4">Out of respect for the homeowners welcoming guests today, please take a quick moment to register below to unlock the full photo gallery, specs, and calculator.</p>
                            <form id="oh-gate-form" action="https://api.web3forms.com/submit" method="POST" class="space-y-3">
                                <input type="hidden" name="access_key" value="${WEB3FORMS_KEY}">
                                <input type="hidden" name="subject" value="${escapeHtml(`[Open House Sign-In] ${fullAddr}${listing.id ? ` (MLS# ${listing.id})` : ''}`)}">
                                <input type="hidden" name="from_name" value="KenMorgan.ca Open House Sign-In">
                                <input type="hidden" name="listing_mls" value="${escapeHtml(listing.id || '')}">
                                <input type="hidden" name="listing_address" value="${escapeHtml(fullAddr)}">
                                <input type="checkbox" name="botcheck" class="hidden" style="display: none;" tabindex="-1" autocomplete="off">
                                <input type="text" name="name" required placeholder="Full Name *" class="rounded-lg w-full bg-stone-50 border border-stone-300 focus:border-brand-navy focus:outline-none px-3.5 py-2.5 text-sm font-light" />
                                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <input type="email" name="email" required placeholder="Email Address *" class="rounded-lg w-full bg-stone-50 border border-stone-300 focus:border-brand-navy focus:outline-none px-3.5 py-2.5 text-sm font-light" />
                                    <input type="tel" name="phone" placeholder="Phone (Optional)" class="rounded-lg w-full bg-stone-50 border border-stone-300 focus:border-brand-navy focus:outline-none px-3.5 py-2.5 text-sm font-light" />
                                </div>
                                <div>
                                    <span class="block text-[9.5px] font-bold uppercase tracking-[0.16em] text-brand-navy mb-1">Working with a REALTOR&reg;?</span>
                                    <div class="grid grid-cols-2 gap-2 text-xs">
                                        <label class="flex items-center gap-2 border border-stone-300 bg-stone-50 rounded-md px-2.5 py-1.5 cursor-pointer"><input type="radio" name="working_with_agent" value="No" checked class="accent-[#002A5C]" /><span>No, browsing</span></label>
                                        <label class="flex items-center gap-2 border border-stone-300 bg-stone-50 rounded-md px-2.5 py-1.5 cursor-pointer"><input type="radio" name="working_with_agent" value="Yes" class="accent-[#002A5C]" /><span>Yes</span></label>
                                    </div>
                                </div>
                                <div class="space-y-1 text-[11.5px] text-slate-700">
                                    <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" name="requested_info[]" value="Full Details for This Home" checked class="accent-[#002A5C]" /><span>Updates &amp; details for this home</span></label>
                                    <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" name="requested_info[]" value="New Listings & Recent Area Sales Alerts" class="accent-[#002A5C]" /><span>New listings &amp; recent area sales</span></label>
                                    <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" name="requested_info[]" value="Free Home Evaluation" class="accent-[#002A5C]" /><span>Free evaluation of my current home</span></label>
                                </div>
                                <button id="oh-gate-submit" type="submit" class="rounded-full w-full bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy py-3 text-xs font-bold uppercase tracking-[0.18em] transition-colors cursor-pointer">
                                    Sign In to View Full Listing &rarr;
                                </button>
                                <div id="oh-gate-status" class="hidden rounded-lg text-xs font-light px-3 py-2 border text-center" role="status" aria-live="polite"></div>
                            </form>
                            <div class="mt-3 pt-3 border-t border-stone-100 text-center text-[10.5px] text-stone-400">
                                100% private &mdash; straight to Ken&rsquo;s inbox only, never shared with ad networks.
                            </div>
                        </div>
                    </div>`
                    : ''
            }
            <div class="bg-brand-navyDeep relative">
                <div class="max-w-[1360px] mx-auto relative flex items-center justify-center min-h-[300px] sm:min-h-[440px] lg:min-h-[520px] px-2 sm:px-6 py-4">
                    <button type="button" data-action="open-lightbox" class="block w-full flex items-center justify-center cursor-zoom-in focus:outline-none" aria-label="Open photo in fullscreen lightbox">
                        <img id="mls-detail-photo" src="${escapeHtml(currentPhoto)}" alt="${escapeHtml(cleanAddr)}" class="max-w-full max-h-[520px] object-contain rounded-lg shadow-2xl" />
                    </button>
                    ${
                        photos.length > 1
                            ? `
                        <button type="button" data-action="detail-prev" aria-label="Previous photo" class="rounded-full absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 bg-brand-navyDeep/85 hover:bg-brand-lime text-white hover:text-brand-navy border border-white/25 w-11 h-11 flex items-center justify-center text-lg transition-colors cursor-pointer">&larr;</button>
                        <button type="button" data-action="detail-next" aria-label="Next photo" class="rounded-full absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 bg-brand-navyDeep/85 hover:bg-brand-lime text-white hover:text-brand-navy border border-white/25 w-11 h-11 flex items-center justify-center text-lg transition-colors cursor-pointer">&rarr;</button>
                    `
                            : ''
                    }
                    <button type="button" data-action="open-lightbox" class="rounded-full absolute bottom-5 left-5 bg-black/65 hover:bg-brand-lime text-white hover:text-brand-navy text-[10px] font-semibold uppercase tracking-[0.18em] px-3.5 py-1.5 backdrop-blur-sm transition-colors cursor-pointer">
                        Expand Photo
                    </button>
                    <span id="mls-detail-photo-counter" class="rounded-full absolute bottom-5 right-5 bg-black/65 text-white text-[11px] font-medium px-3.5 py-1.5 backdrop-blur-sm">${state.activePhotoIndex + 1} / ${photos.length}</span>
                </div>
                ${thumbsHtml}
            </div>

            <!-- White Editorial Title / Price Band + Action Bar -->
            <div class="bg-white border-b border-stone-200">
                <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-8 sm:py-10">
                    <div class="flex flex-col md:flex-row md:items-end justify-between gap-6">
                        <div>
                            <h1 class="font-serif text-3xl sm:text-4xl lg:text-5xl font-light text-brand-navy leading-tight mb-2">${escapeHtml(cleanAddr)}</h1>
                            <p class="text-stone-500 text-sm sm:text-base font-light">${escapeHtml(locationLine)}</p>
                        </div>
                        <div class="md:text-right shrink-0">
                            <p class="font-serif text-4xl sm:text-5xl font-light text-brand-navy leading-none">${escapeHtml(formatCurrency(listing.price))}</p>
                            ${priceNum > 0 ? `<p class="text-xs text-stone-500 font-light mt-1.5">Est. <strong class="font-medium text-brand-navy">${escapeHtml(formatCurrency(initMonthly))}/mo</strong> (${Math.round(state.calcDownPct)}% down) &middot; <a href="#mls-calc-down-input" class="underline hover:text-brand-lime">Adjust &rarr;</a></p>` : ''}
                            <div class="flex flex-wrap md:justify-end items-center gap-2 mt-2">
                                ${domLabel ? `<span class="inline-block rounded-full bg-brand-lime/20 text-brand-navy border border-brand-lime/60 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em]">${escapeHtml(domLabel)}</span>` : ''}
                                ${pricePerSqft > 0 ? `<span class="inline-block rounded-full bg-stone-100 text-brand-navy border border-stone-300 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em]">${escapeHtml(formatCurrency(pricePerSqft))}/sq ft</span>` : ''}
                                ${listedDateStr ? `<p class="text-xs text-stone-400 font-light">${listing.listed_date ? 'Listed' : 'Updated'} ${escapeHtml(listedDateStr)}</p>` : ''}
                            </div>
                            ${domAdvisorHtml}
                        </div>
                    </div>
                    <div class="flex flex-wrap gap-2.5 mt-6 pt-5 border-t border-stone-100">
                        <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${keyAttr}" class="rounded-lg bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.16em] transition-colors">Book Viewing</a>
                        <a href="#mls-sidebar-inquiry-card" class="rounded-lg border border-stone-300 hover:border-brand-navy text-brand-navy px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.16em] transition-colors">Request Info</a>
                        <a href="#mls-detail-map-section" class="rounded-lg border border-stone-300 hover:border-brand-navy text-brand-navy px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.16em] transition-colors inline-flex items-center gap-1.5">Map &amp; Street View</a>
                        <div class="relative inline-flex">
                            <button type="button" data-action="share-listing" class="rounded-lg border border-stone-300 hover:border-brand-navy text-brand-navy px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer inline-flex items-center gap-1.5">
                                <span id="mls-share-label-bar">Share Link</span>
                            </button>
                            <div id="mls-share-menu" class="mls-share-menu hidden absolute right-0 top-full mt-2 w-56 rounded-xl bg-white border border-stone-200 shadow-xl p-2 z-50">
                                <button type="button" data-action="copy-listing-url" class="w-full text-left px-3 py-2.5 rounded-lg text-xs font-semibold text-brand-navy hover:bg-stone-100 transition-colors cursor-pointer">Copy Shareable Link</button>
                                <a id="mls-share-email" href="mailto:?subject=${encodeURIComponent(`Take a look at ${fullAddr} (${formatCurrency(listing.price)})`)}&amp;body=${encodeURIComponent(`I found this listing on KenMorgan.ca and wanted to share it with you:\n\n${fullAddr}\n${formatCurrency(listing.price)}\n${window.location.href}`)}" class="block px-3 py-2.5 rounded-lg text-xs font-semibold text-brand-navy hover:bg-stone-100 transition-colors">Email to a Friend &rarr;</a>
                                <button type="button" data-action="native-share-listing" class="w-full text-left px-3 py-2.5 rounded-lg text-xs font-semibold text-brand-navy hover:bg-stone-100 transition-colors cursor-pointer">Share via Text / App&hellip;</button>
                                ${(() => { try { return localStorage.getItem('km_owner_mode_v1') === '1'; } catch { return false; } })() ? `<button type="button" data-action="owner-copy-single-card" class="w-full text-left px-3 py-2.5 mt-1 rounded-lg text-xs font-bold text-brand-navy bg-[#f7fbe9] border border-brand-lime hover:bg-brand-lime transition-colors cursor-pointer">Copy Email Card (Owner)</button>` : ''}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- 6-Column Warm Stone KPI Strip -->
            <div class="bg-stone-100 border-b border-stone-200">
                <div class="max-w-[1360px] mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
                    ${kpiStripHtml}
                </div>
            </div>

            <!-- Two-Column Magazine Detail Layout -->
            <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-12 sm:py-16">
                <div class="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-10 lg:gap-12 items-start">
                    <!-- Left Column -->
                    <div class="space-y-10 min-w-0">
                        ${featuresHtml}
                        ${remarksHtml}
                        ${
                            accordionsHtml
                                ? `
                            <section>
                                <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Specifications</span>
                                <h2 class="font-serif text-3xl font-light text-brand-navy mb-5">Property Details</h2>
                                <div class="space-y-3">${accordionsHtml}</div>
                            </section>
                        `
                                : ''
                        }
                        ${faqHtml}
                    </div>

                    <!-- Right Sticky Column -->
                    <aside class="lg:sticky lg:top-28 space-y-6">
                        <!-- 1. Ken Morgan Concierge Card -->
                        <div class="rounded-xl bg-brand-navyDeep text-white p-6 border-t-4 border-brand-lime shadow-lg relative overflow-hidden">
                            <div class="ambient-glow w-[16rem] h-[16rem] top-[-6rem] right-[-6rem]"></div>
                            <div class="relative z-10">
                                <div class="flex items-center gap-3.5 pb-5 mb-5 border-b border-white/15">
                                    <img src="${HEADSHOT_URL}" alt="Ken Morgan, REALTOR®" class="w-14 h-14 rounded-full object-cover object-top border-2 border-brand-lime shrink-0" />
                                    <div>
                                        <p class="font-serif text-xl font-light text-white leading-tight">Ken Morgan</p>
                                        <p class="text-[10px] uppercase tracking-[0.18em] text-brand-lime font-semibold mt-0.5">REALTOR&reg; &middot; Casora Realty Inc.</p>
                                    </div>
                                </div>
                                <div class="space-y-2.5 text-xs mb-5">
                                    <a href="tel:9056301225" class="flex items-center gap-2.5 text-stone-200 hover:text-brand-lime transition-colors">
                                        <span class="text-brand-lime font-semibold uppercase tracking-wider text-[10px] w-14">Direct</span>
                                        <span class="text-sm font-light">905-630-1225</span>
                                    </a>
                                    <a href="mailto:sales@kenmorgan.ca" class="flex items-center gap-2.5 text-stone-200 hover:text-brand-lime transition-colors">
                                        <span class="text-brand-lime font-semibold uppercase tracking-wider text-[10px] w-14">Email</span>
                                        <span class="text-sm font-light">sales@kenmorgan.ca</span>
                                    </a>
                                </div>
                                <div class="space-y-2.5">
                                    <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${keyAttr}" class="rounded-lg w-full inline-flex items-center justify-center bg-brand-lime hover:bg-brand-limeHover text-brand-navy px-6 py-3.5 text-xs font-bold uppercase tracking-[0.18em] transition-colors">
                                        Book a Showing
                                    </a>
                                    <a href="#mls-sidebar-inquiry-card" class="rounded-lg w-full inline-flex items-center justify-center border border-white/25 hover:border-brand-lime text-white hover:text-brand-lime px-6 py-3 text-xs font-semibold uppercase tracking-[0.18em] transition-colors">
                                        Request Information
                                    </a>
                                </div>
                                <div class="mt-4 pt-4 border-t border-white/15">
                                    <p class="text-[11px] text-stone-300 font-light leading-relaxed">
                                        <span class="text-brand-lime font-semibold uppercase tracking-[0.14em] text-[10px] block mb-1">On Your Side of the Table</span>
                                        When you contact a listing agent directly, their primary legal duty is to protect the seller&rsquo;s price and terms. Booking through me puts an independent advocate in your corner for objective comps, honest advice, and strong negotiation.
                                    </p>
                                </div>
                            </div>
                        </div>

                        <!-- 2. Interactive Canadian Mortgage Calculator -->
                        ${
                            priceNum > 0
                                ? `
                            <div class="rounded-xl bg-[#050505] text-white p-6 border border-white/10 shadow-lg">
                                <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.24em] mb-1">Estimate Payments</span>
                                <h3 class="font-serif text-2xl font-light text-white mb-5">Mortgage Calculator</h3>
                                <div class="space-y-4">
                                    <div class="rounded-lg bg-white/5 border border-white/10 px-4 py-3 flex items-center justify-between text-xs">
                                        <span class="text-stone-400 uppercase tracking-[0.14em]">Purchase Price</span>
                                        <span class="font-serif text-lg text-white">${escapeHtml(formatCurrency(priceNum))}</span>
                                    </div>
                                    <div>
                                        <div class="flex items-center justify-between text-xs mb-2">
                                            <label for="mls-calc-rate" class="text-stone-400 uppercase tracking-[0.14em]">Interest Rate</label>
                                            <span id="mls-calc-rate-val" class="text-brand-lime font-semibold">${state.calcRatePct.toFixed(2)}%</span>
                                        </div>
                                        <input id="mls-calc-rate" type="range" min="3.00" max="7.50" step="0.05" value="${state.calcRatePct}" class="mls-rate-slider" />
                                    </div>
                                    <div>
                                        <div class="flex items-center justify-between text-xs mb-2">
                                            <label for="mls-calc-down-input" class="text-stone-400 uppercase tracking-[0.14em]">Down Payment</label>
                                            <span class="text-white font-medium"><span id="mls-calc-down-val">${escapeHtml(formatCurrency(initDownDollar))}</span> <span class="text-brand-lime text-[10px]">(<span id="mls-calc-down-pct">${Math.round(state.calcDownPct)}%</span>)</span></span>
                                        </div>
                                        <div class="grid grid-cols-5 gap-1.5 mb-2.5">
                                            ${[5, 10, 20, 35, 50].map((pct) => `<button type="button" data-calc-down="${pct}" class="rounded-md py-1.5 text-[11px] font-semibold border transition-colors cursor-pointer ${Math.abs(pct - state.calcDownPct) < 0.5 ? 'bg-brand-lime text-brand-navy border-brand-lime' : 'bg-white/5 text-stone-300 border-white/15 hover:border-brand-lime'}">${pct}%</button>`).join('')}
                                        </div>
                                        <div class="relative">
                                            <span class="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 text-xs">$</span>
                                            <input id="mls-calc-down-input" type="number" min="0" max="${Math.round(priceNum * 0.95)}" step="5000" value="${Math.round(initDownDollar)}" placeholder="Or enter exact equity ($)" class="w-full rounded-md bg-white/10 border border-white/20 focus:border-brand-lime focus:outline-none pl-7 pr-3 py-1.5 text-xs text-white placeholder-stone-400" />
                                        </div>
                                    </div>
                                    <div>
                                        <span class="block text-xs text-stone-400 uppercase tracking-[0.14em] mb-2">Amortization</span>
                                        <div class="grid grid-cols-5 gap-1.5">
                                            ${[10, 15, 20, 25, 30].map((yr) => `<button type="button" data-calc-amort="${yr}" class="rounded-md py-1.5 text-[11px] font-semibold border transition-colors cursor-pointer ${yr === state.calcAmortYears ? 'bg-brand-lime text-brand-navy border-brand-lime' : 'bg-white/5 text-stone-300 border-white/15 hover:border-brand-lime'}">${yr}y</button>`).join('')}
                                        </div>
                                    </div>
                                    <div class="pt-4 border-t border-white/15 text-center">
                                        <span class="block text-[10px] uppercase tracking-[0.22em] text-stone-400 mb-1">Est. Monthly Payment</span>
                                        <p id="mls-calc-monthly" class="font-serif text-4xl font-light text-brand-lime">${escapeHtml(formatCurrency(initMonthly))}</p>
                                        <p class="text-[10px] text-stone-500 font-light mt-2 leading-relaxed">Canadian semi-annual compounding estimate. Excludes CMHC, taxes &amp; utilities.</p>
                                        <a href="../tools/home-financing-toolkit/" class="inline-block mt-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-300 hover:text-brand-lime underline">Full Rent vs. Buy Toolkit &rarr;</a>
                                    </div>
                                </div>
                            </div>
                        `
                                : ''
                        }

                        <!-- 3. Inline "Ask About This Property" Quick Form -->
                        <div id="mls-sidebar-inquiry-card" class="scroll-mt-32 rounded-xl bg-stone-100 border border-stone-200 p-6 shadow-sm">
                            <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.24em] mb-1">Quick Question</span>
                            <h3 class="font-serif text-2xl font-light text-brand-navy mb-4">Ask About This Property</h3>
                            <form id="mls-sidebar-inquiry-form" action="https://api.web3forms.com/submit" method="POST" class="space-y-3">
                                <input type="hidden" name="access_key" value="${WEB3FORMS_KEY}">
                                <input type="hidden" name="subject" value="${escapeHtml(subjectLine)}">
                                <input type="hidden" name="from_name" value="KenMorgan.ca Property Detail Form">
                                <input type="hidden" name="listing_mls" value="${escapeHtml(listing.id || '')}">
                                <input type="hidden" name="listing_address" value="${escapeHtml(fullAddr)}">
                                <input type="checkbox" name="botcheck" class="hidden" style="display: none;" tabindex="-1" autocomplete="off">
                                <input type="text" name="name" required placeholder="Full Name *" class="rounded-lg w-full bg-white border border-stone-300 focus:border-brand-navy focus:outline-none px-3.5 py-2.5 text-sm font-light" />
                                <input type="email" name="email" required placeholder="Email Address *" class="rounded-lg w-full bg-white border border-stone-300 focus:border-brand-navy focus:outline-none px-3.5 py-2.5 text-sm font-light" />
                                <input type="tel" name="phone" placeholder="Phone Number" class="rounded-lg w-full bg-white border border-stone-300 focus:border-brand-navy focus:outline-none px-3.5 py-2.5 text-sm font-light" />
                                <textarea name="message" rows="3" required class="rounded-lg w-full bg-white border border-stone-300 focus:border-brand-navy focus:outline-none px-3.5 py-2.5 text-sm font-light resize-y">${escapeHtml(prefillMsg)}</textarea>
                                <button type="submit" class="rounded-full w-full bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy py-3 text-xs font-semibold uppercase tracking-[0.2em] transition-colors cursor-pointer">
                                    Send Inquiry
                                </button>
                                <div id="mls-sidebar-inquiry-status" class="hidden rounded-lg text-xs font-light px-3.5 py-2.5 border" role="status" aria-live="polite"></div>
                            </form>
                        </div>

                        <!-- 4. Official CREA Listing Source & Attribution Box -->
                        <div class="rounded-xl bg-white border border-stone-200 p-5 shadow-sm">
                            <div class="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-stone-100">
                                <div>
                                    <span class="block text-[10px] font-bold uppercase tracking-[0.22em] text-brand-lime mb-1">Listing Source</span>
                                    <p class="text-[11px] text-stone-500 font-light leading-snug">Listing data provided via CREA&rsquo;s Data Distribution Facility (DDF&reg;).</p>
                                </div>
                                <a
                                    href="${escapeHtml(realtorUrl)}"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="flex-shrink-0 block w-[90px] h-[90px] min-w-[90px] aspect-square hover:opacity-90 transition-opacity"
                                    aria-label="View MLS® ${escapeHtml(listing.id || '')} on REALTOR.ca® — Powered by REALTOR.ca®"
                                >
                                    <img src="${BADGE_URL}" alt="Powered by REALTOR.ca®" width="90" height="90" class="w-[90px] h-[90px] aspect-square object-contain" />
                                </a>
                            </div>
                            <div class="space-y-1.5 text-xs">
                                <p><span class="text-stone-400 font-light">Listing Brokerage:</span> <strong class="font-medium text-brand-navy">${escapeHtml(office)}</strong></p>
                                <p><span class="text-stone-400 font-light">Advertised By:</span> <strong class="font-medium text-brand-navy">Casora Realty Inc.</strong></p>
                                <p class="text-[10px] text-stone-400 font-light pt-2 leading-relaxed">
                                    MLS&reg;, Multiple Listing Service&reg;, and REALTOR&reg; are trademarks of The Canadian Real Estate Association (CREA).
                                </p>
                            </div>
                        </div>
                    </aside>
                </div>
            </div>

            ${locationSectionHtml}
            ${similarHtml}
        `;
    }

    // -----------------------------------------------------------------------
    // In-Page Direct Concierge & Showing Request Modal
    // -----------------------------------------------------------------------
    function openInquiryByKey(key) {
        const listing = findListingByKey(key);
        if (!listing || !el.inquiryModal || !el.inquiryForm) return;

        const photoUrl = getPrimaryPhoto(listing);
        const cleanAddr = formatCleanAddress(listing.address);
        const fullAddr = [cleanAddr, listing.city, listing.province].filter(Boolean).join(', ');
        const mlsId = listing.id ? String(listing.id) : '';
        const office = listing.office || 'MLS® Participating Brokerage';

        if (el.inquiryPropertyCard) {
            el.inquiryPropertyCard.innerHTML = `
                <p class="text-[9px] font-semibold uppercase tracking-[0.2em] text-brand-lime mb-2">Selected Property</p>
                <div class="w-full aspect-[4/3] rounded-lg bg-black/40 overflow-hidden mb-3">
                    <img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(cleanAddr)}" class="w-full h-full object-contain" />
                </div>
                <p class="font-serif text-xl font-light text-white leading-tight">${escapeHtml(formatCurrency(listing.price))}</p>
                <p class="text-xs font-medium text-stone-100 mt-1 leading-snug">${escapeHtml(cleanAddr)}</p>
                ${listing.city ? `<p class="text-[11px] text-stone-300 font-light">${escapeHtml(listing.city)}${listing.province ? `, ${escapeHtml(listing.province)}` : ''}</p>` : ''}
                ${mlsId ? `<p class="text-[10px] font-semibold uppercase tracking-[0.16em] text-brand-lime mt-2">MLS&reg; # ${escapeHtml(mlsId)}</p>` : ''}
                <p class="text-[10px] text-stone-400 font-light mt-1.5 leading-tight">Listed by: ${escapeHtml(office)}</p>
            `;
        }

        const subjectParts = ['Showing Request'];
        if (mlsId) subjectParts.push(`MLS® #${mlsId}`);
        if (fullAddr) subjectParts.push(fullAddr);
        if (el.inquirySubject) el.inquirySubject.value = `${subjectParts.join(' — ')} | KenMorgan.ca`;
        if (el.inquiryMls) el.inquiryMls.value = mlsId;
        if (el.inquiryAddress) el.inquiryAddress.value = fullAddr;
        const desc = fullAddr && mlsId ? `${fullAddr} (MLS® #${mlsId})` : fullAddr || `MLS® #${mlsId}`;
        if (el.inquiryMessage) el.inquiryMessage.value = `I would like to request more information / book a showing for ${desc}.`;

        if (el.inquiryStatus) {
            el.inquiryStatus.textContent = '';
            el.inquiryStatus.className = 'hidden rounded-lg text-xs sm:text-sm font-light px-4 py-3 border';
        }
        el.inquiryForm.classList.remove('hidden');
        el.inquirySuccess?.classList.add('hidden');
        el.inquiryModal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
        el.inquiryName?.focus();
    }

    function closeInquiryModal() {
        el.inquiryModal?.classList.add('hidden');
        document.body.style.overflow = '';
    }

    function showInquiryStatus(targetEl, message, tone) {
        if (!targetEl) return;
        targetEl.textContent = message;
        targetEl.className = 'rounded-lg text-xs sm:text-sm font-light px-4 py-3 border';
        if (tone === 'error') targetEl.classList.add('bg-red-50', 'border-red-300', 'text-red-900');
        else targetEl.classList.add('bg-lime-50', 'border-brand-lime', 'text-brand-navy');
    }

    async function handleModalInquirySubmit(event) {
        event.preventDefault();
        if (!el.inquiryForm) return;
        const submitBtn = el.inquiryForm.querySelector('button[type="submit"]');
        const originalHTML = submitBtn ? submitBtn.innerHTML : '';
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Sending...';
        }
        try {
            const response = await fetch('https://api.web3forms.com/submit', {
                method: 'POST',
                body: new FormData(el.inquiryForm),
                headers: { Accept: 'application/json' },
            });
            const data = await response.json();
            if (response.ok && data.success) {
                el.inquiryForm.reset();
                el.inquiryForm.classList.add('hidden');
                el.inquirySuccess?.classList.remove('hidden');
                el.inquiryContinue?.focus();
            } else {
                showInquiryStatus(el.inquiryStatus, data.message || 'Unable to send right now. Please call 905-630-1225.', 'error');
            }
        } catch (_) {
            showInquiryStatus(el.inquiryStatus, 'Connection error. Please call 905-630-1225.', 'error');
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = originalHTML;
            }
        }
    }

    async function handleSidebarInquirySubmit(form) {
        const statusEl = document.getElementById('mls-sidebar-inquiry-status');
        const submitBtn = form.querySelector('button[type="submit"]');
        const originalText = submitBtn ? submitBtn.textContent : '';
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Sending...';
        }
        try {
            const response = await fetch('https://api.web3forms.com/submit', {
                method: 'POST',
                body: new FormData(form),
                headers: { Accept: 'application/json' },
            });
            const data = await response.json();
            if (response.ok && data.success) {
                const doneCard = document.createElement('div');
                doneCard.className = 'text-center py-6 px-4 bg-stone-50 border border-stone-200 border-t-4 border-t-brand-lime space-y-2.5';
                doneCard.innerHTML = '<div class="w-10 h-10 mx-auto rounded-full bg-lime-50 border-2 border-brand-lime flex items-center justify-center text-brand-navy text-lg font-bold">&#10003;</div>'
                    + '<div class="text-[9.5px] font-bold uppercase tracking-[0.22em] text-brand-lime">Request Received</div>'
                    + '<div class="font-serif text-xl text-brand-navy">Your Note Is On Its Way!</div>'
                    + '<p class="text-xs text-slate-600 font-light leading-relaxed">Thank you for reaching out. I will follow up personally shortly.</p>';
                form.replaceWith(doneCard);
            } else {
                showInquiryStatus(statusEl, data.message || 'Unable to send right now. Please call 905-630-1225.', 'error');
            }
        } catch (_) {
            showInquiryStatus(statusEl, 'Connection error. Please call 905-630-1225.', 'error');
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = originalText;
            }
        }
    }

    // -----------------------------------------------------------------------
    // Events
    // -----------------------------------------------------------------------
    function bindEvents() {
        let searchTimer = null;
        el.searchInput?.addEventListener('input', () => {
            if ((el.searchInput.value || '').trim()) {
                state.activeCityFilter = '';
                document.querySelectorAll('.mls-area-pill').forEach((p) => {
                    p.classList.remove('bg-brand-navy', 'text-white', 'border-brand-lime');
                    p.classList.add('bg-white', 'text-brand-navy', 'border-stone-200');
                });
            }
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => applyFilters(true), 160);
        });
        const runSmartSearch = () => {
            const q = (el.searchInput?.value || '').trim();
            if (state.mode === 'canada' && q.length >= 2 && !/^[A-Z]?\d{6,}$/i.test(q)) {
                searchAnywhereInCanada(q);
                return;
            }
            applyFilters(true);
            if (q.length >= 2 && state.mode === 'local' && state.filteredListings.length === 0 && !/^[A-Z]?\d{6,}$/i.test(q)) {
                searchAnywhereInCanada(q);
            }
        };
        el.searchInput?.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                runSmartSearch();
            }
        });
        el.applyBtn?.addEventListener('click', runSmartSearch);

        el.citySelect?.addEventListener('change', () => {
            const chosen = (el.citySelect.value || '').trim();
            if (chosen && Object.prototype.hasOwnProperty.call(EXTENDED_LIVE_CITIES, chosen)) {
                // Seamlessly switch to live Canada proxy & zoom straight to the chosen extended community
                const [lat, lng, zoom] = EXTENDED_LIVE_CITIES[chosen];
                setView('map', true);
                setTimeout(() => {
                    if (state.mode !== 'canada') {
                        el.modeCanadaBtn?.click();
                    }
                    setTimeout(() => {
                        if (state.map) state.map.setView([lat, lng], zoom);
                        fetchCanadaViewportListings(true);
                    }, 180);
                }, 80);
                return;
            }
            if (state.mode === 'canada') {
                // Switch seamlessly back to Halton & Hamilton and show the chosen city on the map
                state.mode = 'local';
                const activeCls = ['bg-brand-navy', 'text-white'];
                const inactiveCls = ['text-brand-navy', 'hover:text-brand-lime'];
                if (el.modeLocalBtn) {
                    el.modeLocalBtn.setAttribute('aria-pressed', 'true');
                    el.modeLocalBtn.classList.remove(...inactiveCls);
                    el.modeLocalBtn.classList.add(...activeCls);
                }
                if (el.modeCanadaBtn) {
                    el.modeCanadaBtn.setAttribute('aria-pressed', 'false');
                    el.modeCanadaBtn.classList.remove(...activeCls);
                    el.modeCanadaBtn.classList.add(...inactiveCls);
                }
                el.canadaJumpBar?.classList.add('hidden');
                updateLastUpdatedLabel();
                applyFilters(true);
                if (state.view === 'map' && state.map) {
                    setTimeout(() => state.map.invalidateSize(), 60);
                }
                return;
            }
            applyFilters(true);
        });

        [el.priceSelect, el.bedsSelect, el.typeSelect, el.sortSelect].forEach((control) => {
            control?.addEventListener('change', () => applyFilters(true));
        });

        el.resetBtn?.addEventListener('click', resetFilters);

        // 16-Area Quick-Jump Pills
        const areaPills = Array.from(document.querySelectorAll('.mls-area-pill'));
        const setActiveAreaPill = (areaName) => {
            areaPills.forEach((p) => {
                const isActive = areaName && (p.getAttribute('data-quick-area') || '').toLowerCase() === areaName.toLowerCase();
                p.classList.toggle('bg-brand-navy', isActive);
                p.classList.toggle('text-white', isActive);
                p.classList.toggle('border-brand-lime', isActive);
                p.classList.toggle('bg-white', !isActive);
                p.classList.toggle('text-brand-navy', !isActive);
                p.classList.toggle('border-stone-200', !isActive);
            });
        };
        areaPills.forEach((pill) => {
            pill.addEventListener('click', () => {
                const area = (pill.getAttribute('data-quick-area') || '').trim();
                if (!area) return;
                setActiveAreaPill(area);
                if (Object.prototype.hasOwnProperty.call(EXTENDED_LIVE_CITIES, area)) {
                    const [lat, lng, zoom] = EXTENDED_LIVE_CITIES[area];
                    if (el.searchInput) el.searchInput.value = '';
                    state.activeCityFilter = '';
                    fetchCanadaByCenter(lat, lng, area, zoom);
                } else {
                    state.activeCityFilter = area;
                    if (el.searchInput) el.searchInput.value = '';
                    syncAlertFormLocation(area);
                    if (state.mode === 'canada') setMode('local');
                    applyFilters(true);
                    document.getElementById('mls-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            });
        });
        el.resetBtn?.addEventListener('click', () => setActiveAreaPill(''));

        // Floating Show Map / Show Grid Pill (Airbnb-style while scrolling inside #mls-search)
        const floatingToggle = document.getElementById('mls-floating-view-toggle');
        const floatingLabel = document.getElementById('mls-floating-view-label');
        const floatingIcon = document.getElementById('mls-floating-view-icon');
        const searchSection = document.getElementById('mls-search');
        const syncFloatingPill = () => {
            if (!floatingToggle || !searchSection) return;
            const inDetail = Boolean(state.activeListing);
            const rect = searchSection.getBoundingClientRect();
            const show = !inDetail && rect.top < -240 && rect.bottom > 220;
            floatingToggle.classList.toggle('opacity-0', !show);
            floatingToggle.classList.toggle('pointer-events-none', !show);
            if (floatingLabel) floatingLabel.textContent = state.view === 'map' ? 'Show Grid' : 'Show Map';
            if (floatingIcon) floatingIcon.innerHTML = state.view === 'map' ? '&#8862;' : '&#128506;';
        };
        window.addEventListener('scroll', syncFloatingPill, { passive: true });
        floatingToggle?.addEventListener('click', () => {
            const nextView = state.view === 'map' ? 'grid' : 'map';
            setView(nextView);
            if (nextView === 'map' && state.mode === 'canada' && Array.isArray(state.canadaPendingCenter) && state.map) {
                const [pLat, pLng, pZoom] = state.canadaPendingCenter;
                setTimeout(() => {
                    state.map.invalidateSize();
                    state.map.setView([pLat, pLng], pZoom || 12);
                }, 80);
            }
            syncFloatingPill();
            if (nextView === 'map') {
                document.getElementById('mls-map-wrapper')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } else {
                document.getElementById('mls-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
        el.viewGridBtn?.addEventListener('click', () => { setView('grid'); syncFloatingPill(); });
        el.viewMapBtn?.addEventListener('click', () => {
            setView('map');
            if (state.mode === 'canada' && Array.isArray(state.canadaPendingCenter) && state.map) {
                const [pLat, pLng, pZoom] = state.canadaPendingCenter;
                setTimeout(() => {
                    state.map.invalidateSize();
                    state.map.setView([pLat, pLng], pZoom || 12);
                }, 80);
            }
            syncFloatingPill();
        });
        el.modeLocalBtn?.addEventListener('click', () => setMode('local'));
        el.modeCanadaBtn?.addEventListener('click', () => setMode('canada'));
        el.canadaRefreshBtn?.addEventListener('click', () => fetchCanadaViewportListings(true));

        document.querySelectorAll('[data-canada-jump]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (!state.map) return;
                const [lat, lng, zoom] = btn.getAttribute('data-canada-jump').split(',').map(Number);
                if (Number.isFinite(lat) && Number.isFinite(lng)) {
                    state.map.setView([lat, lng], zoom || 12);
                }
            });
        });

        // Intercept top-nav "Listings" link when viewing a property detail to return smoothly
        document.querySelectorAll('header a[href="../listings/"]').forEach((link) => {
            link.addEventListener('click', (event) => {
                if (state.activeListing) {
                    event.preventDefault();
                    closeDetailView(false);
                }
            });
        });

        // Browser Back / Forward navigation
        window.addEventListener('popstate', () => {
            const listingId = (new URLSearchParams(window.location.search).get('listing') || '').trim();
            if (listingId) {
                openDetailByKey(listingId, 'none');
            } else if (state.activeListing) {
                closeDetailView(true);
            }
        });

        // Live mortgage calculator rate slider
        document.addEventListener('input', (event) => {
            if (event.target && event.target.id === 'mls-calc-rate') {
                state.calcRatePct = Number(event.target.value) || 4.79;
                updateMortgageReadout();
            } else if (event.target && event.target.id === 'mls-calc-down-input' && state.activeListing) {
                const price = Number(state.activeListing.price) || 0;
                const val = Math.max(0, Number(event.target.value) || 0);
                if (price > 0) {
                    state.calcDownPct = Math.min(95, Math.max(0, (val / price) * 100));
                    updateMortgageReadout();
                }
            }
        });

        // Inline sidebar form submission
        document.addEventListener('submit', async (event) => {
            if (event.target && event.target.id === 'mls-sidebar-inquiry-form') {
                event.preventDefault();
                handleSidebarInquirySubmit(event.target);
                return;
            }
            if (event.target && event.target.id === 'oh-gate-form') {
                event.preventDefault();
                const form = event.target;
                const btn = document.getElementById('oh-gate-submit');
                const statusEl = document.getElementById('oh-gate-status');
                const ov = document.getElementById('oh-gate-overlay');
                const reopenBtn = document.getElementById('oh-reopen-overlay-btn');
                if (btn) { btn.disabled = true; btn.textContent = 'Signing in…'; }
                try {
                    const resp = await fetch('https://api.web3forms.com/submit', {
                        method: 'POST',
                        body: new FormData(form),
                        headers: { Accept: 'application/json' },
                    });
                    const data = await resp.json();
                    if (resp.ok && data.success) {
                        if (state.activeListing) {
                            try { sessionStorage.setItem(`km_oh_unlocked_${state.activeListing.id || state.activeListing.key || 'open'}`, '1'); } catch (_) {}
                        }
                        if (ov) {
                            ov.style.opacity = '0';
                            setTimeout(() => { ov.classList.add('hidden'); ov.classList.remove('flex'); ov.style.opacity = ''; }, 380);
                        }
                        if (reopenBtn) { reopenBtn.classList.remove('hidden'); reopenBtn.classList.add('inline-flex'); }
                    } else if (statusEl) {
                        statusEl.textContent = data.message || 'Could not submit right now — please tap "Just browsing" to view the listing.';
                        statusEl.className = 'rounded-lg text-xs font-light px-3 py-2 border text-center bg-red-50 text-red-700 border-red-200';
                    }
                } catch (_) {
                    if (statusEl) {
                        statusEl.textContent = 'Connection issue — tap "Just browsing" to view the listing immediately.';
                        statusEl.className = 'rounded-lg text-xs font-light px-3 py-2 border text-center bg-red-50 text-red-700 border-red-200';
                    }
                } finally {
                    if (btn) { btn.disabled = false; btn.textContent = 'Sign In to View Full Listing →'; }
                }
            }
        });

        // Keyboard activation for clickable listing cards
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                const card = event.target.closest?.('article[data-action="open-detail"]');
                if (card) {
                    event.preventDefault();
                    openDetailByKey(card.getAttribute('data-listing-key'), 'push');
                    return;
                }
            }
            if (state.lightboxOpen) {
                if (event.key === 'Escape') closeLightbox();
                else if (event.key === 'ArrowLeft') stepActivePhoto(-1);
                else if (event.key === 'ArrowRight') stepActivePhoto(1);
                return;
            }
            if (el.inquiryModal && !el.inquiryModal.classList.contains('hidden')) {
                if (event.key === 'Escape') closeInquiryModal();
            }
        });

        // Delegated clicks across cards, map popups, detail view, pagination
        document.addEventListener('click', (event) => {
            if (event.target.closest('#oh-gate-skip')) {
                const ov = document.getElementById('oh-gate-overlay');
                const reopenBtn = document.getElementById('oh-reopen-overlay-btn');
                if (state.activeListing) {
                    try { sessionStorage.setItem(`km_oh_unlocked_${state.activeListing.id || state.activeListing.key || 'open'}`, '1'); } catch (_) {}
                }
                if (ov) {
                    ov.style.opacity = '0';
                    setTimeout(() => { ov.classList.add('hidden'); ov.classList.remove('flex'); ov.style.opacity = ''; }, 320);
                }
                if (reopenBtn) { reopenBtn.classList.remove('hidden'); reopenBtn.classList.add('inline-flex'); }
                return;
            }
            if (event.target.closest('#oh-reopen-overlay-btn')) {
                const ov = document.getElementById('oh-gate-overlay');
                if (ov) { ov.classList.remove('hidden'); ov.classList.add('flex'); ov.style.opacity = '1'; }
                return;
            }
            const calcDownBtn = event.target.closest('[data-calc-down]');
            if (calcDownBtn) {
                state.calcDownPct = Number(calcDownBtn.getAttribute('data-calc-down')) || 20;
                updateMortgageReadout();
                return;
            }
            const calcAmortBtn = event.target.closest('[data-calc-amort]');
            if (calcAmortBtn) {
                state.calcAmortYears = Number(calcAmortBtn.getAttribute('data-calc-amort')) || 25;
                updateMortgageReadout();
                return;
            }

            const target = event.target.closest('[data-action]');
            if (!target) return;
            const action = target.getAttribute('data-action');

            if (action === 'prefill-inquiry') {
                event.preventDefault();
                const msg = target.getAttribute('data-msg') || '';
                const card = document.getElementById('mls-sidebar-inquiry-card');
                const form = document.getElementById('mls-sidebar-inquiry-form');
                if (form) {
                    const ta = form.querySelector('textarea[name="message"]');
                    if (ta && msg) ta.value = msg;
                }
                if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
                setTimeout(() => {
                    const nameInp = form?.querySelector('input[name="name"]');
                    if (nameInp) nameInp.focus({ preventScroll: true });
                }, 480);
                return;
            }
            if (action === 'open-detail') {
                event.preventDefault();
                openDetailByKey(target.getAttribute('data-listing-key'), 'push');
            } else if (action === 'close-detail') {
                event.preventDefault();
                closeDetailView(false);
            } else if (action === 'open-inquiry') {
                event.preventDefault();
                openInquiryByKey(target.getAttribute('data-listing-key'));
            } else if (action === 'search-canada-live') {
                event.preventDefault();
                searchAnywhereInCanada(target.getAttribute('data-query') || '');
            } else if (action === 'reset-filters') {
                event.preventDefault();
                resetFilters();
            } else if (action === 'goto-page') {
                event.preventDefault();
                const page = parseInt(target.getAttribute('data-page') || '1', 10);
                if (Number.isFinite(page) && page >= 1) {
                    state.currentPage = page;
                    renderGrid();
                    document.getElementById('mls-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            } else if (action === 'detail-prev') {
                stepActivePhoto(-1);
            } else if (action === 'detail-next') {
                stepActivePhoto(1);
            } else if (action === 'detail-thumb') {
                const idx = parseInt(target.getAttribute('data-photo-index') || '0', 10);
                if (Number.isFinite(idx)) {
                    state.activePhotoIndex = idx;
                    syncActivePhotoUI();
                }
            } else if (action === 'open-lightbox') {
                openLightbox();
            } else if (action === 'toggle-remarks') {
                const remarksEl = document.getElementById('mls-remarks-text');
                const fadeEl = document.getElementById('mls-remarks-fade');
                if (remarksEl) {
                    const expanded = remarksEl.getAttribute('data-expanded') === 'true';
                    remarksEl.setAttribute('data-expanded', String(!expanded));
                    remarksEl.classList.toggle('max-h-36', expanded);
                    remarksEl.classList.toggle('overflow-hidden', expanded);
                    fadeEl?.classList.toggle('hidden', !expanded);
                    target.innerHTML = expanded ? 'Read More &darr;' : 'Show Less &uarr;';
                }
            } else if (action === 'goto-area-alerts') {
                event.preventDefault();
                const cityName = (target.getAttribute('data-city') || '').trim();
                const modal = document.getElementById('mls-quick-alert-modal');
                if (modal) {
                    const cityInput = document.getElementById('mls-qa-city');
                    const subjInput = document.getElementById('mls-qa-subject');
                    const heading = document.getElementById('mls-qa-heading');
                    const formEl = document.getElementById('mls-qa-form');
                    const succEl = document.getElementById('mls-qa-success');
                    const statusEl = document.getElementById('mls-qa-status');
                    if (cityInput) cityInput.value = cityName || 'Halton & Hamilton';
                    if (heading) heading.textContent = cityName ? `${cityName} Listing Alerts` : 'New Listing Alerts';
                    if (subjInput) subjInput.value = `Market Alert Request — ${cityName || 'Halton & Hamilton'} | KenMorgan.ca`;
                    if (formEl) formEl.classList.remove('hidden');
                    if (succEl) succEl.classList.add('hidden');
                    if (statusEl) { statusEl.classList.add('hidden'); statusEl.textContent = ''; }
                    modal.classList.remove('hidden');
                    setTimeout(() => document.getElementById('mls-qa-name')?.focus(), 80);
                    return;
                }
                closeDetailView(false);
                if (cityName) syncAlertFormLocation(cityName);
                setTimeout(() => {
                    document.getElementById('buyer-alerts')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 140);
            } else if (action === 'share-listing') {
                const targetMenu = event.target.closest('.relative')?.querySelector('.mls-share-menu') || document.getElementById('mls-share-menu');
                const wasOpen = targetMenu && !targetMenu.classList.contains('hidden');
                document.querySelectorAll('.mls-share-menu').forEach((m) => m.classList.add('hidden'));
                if (targetMenu && !wasOpen) targetMenu.classList.remove('hidden');
            } else if (action === 'copy-listing-url') {
                const labelEl = event.target.closest('.relative')?.querySelector('#mls-share-label, #mls-share-label-bar') || document.getElementById('mls-share-label-bar') || document.getElementById('mls-share-label');
                const prevText = labelEl ? labelEl.textContent : 'Share Link';
                const showCopied = () => {
                    document.querySelectorAll('.mls-share-menu').forEach((m) => m.classList.add('hidden'));
                    if (labelEl) {
                        labelEl.textContent = '✓ Link Copied!';
                        setTimeout(() => { labelEl.textContent = prevText; }, 2400);
                    }
                };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(window.location.href).then(showCopied).catch(() => {
                        const tmp = document.createElement('textarea');
                        tmp.value = window.location.href;
                        document.body.appendChild(tmp);
                        tmp.select();
                        document.execCommand('copy');
                        tmp.remove();
                        showCopied();
                    });
                } else {
                    const tmp = document.createElement('textarea');
                    tmp.value = window.location.href;
                    document.body.appendChild(tmp);
                    tmp.select();
                    document.execCommand('copy');
                    tmp.remove();
                    showCopied();
                }
            } else if (action === 'owner-copy-single-card') {
                document.querySelectorAll('.mls-share-menu').forEach((m) => m.classList.add('hidden'));
                const it = state.activeListing;
                if (!it) return;
                const addr = [it.address, it.city, it.province || 'ON'].filter(Boolean).join(', ');
                const priceTxt = formatCurrency(it.price);
                const specs = [it.beds != null ? `${it.beds} Bed` : '', it.baths != null ? `${it.baths} Bath` : '', it.sqft ? `${Number(it.sqft).toLocaleString('en-CA')} Sq Ft` : ''].filter(Boolean).join(' · ');
                const imgUrl = getPrimaryPhoto(it);
                const pageUrl = `${window.location.origin}/listings/?listing=${encodeURIComponent(it.id || it.key || '')}`;
                const richHtml = `<table cellpadding="0" cellspacing="0" border="0" style="max-width:520px;width:100%;font-family:Arial,Helvetica,sans-serif;border:1px solid #e5e7eb;border-top:4px solid #A4C214;border-radius:8px;overflow:hidden;background:#ffffff;">${imgUrl ? `<tr><td style="padding:0;"><a href="${escapeHtml(pageUrl)}"><img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(addr)}" style="width:100%;max-height:260px;object-fit:cover;display:block;border:0;" /></a></td></tr>` : ''}<tr><td style="padding:18px 22px 12px 22px;"><div style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#A4C214;margin-bottom:4px;">Hand-Picked For You</div><div style="font-family:Georgia,serif;font-size:21px;color:#002A5C;margin-bottom:4px;">${escapeHtml(addr)}</div><div style="font-size:16px;font-weight:700;color:#002A5C;margin-bottom:6px;">${escapeHtml(priceTxt)}${specs ? ` <span style="font-size:12px;font-weight:400;color:#64748b;">&nbsp;&middot;&nbsp;${escapeHtml(specs)}</span>` : ''}</div><div style="font-size:12px;color:#475569;line-height:1.5;margin-bottom:14px;">Explore every photo, Street View, neighbourhood highlights, and the live mortgage calculator &mdash; zero login required.</div><a href="${escapeHtml(pageUrl)}" style="display:inline-block;background:#002A5C;color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;padding:11px 20px;border-radius:6px;">View Full Property Showcase &rarr;</a></td></tr><tr><td style="padding:10px 22px 14px 22px;font-size:11px;color:#64748b;border-top:1px solid #f1f5f9;">Ken Morgan, REALTOR&reg; &middot; Sales Representative &middot; Casora Realty Inc., Brokerage &middot; 905-630-1225</td></tr></table>`;
                const plainTxt = `${addr} — ${priceTxt}${specs ? ` (${specs})` : ''}\n${pageUrl}\n\nKen Morgan, REALTOR® | Sales Representative | Casora Realty Inc., Brokerage | 905-630-1225`;
                if (window.ClipboardItem && navigator.clipboard?.write) {
                    const ci = new ClipboardItem({
                        'text/html': new Blob([richHtml], { type: 'text/html' }),
                        'text/plain': new Blob([plainTxt], { type: 'text/plain' }),
                    });
                    navigator.clipboard.write([ci]).catch(() => navigator.clipboard?.writeText(plainTxt));
                } else {
                    navigator.clipboard?.writeText(plainTxt).catch(() => {});
                }
                const labelEl = document.getElementById('mls-share-label') || document.getElementById('mls-share-label-bar');
                if (labelEl) {
                    const prev = labelEl.textContent;
                    labelEl.textContent = '✓ Card Copied!';
                    setTimeout(() => { labelEl.textContent = prev; }, 2200);
                }
            } else if (action === 'native-share-listing') {
                const menu = document.getElementById('mls-share-menu');
                if (menu) menu.classList.add('hidden');
                if (navigator.share) {
                    navigator.share({
                        title: state.activeListing ? `${state.activeListing.address || 'Property Listing'} — KenMorgan.ca` : 'Property Listing — KenMorgan.ca',
                        text: 'Take a look at this home I found on KenMorgan.ca:',
                        url: window.location.href,
                    }).catch(() => {});
                } else {
                    const labelEl = document.getElementById('mls-share-label-bar') || document.getElementById('mls-share-label');
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(window.location.href).then(() => {
                            if (labelEl) {
                                labelEl.textContent = '✓ Link Copied!';
                                setTimeout(() => { labelEl.textContent = 'Share Link'; }, 2400);
                            }
                        }).catch(() => {});
                    }
                }
            }
        });

        // Lightbox controls
        el.lightboxClose?.addEventListener('click', closeLightbox);
        el.lightboxPrev?.addEventListener('click', () => stepActivePhoto(-1));
        el.lightboxNext?.addEventListener('click', () => stepActivePhoto(1));
        el.lightbox?.addEventListener('click', (event) => {
            if (event.target === el.lightbox) closeLightbox();
        });

        // Inquiry Modal controls
        el.inquiryClose?.addEventListener('click', closeInquiryModal);
        el.inquiryCancel?.addEventListener('click', closeInquiryModal);
        el.inquiryContinue?.addEventListener('click', closeInquiryModal);
        el.inquiryModal?.addEventListener('click', (event) => {
            if (event.target === el.inquiryModal) closeInquiryModal();
        });
        el.inquiryForm?.addEventListener('submit', handleModalInquirySubmit);
    }

    // =========================================================================
    // LAYER 1 & 2: SAVED HOMES, RECENTLY VIEWED & MORE FILTERS (ADDITIVE)
    // =========================================================================
    const KM_SAVED_KEY = 'km_saved_listings_v1';
    const KM_RECENT_KEY = 'km_recent_listings_v1';

    function readJsonList(key) {
        try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; }
    }
    function writeJsonList(key, arr) {
        try { localStorage.setItem(key, JSON.stringify(arr)); } catch (_) {}
    }
    function compactListing(item) {
        return {
            key: String(item.key || item.id || ''),
            id: String(item.id || ''),
            address: String(formatCleanAddress(item.address || '')),
            city: String(item.city || ''),
            price: Number(item.price) || 0,
            beds: item.beds ?? '',
            baths: item.baths ?? '',
            photo: getListingPhotos(item)[0] || PLACEHOLDER_IMG,
        };
    }
    function isListingSaved(key) {
        const k = String(key || '');
        if (!k) return false;
        return readJsonList(KM_SAVED_KEY).some((x) => x.key === k || (x.id && x.id === k));
    }
    function updateSavedCount() {
        const c = document.getElementById('mls-saved-count');
        if (c) c.textContent = String(readJsonList(KM_SAVED_KEY).length);
    }
    function toggleSaveByKey(key) {
        const k = String(key || '');
        if (!k) return;
        const saved = readJsonList(KM_SAVED_KEY);
        const idx = saved.findIndex((x) => x.key === k || (x.id && x.id === k));
        if (idx >= 0) {
            saved.splice(idx, 1);
        } else {
            const found = state.allListings.find((x) => String(x.key || x.id) === k || String(x.id) === k) || state.activeListing;
            if (!found) return;
            saved.unshift(compactListing(found));
        }
        writeJsonList(KM_SAVED_KEY, saved);
        updateSavedCount();
        document.querySelectorAll(`[data-action="toggle-save"][data-listing-key="${CSS.escape(k)}"]`).forEach((btn) => {
            const on = isListingSaved(k);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            const lbl = btn.querySelector('.km-save-label');
            const ht = btn.querySelector('.km-save-heart');
            if (lbl && ht) {
                ht.innerHTML = on ? '&#9829;' : '&#9825;';
                ht.classList.toggle('text-rose-500', on);
                ht.classList.toggle('text-stone-400', !on);
                lbl.textContent = on ? 'Saved' : 'Save';
            } else {
                btn.innerHTML = on ? '&#9829;' : '&#9825;';
                btn.classList.toggle('text-rose-400', on);
                btn.classList.toggle('text-white/90', !on);
            }
        });
    }
    function renderSavedModal() {
        const list = document.getElementById('mls-saved-list');
        if (!list) return;
        const saved = readJsonList(KM_SAVED_KEY);
        if (!saved.length) {
            list.innerHTML = '<div class="text-center py-10 text-stone-500 text-sm font-light">No homes saved yet. Tap the <span class="text-rose-500">&#9825;</span> heart icon on any listing to bookmark it here.</div>';
            return;
        }
        list.innerHTML = saved.map((s) => `
            <div class="flex items-center gap-4 border border-stone-200 rounded-xl p-3 bg-white hover:border-brand-lime transition-colors">
                <img src="${escapeHtml(s.photo || PLACEHOLDER_IMG)}" alt="${escapeHtml(s.address)}" class="w-24 h-16 object-cover rounded-lg bg-brand-navy shrink-0" />
                <div class="min-w-0 flex-1">
                    <p class="font-serif text-base text-brand-navy truncate">${escapeHtml(s.address || 'Listing')}</p>
                    <p class="text-xs text-stone-500">${escapeHtml(s.city)} &middot; <strong class="text-brand-navy">${escapeHtml(formatCurrency(s.price))}</strong>${s.id ? ` &middot; MLS&reg; ${escapeHtml(s.id)}` : ''}</p>
                </div>
                <button type="button" data-action="saved-ask" data-listing-key="${escapeHtml(s.key || s.id)}" class="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-lime hover:text-brand-navy px-2 py-1 cursor-pointer">Ask Ken</button>
                <button type="button" data-action="saved-open" data-listing-key="${escapeHtml(s.key || s.id)}" class="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-navy hover:text-brand-lime px-2 py-1 cursor-pointer">View</button>
                <button type="button" data-action="saved-remove" data-listing-key="${escapeHtml(s.key || s.id)}" aria-label="Remove saved home" class="text-stone-400 hover:text-rose-500 text-lg px-2 cursor-pointer">&times;</button>
            </div>
        `).join('');
    }
    function recordRecentlyViewed(item) {
        if (!item) return;
        const c = compactListing(item);
        if (!c.key && !c.id) return;
        const recent = readJsonList(KM_RECENT_KEY).filter((x) => x.key !== c.key && (!c.id || x.id !== c.id));
        recent.unshift(c);
        writeJsonList(KM_RECENT_KEY, recent.slice(0, 6));
        renderRecentlyViewed();
    }
    function renderRecentlyViewed() {
        const sec = document.getElementById('mls-recently-viewed');
        const grid = document.getElementById('mls-recent-grid');
        if (!sec || !grid) return;
        const recent = readJsonList(KM_RECENT_KEY);
        if (!recent.length) { sec.classList.add('hidden'); return; }
        sec.classList.remove('hidden');
        grid.innerHTML = recent.map((s) => `
            <button type="button" data-action="recent-open" data-listing-key="${escapeHtml(s.key || s.id)}" class="text-left group rounded-xl overflow-hidden bg-stone-50 border border-stone-200 hover:border-brand-lime transition-colors cursor-pointer">
                <div class="aspect-[3/2] bg-brand-navy overflow-hidden">
                    <img src="${escapeHtml(s.photo || PLACEHOLDER_IMG)}" alt="${escapeHtml(s.address)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                </div>
                <div class="p-2.5">
                    <p class="text-xs font-semibold text-brand-navy truncate">${escapeHtml(formatCurrency(s.price))}</p>
                    <p class="text-[11px] text-stone-500 truncate">${escapeHtml(s.address || s.city)}</p>
                </div>
            </button>
        `).join('');
    }
    function getMoreFilters() {
        const val = (id) => (document.getElementById(id)?.value || '').trim();
        const chk = (id) => !!document.getElementById(id)?.checked;
        return {
            baths: parseFloat(val('mls-mf-baths')) || 0,
            sqftMin: parseInt(val('mls-mf-sqft-min'), 10) || 0,
            sqftMax: parseInt(val('mls-mf-sqft-max'), 10) || 0,
            days: parseInt(val('mls-mf-days'), 10) || 0,
            style: val('mls-mf-style').toLowerCase(),
            condoMax: parseFloat(val('mls-mf-condo-max')) || 0,
            taxMax: parseFloat(val('mls-mf-tax-max')) || 0,
            yearMin: parseInt(val('mls-mf-year-min'), 10) || 0,
            garage: chk('mls-mf-garage'),
            pool: chk('mls-mf-pool'),
            fireplace: chk('mls-mf-fireplace'),
            waterfront: chk('mls-mf-waterfront'),
            basement: chk('mls-mf-basement'),
        };
    }
    function syncCoreFiltersToPanel() {
        const mfCity = document.getElementById('mls-mf-city');
        const mfPrice = document.getElementById('mls-mf-price');
        const mfBeds = document.getElementById('mls-mf-beds');
        const mfType = document.getElementById('mls-mf-type');
        if (mfCity) {
            const targetCity = (state.activeCityFilter || el.citySelect?.value || '').trim();
            const opt = Array.from(mfCity.options).find((o) => o.value.toLowerCase() === targetCity.toLowerCase());
            mfCity.value = opt ? opt.value : '';
        }
        if (mfPrice && el.priceSelect) mfPrice.value = el.priceSelect.value || '';
        if (mfBeds && el.bedsSelect) mfBeds.value = el.bedsSelect.value || '0';
        if (mfType && el.typeSelect) mfType.value = el.typeSelect.value || '';
        updateMoreFiltersBadge();
    }
    function highlightActiveFilters(activeCount) {
        const panelSelects = [
            ['mls-mf-city', (v) => v !== ''],
            ['mls-mf-price', (v) => v !== ''],
            ['mls-mf-beds', (v) => v !== '' && v !== '0'],
            ['mls-mf-baths', (v) => v !== ''],
            ['mls-mf-type', (v) => v !== ''],
            ['mls-mf-sqft-min', (v) => v !== ''],
            ['mls-mf-sqft-max', (v) => v !== ''],
            ['mls-mf-style', (v) => v !== ''],
            ['mls-mf-year-min', (v) => v !== ''],
            ['mls-mf-days', (v) => v !== ''],
            ['mls-mf-condo-max', (v) => v !== ''],
            ['mls-mf-tax-max', (v) => v !== ''],
        ];
        panelSelects.forEach(([id, isActive]) => {
            const node = document.getElementById(id);
            if (!node) return;
            node.classList.toggle('km-filter-active', isActive(String(node.value || '').trim()));
        });
        const cityActive = (state.activeCityFilter || el.citySelect?.value || '').trim().toLowerCase();
        document.querySelectorAll('.mls-area-pill').forEach((p) => {
            const match = cityActive && (p.getAttribute('data-quick-area') || '').toLowerCase() === cityActive;
            p.classList.toggle('km-pill-glow', !!match);
        });
        const saveToggle = document.getElementById('mls-saved-searches-toggle');
        if (saveToggle) saveToggle.classList.toggle('km-save-active', activeCount > 0);
        const mfSave = document.getElementById('mls-mf-save');
        if (mfSave) mfSave.classList.toggle('km-save-active', activeCount > 0);
    }
    function updateMoreFiltersBadge() {
        const mf = getMoreFilters();
        const coreCount = [
            (state.activeCityFilter || el.citySelect?.value || '').trim(),
            (el.priceSelect?.value || '').trim(),
            el.bedsSelect && el.bedsSelect.value !== '0' && el.bedsSelect.value !== '' ? el.bedsSelect.value : '',
            (el.typeSelect?.value || '').trim(),
        ].filter(Boolean).length;
        const count = coreCount + [mf.baths, mf.sqftMin, mf.sqftMax, mf.days, mf.style, mf.condoMax, mf.taxMax, mf.yearMin, mf.garage, mf.pool, mf.fireplace, mf.waterfront, mf.basement].filter(Boolean).length;
        const badge = document.getElementById('mls-more-filters-count');
        if (badge) { badge.textContent = String(count); badge.classList.toggle('hidden', count === 0); }
        highlightActiveFilters(count);
    }
    function matchesMoreFilters(item, mf) {
        if (!mf) return true;
        if (mf.baths > 0) { const b = Number(item.baths); if (!Number.isFinite(b) || b < mf.baths) return false; }
        if (mf.sqftMin > 0) { const sq = Number(item.sqft); if (!Number.isFinite(sq) || sq < mf.sqftMin) return false; }
        if (mf.sqftMax > 0) { const sq = Number(item.sqft); if (!Number.isFinite(sq) || sq <= 0 || sq > mf.sqftMax) return false; }
        if (mf.days > 0) {
            const dt = Date.parse(item.listed_date || item.modified || '');
            if (!dt || (Date.now() - dt) > mf.days * 86400000) return false;
        }
        if (mf.style) {
            const st = String(item.style || '').toLowerCase();
            const stories = Number(item.stories) || 0;
            const rmLow = String(item.remarks || '').toLowerCase();
            if (mf.style === 'bungalow' && !st.includes('bungalow')) return false;
            else if (mf.style === '1.5-storey' && stories !== 1.5) return false;
            else if (mf.style === '2-storey' && stories !== 2 && stories !== 2.5) return false;
            else if (mf.style === '3-storey' && stories !== 3) return false;
            else if (mf.style === 'contemporary' && !st.includes('contemporary')) return false;
            else if (mf.style === 'cape-cod' && !st.includes('cape cod')) return false;
            else if (mf.style === 'split' && !(st.includes('multi-level') || /backsplit|sidesplit|multi-?level/.test(rmLow))) return false;
            else if (mf.style === 'condo' && !(Number(item.condo_fee) > 0 && /single family|multi-family|other/i.test(String(item.property_type || '')))) return false;
        }
        if (mf.condoMax > 0) { const cf = Number(item.condo_fee); if (!Number.isFinite(cf) || cf <= 0 || cf > mf.condoMax) return false; }
        if (mf.taxMax > 0) { const tx = Number(item.tax_annual); if (!Number.isFinite(tx) || tx <= 0 || tx > mf.taxMax) return false; }
        if (mf.yearMin > 0) { const yr = parseInt(item.year_built, 10); if (!Number.isFinite(yr) || yr < mf.yearMin) return false; }
        const rm = String(item.remarks || '');
        if (mf.garage && !(item.garage || /garage/i.test(String(item.parking_features || '') + ' ' + rm))) return false;
        if (mf.pool && !(item.pool || /\b(pool|inground|in-ground)\b/i.test(rm))) return false;
        if (mf.fireplace && !(item.fireplace || /\bfireplace\b/i.test(rm))) return false;
        if (mf.waterfront && !(item.waterfront || /\b(waterfront|lakefront|lake view|water view)\b/i.test(rm))) return false;
        if (mf.basement && !(/finish/i.test(String(item.basement || '')) && !/unfinished/i.test(String(item.basement || '')) || /finished.*basement|basement.*finish/i.test(rm))) return false;
        return true;
    }
    function bindEnhancements() {
        updateSavedCount();
        renderRecentlyViewed();

        // Capture heart clicks before card click opens detail view
        document.addEventListener('click', (e) => {
            const saveBtn = e.target.closest('[data-action="toggle-save"]');
            if (saveBtn) {
                e.preventDefault();
                e.stopPropagation();
                toggleSaveByKey(saveBtn.dataset.listingKey);
                return;
            }
            const rmBtn = e.target.closest('[data-action="saved-remove"]');
            if (rmBtn) {
                toggleSaveByKey(rmBtn.dataset.listingKey);
                renderSavedModal();
                return;
            }
            const askBtn = e.target.closest('[data-action="saved-ask"]');
            if (askBtn) {
                const k = askBtn.dataset.listingKey;
                document.getElementById('mls-saved-modal')?.classList.add('hidden');
                openInquiryByKey(k);
                return;
            }
            const openBtn = e.target.closest('[data-action="saved-open"], [data-action="recent-open"]');
            if (openBtn) {
                const k = openBtn.dataset.listingKey;
                document.getElementById('mls-saved-modal')?.classList.add('hidden');
                const found = state.allListings.find((x) => String(x.key || x.id) === k || String(x.id) === k);
                if (found) openDetailByKey(found.key || found.id);
                else if (k) window.location.href = `?listing=${encodeURIComponent(k)}`;
            }
        }, true);

        const mfToggle = document.getElementById('mls-more-filters-toggle');
        const mfPanel = document.getElementById('mls-more-filters-panel');
        mfToggle?.addEventListener('click', () => {
            const hidden = mfPanel.classList.toggle('hidden');
            mfToggle.setAttribute('aria-expanded', hidden ? 'false' : 'true');
            if (!hidden) syncCoreFiltersToPanel();
        });
        document.getElementById('mls-mf-done')?.addEventListener('click', () => {
            mfPanel?.classList.add('hidden');
            mfToggle?.setAttribute('aria-expanded', 'false');
        });
        document.getElementById('mls-mf-city')?.addEventListener('change', (e) => {
            const picked = (e.target.value || '').trim();
            state.activeCityFilter = picked;
            if (el.citySelect) el.citySelect.value = picked;
            document.querySelectorAll('.mls-area-pill').forEach((p) => {
                const isActive = picked && (p.getAttribute('data-quick-area') || '').toLowerCase() === picked.toLowerCase();
                p.classList.toggle('bg-brand-navy', !!isActive);
                p.classList.toggle('text-white', !!isActive);
                p.classList.toggle('border-brand-lime', !!isActive);
                p.classList.toggle('bg-white', !isActive);
                p.classList.toggle('text-brand-navy', !isActive);
                p.classList.toggle('border-stone-200', !isActive);
            });
            const liveName = picked && Object.keys(EXTENDED_LIVE_CITIES).find((k) => k.toLowerCase() === picked.toLowerCase());
            if (liveName) {
                const [lat, lng, zoom] = EXTENDED_LIVE_CITIES[liveName];
                fetchCanadaByCenter(lat, lng, `${liveName}, Ontario`, zoom);
            } else {
                if (state.mode === 'canada') setMode('local');
                applyFilters(true);
            }
            updateMoreFiltersBadge();
        });
        document.getElementById('mls-mf-price')?.addEventListener('change', (e) => {
            if (el.priceSelect) el.priceSelect.value = e.target.value || '';
            applyFilters(true);
        });
        document.getElementById('mls-mf-beds')?.addEventListener('change', (e) => {
            if (el.bedsSelect) el.bedsSelect.value = e.target.value || '0';
            applyFilters(true);
        });
        document.getElementById('mls-mf-type')?.addEventListener('change', (e) => {
            if (el.typeSelect) el.typeSelect.value = e.target.value || '';
            applyFilters(true);
        });
        ['mls-mf-baths','mls-mf-sqft-min','mls-mf-sqft-max','mls-mf-days','mls-mf-style','mls-mf-condo-max','mls-mf-tax-max','mls-mf-year-min','mls-mf-garage','mls-mf-pool','mls-mf-fireplace','mls-mf-waterfront','mls-mf-basement'].forEach((id) => {
            document.getElementById(id)?.addEventListener('change', () => { updateMoreFiltersBadge(); applyFilters(true); });
        });
        document.getElementById('mls-mf-clear')?.addEventListener('click', () => {
            resetFilters();
            syncCoreFiltersToPanel();
        });

        const savedModal = document.getElementById('mls-saved-modal');
        document.getElementById('mls-saved-toggle')?.addEventListener('click', () => { renderSavedModal(); savedModal?.classList.remove('hidden'); });
        document.getElementById('mls-saved-close')?.addEventListener('click', () => savedModal?.classList.add('hidden'));
        savedModal?.addEventListener('click', (e) => { if (e.target === savedModal) savedModal.classList.add('hidden'); });
        document.getElementById('mls-saved-clear')?.addEventListener('click', () => { writeJsonList(KM_SAVED_KEY, []); updateSavedCount(); renderSavedModal(); applyFilters(false); });
        document.getElementById('mls-saved-send')?.addEventListener('click', () => {
            const saved = readJsonList(KM_SAVED_KEY);
            if (!saved.length) return;
            savedModal?.classList.add('hidden');
            const summary = saved.map((s) => `• ${s.address} (${formatCurrency(s.price)})${s.id ? ` — MLS® #${s.id}` : ''}`).join('\n');
            const first = state.allListings.find((x) => String(x.key || x.id) === saved[0].key) || saved[0];
            openInquiryByKey(first.key || first.id);
            const msgEl = document.getElementById('mls-inq-message');
            if (msgEl) msgEl.value = `Hi Ken, I saved these ${saved.length} homes on kenmorgan.ca and would love your thoughts / recent comparable sales:\n\n${summary}`;
            if (saved.length > 1) {
                const subjEl = document.getElementById('mls-inquiry-subject');
                if (subjEl) subjEl.value = `Saved Homes Inquiry (${saved.length} Properties) — KenMorgan.ca`;
                const cardEl = document.getElementById('mls-inquiry-property-card');
                if (cardEl) {
                    cardEl.innerHTML = `
                        <p class="text-[10px] font-bold uppercase tracking-[0.22em] text-brand-lime mb-3">Sending ${saved.length} Saved Homes</p>
                        <div class="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                            ${saved.map((s) => `
                                <div class="flex items-center gap-2.5 bg-white/5 border border-white/10 rounded-lg p-2">
                                    <img src="${escapeHtml(s.photo || PLACEHOLDER_IMG)}" alt="${escapeHtml(s.address)}" class="w-12 h-9 object-cover rounded shrink-0 bg-brand-navy" />
                                    <div class="min-w-0 flex-1">
                                        <p class="text-xs font-medium text-white truncate">${escapeHtml(s.address || s.city)}</p>
                                        <p class="text-[10px] text-stone-300">${escapeHtml(formatCurrency(s.price))}${s.id ? ` &middot; MLS&reg; ${escapeHtml(s.id)}` : ''}</p>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    `;
                }
            }
        });
        document.getElementById('mls-clear-recent')?.addEventListener('click', () => { writeJsonList(KM_RECENT_KEY, []); renderRecentlyViewed(); });

        // Select Homes mode (opt-in, max 6 homes)
        const MAX_SELECT = 6;
        let selectMode = false;
        const selectedKeys = new Set();
        const selectToggleBtn = document.getElementById('mls-select-toggle');
        const selectBar = document.getElementById('mls-select-bar');
        const selectStatus = document.getElementById('mls-select-status');
        const selectEmailOwnerBtn = document.getElementById('mls-select-email-owner');
        const _ownerP = new URLSearchParams(window.location.search).get('owner');
        if (_ownerP === '1') { try { localStorage.setItem('km_owner_mode_v1', '1'); } catch {} }
        else if (_ownerP === '0') { try { localStorage.removeItem('km_owner_mode_v1'); } catch {} }
        const isOwnerCheck = () => { try { return localStorage.getItem('km_owner_mode_v1') === '1'; } catch { return false; } };
        if (selectEmailOwnerBtn && isOwnerCheck()) selectEmailOwnerBtn.classList.remove('hidden');

        function openBatchInquiry(items, labelNoun) {
            if (!items.length) return;
            const summary = items.map((s) => `• ${s.address} (${formatCurrency(s.price)})${s.id ? ` — MLS® #${s.id}` : ''}`).join('\n');
            const first = state.allListings.find((x) => String(x.key || x.id) === items[0].key) || items[0];
            openInquiryByKey(first.key || first.id);
            const msgEl = document.getElementById('mls-inq-message');
            if (msgEl) msgEl.value = `Hi Ken, I'd love your thoughts and recent comparable sales on ${items.length === 1 ? 'this home' : `these ${items.length} homes`} from kenmorgan.ca:\n\n${summary}`;
            if (items.length > 1) {
                const subjEl = document.getElementById('mls-inquiry-subject');
                if (subjEl) subjEl.value = `${labelNoun} Inquiry (${items.length} Properties) — KenMorgan.ca`;
                const cardEl = document.getElementById('mls-inquiry-property-card');
                if (cardEl) {
                    cardEl.innerHTML = `
                        <p class="text-[10px] font-bold uppercase tracking-[0.22em] text-brand-lime mb-3">Sending ${items.length} ${labelNoun}</p>
                        <div class="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                            ${items.map((s) => `
                                <div class="flex items-center gap-2.5 bg-white/5 border border-white/10 rounded-lg p-2">
                                    <img src="${escapeHtml(s.photo || PLACEHOLDER_IMG)}" alt="${escapeHtml(s.address)}" class="w-12 h-9 object-cover rounded shrink-0 bg-brand-navy" />
                                    <div class="min-w-0 flex-1">
                                        <p class="text-xs font-medium text-white truncate">${escapeHtml(s.address || s.city)}</p>
                                        <p class="text-[10px] text-stone-300">${escapeHtml(formatCurrency(s.price))}${s.id ? ` &middot; MLS&reg; ${escapeHtml(s.id)}` : ''}</p>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    `;
                }
            }
        }

        function syncSelectUI() {
            if (selectToggleBtn) {
                selectToggleBtn.setAttribute('aria-pressed', selectMode ? 'true' : 'false');
                selectToggleBtn.textContent = selectMode ? 'Done Selecting' : 'Select Homes';
                selectToggleBtn.classList.toggle('bg-brand-navy', selectMode);
                selectToggleBtn.classList.toggle('text-white', selectMode);
                selectToggleBtn.classList.toggle('bg-white', !selectMode);
                selectToggleBtn.classList.toggle('text-brand-navy', !selectMode);
            }
            if (selectBar) selectBar.classList.toggle('hidden', !selectMode);
            if (selectStatus) selectStatus.textContent = `${selectedKeys.size} of ${MAX_SELECT} Selected`;
            document.querySelectorAll('#mls-grid article[data-listing-key]').forEach((card) => {
                const k = card.dataset.listingKey;
                const picked = selectMode && selectedKeys.has(k);
                card.classList.toggle('ring-2', picked);
                card.classList.toggle('ring-brand-lime', picked);
                card.classList.toggle('border-brand-lime', picked);
                let badge = card.querySelector('.km-select-badge');
                if (selectMode) {
                    if (!badge) {
                        badge = document.createElement('span');
                        badge.className = 'km-select-badge absolute top-2 left-2 z-10 w-6 h-6 rounded-full border-2 flex items-center justify-center text-xs font-bold shadow transition-colors';
                        const imgWrap = card.querySelector('.relative');
                        if (imgWrap) imgWrap.appendChild(badge);
                    }
                    badge.textContent = picked ? '✓' : '';
                    badge.classList.toggle('bg-brand-lime', picked);
                    badge.classList.toggle('border-brand-lime', picked);
                    badge.classList.toggle('text-brand-navy', picked);
                    badge.classList.toggle('bg-black/45', !picked);
                    badge.classList.toggle('border-white/80', !picked);
                    badge.classList.toggle('text-transparent', !picked);
                } else if (badge) {
                    badge.remove();
                }
            });
        }

        function exitSelectMode() {
            selectMode = false;
            selectedKeys.clear();
            syncSelectUI();
        }

        selectToggleBtn?.addEventListener('click', () => {
            selectMode = !selectMode;
            if (!selectMode) selectedKeys.clear();
            syncSelectUI();
        });
        document.getElementById('mls-select-cancel')?.addEventListener('click', exitSelectMode);
        document.getElementById('mls-select-save')?.addEventListener('click', () => {
            let added = 0;
            selectedKeys.forEach((k) => { if (!isListingSaved(k)) { toggleSaveByKey(k); added++; } });
            if (selectStatus) selectStatus.textContent = added ? `Saved ${added} to Favorites!` : 'Already in Favorites';
            setTimeout(() => { if (selectMode && selectStatus) selectStatus.textContent = `${selectedKeys.size} of ${MAX_SELECT} Selected`; }, 1800);
        });
        document.getElementById('mls-select-email-owner')?.addEventListener('click', () => {
            if (!selectedKeys.size) {
                if (selectStatus) selectStatus.textContent = 'Tap up to 6 homes first';
                return;
            }
            const items = [];
            selectedKeys.forEach((k) => {
                const found = state.allListings.find((x) => String(x.key || x.id) === k || String(x.id) === k) || state.canadaListings.find((x) => String(x.key || x.id) === k || String(x.id) === k);
                if (found) items.push(found);
            });
            const mlsIds = items.map((x) => String(x.id || '').trim()).filter(Boolean);
            if (!mlsIds.length) return;
            const n = mlsIds.length;
            const url = `${window.location.origin}${window.location.pathname}?keyword=${encodeURIComponent(mlsIds.join(','))}&type=#mls-search`;
            const headline = n === 1 ? '1 Hand-Picked Home For You' : `${n} Hand-Picked Homes For You`;
            const btnLabel = n === 1 ? 'View This Selected Home →' : `View Your ${n} Selected Homes →`;
            const richHtml = `<table cellpadding="0" cellspacing="0" border="0" style="max-width:520px;width:100%;font-family:Arial,Helvetica,sans-serif;border:1px solid #e5e7eb;border-top:4px solid #A4C214;border-radius:8px;background:#ffffff;"><tr><td style="padding:20px 24px 10px 24px;"><div style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#A4C214;margin-bottom:6px;">Curated By Ken Morgan</div><div style="font-family:Georgia,serif;font-size:21px;color:#002A5C;margin-bottom:8px;">${escapeHtml(headline)}</div><div style="font-size:13px;color:#475569;line-height:1.55;margin-bottom:16px;">Browse full photo galleries, Street View, neighbourhood details, and the live mortgage calculator &mdash; zero login or sign-up required.</div><a href="${escapeHtml(url)}" style="display:inline-block;background:#002A5C;color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;padding:12px 22px;border-radius:6px;">${escapeHtml(btnLabel)}</a></td></tr><tr><td style="padding:10px 24px 16px 24px;font-size:11px;color:#64748b;border-top:1px solid #f1f5f9;">Ken Morgan, REALTOR&reg; &middot; Sales Representative &middot; Casora Realty Inc., Brokerage &middot; 905-630-1225</td></tr></table>`;
            const plainTxt = `${headline}\nBrowse photos, Street View & mortgage calculator (zero login required):\n${url}\n\nKen Morgan, REALTOR® | Sales Representative | Casora Realty Inc., Brokerage | 905-630-1225`;
            if (window.ClipboardItem && navigator.clipboard?.write) {
                const ci = new ClipboardItem({
                    'text/html': new Blob([richHtml], { type: 'text/html' }),
                    'text/plain': new Blob([plainTxt], { type: 'text/plain' }),
                });
                navigator.clipboard.write([ci]).catch(() => navigator.clipboard?.writeText(plainTxt));
            } else {
                navigator.clipboard?.writeText(plainTxt).catch(() => {});
            }
            if (selectEmailOwnerBtn) {
                selectEmailOwnerBtn.textContent = '✓ Paste in Gmail!';
                setTimeout(() => { selectEmailOwnerBtn.textContent = 'Copy Email Button'; }, 2200);
            }
        });

        document.getElementById('mls-select-send')?.addEventListener('click', () => {
            if (!selectedKeys.size) {
                if (selectStatus) selectStatus.textContent = 'Tap up to 6 homes first';
                return;
            }
            const items = [];
            selectedKeys.forEach((k) => {
                const found = state.allListings.find((x) => String(x.key || x.id) === k || String(x.id) === k) || state.canadaListings.find((x) => String(x.key || x.id) === k || String(x.id) === k);
                if (found) items.push(compactListing(found));
            });
            exitSelectMode();
            openBatchInquiry(items, 'Selected Homes');
        });

        // Saved Searches (100% private localStorage)
        const KM_SAVED_SEARCHES_KEY = 'km_saved_searches_v1';
        const KM_OWNER_KEY = 'km_owner_mode_v1';
        const MAX_SAVED_SEARCHES = 20;
        const ownerParam = new URLSearchParams(window.location.search).get('owner');
        if (ownerParam === '1') { try { localStorage.setItem(KM_OWNER_KEY, '1'); } catch {} }
        else if (ownerParam === '0') { try { localStorage.removeItem(KM_OWNER_KEY); } catch {} }
        const isOwnerMode = () => { try { return localStorage.getItem(KM_OWNER_KEY) === '1'; } catch { return false; } };

        function updateSavedSearchCount() {
            const list = readJsonList(KM_SAVED_SEARCHES_KEY);
            const countEl = document.getElementById('mls-saved-search-count');
            if (countEl) countEl.textContent = String(list.length);
            const bar = document.getElementById('mls-saved-searches-bar');
            const chips = document.getElementById('mls-saved-searches-chips');
            if (bar && chips) {
                bar.classList.toggle('hidden', list.length === 0);
                chips.innerHTML = list.map((s) => `
                    <span class="inline-flex items-center gap-1 rounded-full bg-white border border-brand-navy/20 hover:border-brand-lime shadow-sm pl-3 pr-1.5 py-1 text-[11px] font-medium text-brand-navy transition-colors">
                        <button type="button" data-action="run-saved-search" data-search-uid="${escapeHtml(s.uid)}" class="cursor-pointer hover:text-[#0A417D] whitespace-nowrap">${escapeHtml(s.name || 'Saved Search')}</button>
                        <button type="button" data-action="delete-saved-search" data-search-uid="${escapeHtml(s.uid)}" aria-label="Remove saved search" class="w-4 h-4 rounded-full hover:bg-rose-100 hover:text-rose-600 text-stone-400 inline-flex items-center justify-center text-xs leading-none cursor-pointer">&times;</button>
                    </span>
                `).join('');
            }
        }

        function describeSearchCriteria(s) {
            const parts = [];
            if (s.city) parts.push(s.city);
            else if (s.keyword) parts.push(`“${s.keyword}”`);
            else parts.push(s.mode === 'canada' ? 'All of Canada' : 'Halton & Hamilton');
            if (s.priceLabel) parts.push(s.priceLabel);
            if (s.bedsLabel) parts.push(s.bedsLabel);
            if (s.typeLabel) parts.push(s.typeLabel);
            const mf = s.mf || {};
            if (mf.baths > 0) parts.push(`${mf.baths}+ Baths`);
            if (mf.sqftMin > 0) parts.push(`${mf.sqftMin.toLocaleString('en-CA')}+ Sq Ft`);
            if (mf.sqftMax > 0) parts.push(`≤${mf.sqftMax.toLocaleString('en-CA')} Sq Ft`);
            if (mf.days > 0) parts.push(`Last ${mf.days}d`);
            if (mf.style) parts.push(s.styleLabel || mf.style);
            if (mf.condoMax > 0) parts.push(`Fee ≤$${mf.condoMax}`);
            if (mf.taxMax > 0) parts.push(`Tax ≤$${mf.taxMax.toLocaleString('en-CA')}`);
            if (mf.yearMin > 0) parts.push(`${mf.yearMin}+`);
            if (mf.garage) parts.push('Garage');
            if (mf.pool) parts.push('Pool');
            if (mf.fireplace) parts.push('Fireplace');
            if (mf.waterfront) parts.push('Waterfront');
            if (mf.basement) parts.push('Finished Bsmt');
            return parts;
        }

        function captureCurrentSearch(customName = '') {
            const selectedText = (sel) => (sel && sel.value && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex].text.trim() : '');
            const mf = getMoreFilters();
            const city = (state.activeCityFilter || el.citySelect?.value || '').trim();
            const entry = {
                uid: `ss_${Date.now()}`,
                savedAt: new Date().toISOString(),
                mode: state.mode,
                city,
                keyword: (el.searchInput?.value || '').trim(),
                price: (el.priceSelect?.value || '').trim(),
                priceLabel: selectedText(el.priceSelect),
                beds: (el.bedsSelect?.value || '0').trim(),
                bedsLabel: el.bedsSelect && el.bedsSelect.value !== '0' && el.bedsSelect.value !== '' ? selectedText(el.bedsSelect) : '',
                type: (el.typeSelect?.value || '').trim(),
                typeLabel: selectedText(el.typeSelect),
                sort: el.sortSelect?.value || 'newest',
                styleLabel: selectedText(document.getElementById('mls-mf-style')),
                mf,
            };
            const tags = describeSearchCriteria(entry);
            entry.name = String(customName || '').trim() || tags.slice(0, 4).join(' · ');
            entry.tags = tags;
            return entry;
        }

        function renderSavedSearchesModal() {
            const previewEl = document.getElementById('mls-save-search-preview');
            if (previewEl) {
                const draft = captureCurrentSearch('');
                previewEl.textContent = `Current criteria: ${draft.tags.join(' · ')}`;
            }
            const listEl = document.getElementById('mls-saved-searches-list');
            if (!listEl) return;
            const list = readJsonList(KM_SAVED_SEARCHES_KEY);
            if (!list.length) {
                listEl.innerHTML = `<div class="text-center py-8 px-4 text-stone-500 text-xs font-light">No saved searches yet. Set your preferred filters above and click <strong>Save Current Search</strong> to keep them handy on this device.</div>`;
                return;
            }
            listEl.innerHTML = list.map((s) => {
                const dt = s.savedAt ? new Date(s.savedAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
                const tags = Array.isArray(s.tags) && s.tags.length ? s.tags : describeSearchCriteria(s);
                return `
                    <div class="rounded-xl border border-stone-200 bg-stone-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div class="min-w-0 flex-1">
                            <p class="font-serif text-lg text-brand-navy font-light truncate">${escapeHtml(s.name || 'Saved Search')}</p>
                            <div class="flex flex-wrap gap-1.5 mt-1.5">
                                ${tags.map((t) => `<span class="rounded-full bg-white border border-stone-200 px-2.5 py-0.5 text-[10px] font-medium text-stone-600">${escapeHtml(t)}</span>`).join('')}
                            </div>
                            ${dt ? `<p class="text-[10px] text-stone-400 mt-1.5">Saved ${escapeHtml(dt)} &middot; Stored locally in this browser</p>` : ''}
                        </div>
                        <div class="flex flex-wrap items-center gap-2 shrink-0">
                            <button type="button" data-action="run-saved-search" data-search-uid="${escapeHtml(s.uid)}" class="rounded-lg bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-4 py-2 text-[10px] font-bold uppercase tracking-[0.14em] transition-colors cursor-pointer">Run Search</button>
                            <button type="button" data-action="copy-saved-search" data-search-uid="${escapeHtml(s.uid)}" class="rounded-lg border border-brand-navy/30 hover:border-brand-lime hover:bg-[#f7fbe9] text-brand-navy px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] transition-colors cursor-pointer">Copy Link</button>
                            ${isOwnerMode() ? `<button type="button" data-action="copy-saved-email-card" data-search-uid="${escapeHtml(s.uid)}" title="Owner only: copies a branded HTML button card ready to paste (Ctrl+V) into Gmail" class="rounded-lg border border-brand-lime bg-[#f7fbe9] hover:bg-brand-lime text-brand-navy px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] transition-colors cursor-pointer">Email Button</button>` : ''}
                            <button type="button" data-action="delete-saved-search" data-search-uid="${escapeHtml(s.uid)}" aria-label="Delete saved search" class="rounded-lg border border-stone-300 hover:border-rose-400 hover:text-rose-600 text-stone-500 px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] transition-colors cursor-pointer">Remove</button>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function runSavedSearch(entry) {
            if (!entry) return;
            state.activeCityFilter = entry.city || '';
            if (el.searchInput) el.searchInput.value = entry.keyword || '';
            if (el.citySelect) el.citySelect.value = entry.city || '';
            if (el.priceSelect) el.priceSelect.value = entry.price || '';
            if (el.bedsSelect) el.bedsSelect.value = entry.beds || '0';
            if (el.typeSelect) el.typeSelect.value = entry.type || '';
            if (el.sortSelect) el.sortSelect.value = entry.sort || 'newest';
            const mf = entry.mf || {};
            const setVal = (id, v) => { const n = document.getElementById(id); if (n) n.value = v || ''; };
            const setChk = (id, v) => { const n = document.getElementById(id); if (n) n.checked = !!v; };
            setVal('mls-mf-baths', mf.baths || '');
            setVal('mls-mf-sqft-min', mf.sqftMin || '');
            setVal('mls-mf-sqft-max', mf.sqftMax || '');
            setVal('mls-mf-days', mf.days || '');
            setVal('mls-mf-style', mf.style || '');
            setVal('mls-mf-condo-max', mf.condoMax || '');
            setVal('mls-mf-tax-max', mf.taxMax || '');
            setVal('mls-mf-year-min', mf.yearMin || '');
            setChk('mls-mf-garage', mf.garage);
            setChk('mls-mf-pool', mf.pool);
            setChk('mls-mf-fireplace', mf.fireplace);
            setChk('mls-mf-waterfront', mf.waterfront);
            setChk('mls-mf-basement', mf.basement);
            updateMoreFiltersBadge();

            document.querySelectorAll('.mls-area-pill').forEach((pill) => {
                const match = entry.city && pill.dataset.quickArea?.toLowerCase() === entry.city.toLowerCase();
                pill.classList.toggle('bg-brand-navy', !!match);
                pill.classList.toggle('text-white', !!match);
                pill.classList.toggle('border-brand-lime', !!match);
                pill.classList.toggle('bg-white', !match);
                pill.classList.toggle('text-brand-navy', !match);
                pill.classList.toggle('border-stone-200', !match);
            });

            document.getElementById('mls-saved-searches-modal')?.classList.add('hidden');
            const liveCity = entry.city && Object.keys(EXTENDED_LIVE_CITIES).find((k) => k.toLowerCase() === entry.city.toLowerCase());
            if (liveCity) {
                const [lat, lng, zoom] = EXTENDED_LIVE_CITIES[liveCity];
                fetchCanadaByCenter(lat, lng, `${liveCity}, Ontario`, zoom);
            } else if (entry.mode === 'canada' && entry.keyword) {
                searchAnywhereInCanada(entry.keyword);
            } else {
                setMode('local');
                applyFilters(true);
            }
        }

        updateSavedSearchCount();
        document.getElementById('mls-saved-searches-toggle')?.addEventListener('click', () => {
            renderSavedSearchesModal();
            document.getElementById('mls-saved-searches-modal')?.classList.remove('hidden');
        });
        document.getElementById('mls-mf-save')?.addEventListener('click', () => {
            renderSavedSearchesModal();
            document.getElementById('mls-saved-searches-modal')?.classList.remove('hidden');
            setTimeout(() => document.getElementById('mls-save-search-name')?.focus(), 80);
        });
        document.getElementById('mls-mf-copy-link')?.addEventListener('click', () => {
            const p = new URLSearchParams();
            const cityVal = (state.activeCityFilter || el.citySelect?.value || '').trim();
            const kwVal = (el.searchInput?.value || '').trim();
            if (state.officeOnly) p.set('office', 'casora');
            if (cityVal) p.set('city', cityVal);
            if (kwVal) p.set('keyword', kwVal);
            if (el.priceSelect?.value) p.set('price', el.priceSelect.value);
            if (el.bedsSelect?.value && el.bedsSelect.value !== '0') p.set('beds', el.bedsSelect.value);
            if (el.typeSelect) p.set('type', el.typeSelect.value || '');
            if (el.sortSelect?.value && el.sortSelect.value !== 'newest') p.set('sort', el.sortSelect.value);
            const mf = getMoreFilters();
            if (mf.baths > 0) p.set('baths', String(mf.baths));
            if (mf.sqftMin > 0) p.set('sqftMin', String(mf.sqftMin));
            if (mf.sqftMax > 0) p.set('sqftMax', String(mf.sqftMax));
            if (mf.days > 0) p.set('days', String(mf.days));
            if (mf.style) p.set('style', mf.style);
            if (mf.condoMax > 0) p.set('condoMax', String(mf.condoMax));
            if (mf.taxMax > 0) p.set('taxMax', String(mf.taxMax));
            if (mf.yearMin > 0) p.set('yearMin', String(mf.yearMin));
            if (mf.garage) p.set('garage', '1');
            if (mf.pool) p.set('pool', '1');
            if (mf.fireplace) p.set('fireplace', '1');
            if (mf.waterfront) p.set('waterfront', '1');
            if (mf.basement) p.set('basement', '1');
            if (state.view === 'map') p.set('view', 'map');
            const url = `${window.location.origin}${window.location.pathname}?${p.toString()}#mls-search`;
            navigator.clipboard?.writeText(url).catch(() => {});
            const lbl = document.getElementById('mls-mf-copy-label');
            if (lbl) {
                lbl.textContent = '✓ Link Copied!';
                setTimeout(() => { lbl.textContent = 'Copy Search Link'; }, 2200);
            }
        });
        document.getElementById('mls-saved-searches-close')?.addEventListener('click', () => {
            document.getElementById('mls-saved-searches-modal')?.classList.add('hidden');
        });
        document.getElementById('mls-saved-searches-modal')?.addEventListener('click', (e) => {
            if (e.target.id === 'mls-saved-searches-modal') e.target.classList.add('hidden');
        });
        document.getElementById('mls-save-search-confirm')?.addEventListener('click', () => {
            const nameInput = document.getElementById('mls-save-search-name');
            const entry = captureCurrentSearch(nameInput?.value || '');
            const list = readJsonList(KM_SAVED_SEARCHES_KEY);
            list.unshift(entry);
            writeJsonList(KM_SAVED_SEARCHES_KEY, list.slice(0, MAX_SAVED_SEARCHES));
            if (nameInput) nameInput.value = '';
            updateSavedSearchCount();
            renderSavedSearchesModal();
        });
        document.addEventListener('click', (e) => {
            const runBtn = e.target.closest('[data-action="run-saved-search"]');
            if (runBtn) {
                const uid = runBtn.dataset.searchUid;
                const found = readJsonList(KM_SAVED_SEARCHES_KEY).find((x) => x.uid === uid);
                runSavedSearch(found);
                return;
            }
            const copyBtn = e.target.closest('[data-action="copy-saved-search"]');
            if (copyBtn) {
                const uid = copyBtn.dataset.searchUid;
                const s = readJsonList(KM_SAVED_SEARCHES_KEY).find((x) => x.uid === uid);
                if (s) {
                    const p = new URLSearchParams();
                    if (s.city) p.set('city', s.city);
                    if (s.keyword) p.set('keyword', s.keyword);
                    if (s.price) p.set('price', s.price);
                    if (s.beds && s.beds !== '0') p.set('beds', s.beds);
                    if (s.type !== undefined) p.set('type', s.type || '');
                    if (s.sort && s.sort !== 'newest') p.set('sort', s.sort);
                    const mf = s.mf || {};
                    if (mf.baths > 0) p.set('baths', String(mf.baths));
                    if (mf.sqftMin > 0) p.set('sqftMin', String(mf.sqftMin));
                    if (mf.sqftMax > 0) p.set('sqftMax', String(mf.sqftMax));
                    if (mf.days > 0) p.set('days', String(mf.days));
                    if (mf.style) p.set('style', mf.style);
                    if (mf.condoMax > 0) p.set('condoMax', String(mf.condoMax));
                    if (mf.taxMax > 0) p.set('taxMax', String(mf.taxMax));
                    if (mf.yearMin > 0) p.set('yearMin', String(mf.yearMin));
                    if (mf.garage) p.set('garage', '1');
                    if (mf.pool) p.set('pool', '1');
                    if (mf.fireplace) p.set('fireplace', '1');
                    if (mf.waterfront) p.set('waterfront', '1');
                    if (mf.basement) p.set('basement', '1');
                    const url = `${window.location.origin}${window.location.pathname}?${p.toString()}#mls-search`;
                    navigator.clipboard?.writeText(url).catch(() => {});
                    copyBtn.textContent = '✓ Copied!';
                    setTimeout(() => { copyBtn.textContent = 'Copy Link'; }, 2000);
                }
                return;
            }
            const emailCardBtn = e.target.closest('[data-action="copy-saved-email-card"]');
            if (emailCardBtn) {
                const uid = emailCardBtn.dataset.searchUid;
                const s = readJsonList(KM_SAVED_SEARCHES_KEY).find((x) => x.uid === uid);
                if (s) {
                    const p = new URLSearchParams();
                    if (s.city) p.set('city', s.city);
                    if (s.keyword) p.set('keyword', s.keyword);
                    if (s.price) p.set('price', s.price);
                    if (s.beds && s.beds !== '0') p.set('beds', s.beds);
                    if (s.type !== undefined) p.set('type', s.type || '');
                    if (s.sort && s.sort !== 'newest') p.set('sort', s.sort);
                    const mf = s.mf || {};
                    if (mf.baths > 0) p.set('baths', String(mf.baths));
                    if (mf.sqftMin > 0) p.set('sqftMin', String(mf.sqftMin));
                    if (mf.sqftMax > 0) p.set('sqftMax', String(mf.sqftMax));
                    if (mf.days > 0) p.set('days', String(mf.days));
                    if (mf.style) p.set('style', mf.style);
                    if (mf.condoMax > 0) p.set('condoMax', String(mf.condoMax));
                    if (mf.taxMax > 0) p.set('taxMax', String(mf.taxMax));
                    if (mf.yearMin > 0) p.set('yearMin', String(mf.yearMin));
                    if (mf.garage) p.set('garage', '1');
                    if (mf.pool) p.set('pool', '1');
                    if (mf.fireplace) p.set('fireplace', '1');
                    if (mf.waterfront) p.set('waterfront', '1');
                    if (mf.basement) p.set('basement', '1');
                    const url = `${window.location.origin}${window.location.pathname}?${p.toString()}#mls-search`;
                    const kwStr = String(s.keyword || '');
                    const kwTokens = kwStr.includes(',') ? kwStr.split(',').map((t) => t.trim()).filter(Boolean) : [];
                    const isAllMlsIds = kwTokens.length > 1 && kwTokens.every((t) => /^[a-z]?\d{6,}$/i.test(t));
                    const mlsCount = isAllMlsIds ? kwTokens.length : 0;
                    const btnLabel = mlsCount > 1 ? `View Your ${mlsCount} Selected Homes →` : 'View Matching Homes →';
                    const headline = mlsCount > 1 ? `${mlsCount} Hand-Picked Homes For You` : (s.name || 'Homes Selected For You');
                    const richHtml = `<table cellpadding="0" cellspacing="0" border="0" style="max-width:520px;width:100%;font-family:Arial,Helvetica,sans-serif;border:1px solid #e5e7eb;border-top:4px solid #A4C214;border-radius:8px;background:#ffffff;"><tr><td style="padding:20px 24px 10px 24px;"><div style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#A4C214;margin-bottom:6px;">Curated By Ken Morgan</div><div style="font-family:Georgia,serif;font-size:21px;color:#002A5C;margin-bottom:8px;">${escapeHtml(headline)}</div><div style="font-size:13px;color:#475569;line-height:1.55;margin-bottom:16px;">Browse full photo galleries, Street View, neighbourhood details, and the live mortgage calculator &mdash; zero login or sign-up required.</div><a href="${escapeHtml(url)}" style="display:inline-block;background:#002A5C;color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;padding:12px 22px;border-radius:6px;">${escapeHtml(btnLabel)}</a></td></tr><tr><td style="padding:10px 24px 16px 24px;font-size:11px;color:#64748b;border-top:1px solid #f1f5f9;">Ken Morgan, REALTOR&reg; &middot; Sales Representative &middot; Casora Realty Inc., Brokerage &middot; 905-630-1225</td></tr></table>`;
                    const plainTxt = `${headline}\nBrowse photos, Street View & mortgage calculator (zero login required):\n${url}\n\nKen Morgan, REALTOR® | Sales Representative | Casora Realty Inc., Brokerage | 905-630-1225`;
                    if (window.ClipboardItem && navigator.clipboard?.write) {
                        const item = new ClipboardItem({
                            'text/html': new Blob([richHtml], { type: 'text/html' }),
                            'text/plain': new Blob([plainTxt], { type: 'text/plain' }),
                        });
                        navigator.clipboard.write([item]).catch(() => navigator.clipboard?.writeText(plainTxt));
                    } else {
                        navigator.clipboard?.writeText(plainTxt).catch(() => {});
                    }
                    emailCardBtn.textContent = '✓ Paste in Gmail!';
                    setTimeout(() => { emailCardBtn.textContent = 'Email Button'; }, 2400);
                }
                return;
            }
            const delBtn = e.target.closest('[data-action="delete-saved-search"]');
            if (delBtn) {
                const uid = delBtn.dataset.searchUid;
                const next = readJsonList(KM_SAVED_SEARCHES_KEY).filter((x) => x.uid !== uid);
                writeJsonList(KM_SAVED_SEARCHES_KEY, next);
                updateSavedSearchCount();
                renderSavedSearchesModal();
            }
        });

        // Quick Area Alerts popup wiring (keeps buyer right on the listing)
        const qaModal = document.getElementById('mls-quick-alert-modal');
        const closeQa = () => qaModal?.classList.add('hidden');
        document.getElementById('mls-qa-close')?.addEventListener('click', closeQa);
        document.getElementById('mls-qa-done')?.addEventListener('click', closeQa);
        qaModal?.addEventListener('click', (e) => { if (e.target === qaModal) closeQa(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && qaModal && !qaModal.classList.contains('hidden')) closeQa(); });
        document.getElementById('mls-qa-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const formEl = e.currentTarget;
            const statusEl = document.getElementById('mls-qa-status');
            const submitBtn = document.getElementById('mls-qa-submit');
            const cityVal = document.getElementById('mls-qa-city')?.value || 'your area';
            if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Submitting...'; }
            try {
                const resp = await fetch('https://api.web3forms.com/submit', { method: 'POST', body: new FormData(formEl) });
                const data = await resp.json();
                if (data.success) {
                    formEl.classList.add('hidden');
                    const succText = document.getElementById('mls-qa-success-text');
                    if (succText) succText.textContent = `You're signed up for private ${cityVal} alerts. I'll send matching listings straight to your inbox.`;
                    document.getElementById('mls-qa-success')?.classList.remove('hidden');
                    formEl.reset();
                } else {
                    throw new Error(data.message || 'Submission error');
                }
            } catch (err) {
                if (statusEl) {
                    statusEl.textContent = 'Could not send right now. Please try again or call 905-630-1225.';
                    statusEl.className = 'text-xs px-3 py-2 rounded-lg border border-rose-300 bg-rose-50 text-rose-700';
                }
            } finally {
                if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Start My Alerts'; }
            }
        });

        // Wire "Our Office Listings" pill (filters local feed to Casora Realty Inc., Brokerage)
        const officePill = document.getElementById('mls-office-pill');
        officePill?.addEventListener('click', () => {
            const next = !state.officeOnly;
            state.officeOnly = next;
            if (next) {
                state.activeCityFilter = '';
                if (el.typeSelect) el.typeSelect.value = '';
                document.querySelectorAll('.mls-area-pill').forEach((p) => {
                    p.classList.remove('bg-brand-navy', 'text-white', 'border-brand-lime', 'km-pill-glow');
                    p.classList.add('bg-white', 'text-brand-navy', 'border-stone-200');
                });
                if (state.mode === 'canada') setMode('local');
            }
            officePill.classList.toggle('bg-brand-navy', next);
            officePill.classList.toggle('text-white', next);
            officePill.classList.toggle('border-brand-lime', next);
            officePill.classList.toggle('km-pill-glow', next);
            officePill.classList.toggle('bg-[#f4f7ec]', !next);
            officePill.classList.toggle('text-brand-navy', !next);
            officePill.classList.toggle('border-brand-lime/70', !next);
            applyFilters(true);
        });

        // Intercept card clicks in Select Mode so cards check/uncheck instead of opening detail view
        document.addEventListener('click', (e) => {
            if (!selectMode) return;
            const card = e.target.closest('#mls-grid article[data-listing-key]');
            if (!card) return;
            if (e.target.closest('[data-action="toggle-save"]')) return;
            e.preventDefault();
            e.stopPropagation();
            const k = card.dataset.listingKey;
            if (selectedKeys.has(k)) {
                selectedKeys.delete(k);
            } else if (selectedKeys.size < MAX_SELECT) {
                selectedKeys.add(k);
            } else {
                if (selectStatus) selectStatus.textContent = `Max ${MAX_SELECT} per inquiry`;
                setTimeout(() => { if (selectMode && selectStatus) selectStatus.textContent = `${selectedKeys.size} of ${MAX_SELECT} Selected`; }, 1800);
                return;
            }
            syncSelectUI();
        }, true);
    }

    document.addEventListener('DOMContentLoaded', () => {
        cacheElements();
        if (!el.gridContainer) return;
        bindEvents();
        bindEnhancements();
        loadListings();
    });
})();
