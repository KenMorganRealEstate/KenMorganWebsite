(() => {
    'use strict';

    const DATA_URL = '../assets/data/listings.json';
    const BADGE_URL = '../assets/images/logos/powered-by-realtor-ca.svg';
    const HEADSHOT_URL = '../assets/images/shared/ken-morgan-headshot.png';
    const PLACEHOLDER_IMG = '../assets/images/shared/showcase-living-staged.jpg';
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
        view: 'grid', // 'grid' | 'map'
        map: null,
        clusterGroup: null,
        detailMap: null,
        modalListing: null,
        modalPhotoIndex: 0,
        lightboxOpen: false,
        calcDownPct: 20,
        calcRatePct: 4.79,
        calcAmortYears: 25,
    };

    const el = {};

    function cacheElements() {
        el.statusBar = document.getElementById('mls-last-updated');
        el.resultsSummary = document.getElementById('mls-results-summary');
        el.searchInput = document.getElementById('mls-filter-keyword');
        el.citySelect = document.getElementById('mls-filter-city');
        el.priceSelect = document.getElementById('mls-filter-price');
        el.bedsSelect = document.getElementById('mls-filter-beds');
        el.typeSelect = document.getElementById('mls-filter-type');
        el.sortSelect = document.getElementById('mls-filter-sort');
        el.resetBtn = document.getElementById('mls-filter-reset');
        el.viewGridBtn = document.getElementById('mls-view-grid');
        el.viewMapBtn = document.getElementById('mls-view-map');
        el.gridContainer = document.getElementById('mls-grid');
        el.pagination = document.getElementById('mls-pagination');
        el.mapWrapper = document.getElementById('mls-map-wrapper');
        el.mapBanner = document.getElementById('mls-map-banner');
        el.mapCanvas = document.getElementById('mls-map');
        el.modal = document.getElementById('mls-modal');
        el.modalClose = document.getElementById('mls-modal-close');
        el.modalBody = document.getElementById('mls-modal-body');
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
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                return parsed.href;
            }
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
        if (KEEP_UPPER.has(upper)) {
            return token.replace(stripped, upper);
        }
        if (/^\d+(st|nd|rd|th)$/i.test(stripped)) {
            return token.replace(stripped, stripped.toLowerCase());
        }
        if (/^#?\d+[A-Za-z]?$/.test(stripped)) {
            return token.toUpperCase();
        }
        if (stripped === upper && stripped.length > 1 && /[A-Z]/.test(stripped)) {
            const lower = stripped.toLowerCase();
            if (!isFirst && KEEP_LOWER.has(lower)) {
                return token.replace(stripped, lower);
            }
            const titled = lower.replace(/[a-z]+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
            return token.replace(stripped, titled);
        }
        return token;
    }

    function formatCleanAddress(addr) {
        let text = String(addr ?? '').replace(/\s+/g, ' ').trim();
        if (!text) return 'Address Available Upon Request';
        // Normalize "Unit# 30" / "Unit #30" / "Apt# 5"
        text = text.replace(/\s+\b(unit|apt|suite)\s*#\s*/gi, (_, word) => {
            return `, ${word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()} #`;
        });
        const parts = text.split(/(\s+|\/|-)/);
        let wordIdx = 0;
        const cleaned = parts
            .map((part) => {
                if (!part || /^(\s+|\/|-)$/.test(part)) return part;
                const result = smartTitleToken(part, wordIdx === 0);
                wordIdx += 1;
                return result;
            })
            .join('');
        return cleaned.replace(/,\s*,/g, ', ').replace(/\s+/g, ' ').trim();
    }

    function formatCleanSubdivision(sub) {
        let text = String(sub ?? '').replace(/\s+/g, ' ').trim();
        if (!text) return '';
        // Strip leading MLS board numeric codes like "153 - SOUTHAM/DONNINGTON"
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
        const semiAnnual = annual / 2;
        const monthlyRate = Math.pow(1 + semiAnnual, 2 / 12) - 1;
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

    function updateUrlListingParam(listingId) {
        try {
            const url = new URL(window.location.href);
            if (listingId) url.searchParams.set('listing', String(listingId));
            else url.searchParams.delete('listing');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        } catch (_) {
            // Ignore in restricted environments
        }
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
            state.targetCities = Array.isArray(data.target_cities) && data.target_cities.length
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
            const found = state.allListings.find(
                (item) => String(item.id) === sharedId || String(item.key) === sharedId
            );
            if (found) openModalByKey(found.key || found.id, false);
        }
    }

    function populateCityDropdown() {
        if (!el.citySelect) return;
        const counts = new Map();
        state.targetCities.forEach((c) => counts.set(c, 0));
        state.allListings.forEach((item) => {
            const c = String(item.city || '').trim();
            if (c) counts.set(c, (counts.get(c) || 0) + 1);
        });
        const sortedCities = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
        const options = ['<option value="">All 11 Markets</option>'];
        sortedCities.forEach((city) => {
            const cnt = counts.get(city) || 0;
            const label = state.allListings.length > 0 ? `${city} (${cnt})` : city;
            options.push(`<option value="${escapeHtml(city)}">${escapeHtml(label)}</option>`);
        });
        el.citySelect.innerHTML = options.join('');
    }

    function populatePropertyTypeDropdown() {
        if (!el.typeSelect) return;
        const types = new Set();
        state.allListings.forEach((item) => {
            const t = String(item.property_type || '').trim();
            if (t) types.add(t);
        });
        const base = ['<option value="">All Property Types</option>'];
        if (types.size === 0) {
            ['Single Family', 'Condo / Apartment', 'Townhouse', 'Semi-Detached', 'Vacant Land'].forEach((t) => {
                base.push(`<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`);
            });
        } else {
            Array.from(types)
                .sort((a, b) => a.localeCompare(b))
                .forEach((t) => {
                    base.push(`<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`);
                });
        }
        el.typeSelect.innerHTML = base.join('');
    }

    function applyQueryPreselection() {
        const params = new URLSearchParams(window.location.search);
        const queryCity = (params.get('city') || params.get('area') || '').trim();
        if (queryCity && el.citySelect) {
            const target = Array.from(el.citySelect.options).find(
                (opt) => opt.value.toLowerCase() === queryCity.toLowerCase()
            );
            if (target) el.citySelect.value = target.value;
        }
        if ((params.get('view') || '').trim().toLowerCase() === 'map') {
            setView('map', false);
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

        const keyword = (el.searchInput?.value || '').trim().toLowerCase();
        const city = (el.citySelect?.value || '').trim().toLowerCase();
        const priceRange = (el.priceSelect?.value || '').trim();
        const minBeds = parseInt(el.bedsSelect?.value || '0', 10) || 0;
        const propType = (el.typeSelect?.value || '').trim().toLowerCase();
        const sortBy = el.sortSelect?.value || 'newest';

        let minPrice = 0;
        let maxPrice = Infinity;
        if (priceRange) {
            const [lo, hi] = priceRange.split('-');
            minPrice = lo ? Number(lo) : 0;
            maxPrice = hi ? Number(hi) : Infinity;
        }

        const filtered = state.allListings.filter((item) => {
            if (city && String(item.city || '').trim().toLowerCase() !== city) return false;
            const price = Number(item.price) || 0;
            if (price < minPrice || price > maxPrice) return false;
            if (minBeds > 0) {
                const beds = Number(item.beds);
                if (!Number.isFinite(beds) || beds < minBeds) return false;
            }
            if (propType && !String(item.property_type || '').toLowerCase().includes(propType)) return false;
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
                if (!haystack.includes(keyword)) return false;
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
        el.resultsSummary.textContent = total === all
            ? `${total.toLocaleString('en-CA')} active residential listing${total === 1 ? '' : 's'}`
            : `Showing ${total.toLocaleString('en-CA')} of ${all.toLocaleString('en-CA')} active listing${all === 1 ? '' : 's'}`;
    }

    function resetFilters() {
        if (el.searchInput) el.searchInput.value = '';
        if (el.citySelect) el.citySelect.value = '';
        if (el.priceSelect) el.priceSelect.value = '';
        if (el.bedsSelect) el.bedsSelect.value = '';
        if (el.typeSelect) el.typeSelect.value = '';
        if (el.sortSelect) el.sortSelect.value = 'newest';
        applyFilters(true);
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
    // Luxury Grid Cards, Empty States & Pagination
    // -----------------------------------------------------------------------
    function renderLoadingState() {
        if (!el.gridContainer) return;
        el.gridContainer.innerHTML = `
            <div class="col-span-full bg-white border border-stone-200 p-12 text-center">
                <p class="text-xs font-semibold uppercase tracking-[0.22em] text-brand-lime mb-2">Loading Inventory</p>
                <p class="font-serif text-2xl font-light text-brand-navy">Fetching active MLS&reg; listings...</p>
            </div>
        `;
    }

    function renderErrorState() {
        if (!el.gridContainer) return;
        if (el.resultsSummary) el.resultsSummary.textContent = 'Live feed temporarily unavailable';
        el.gridContainer.innerHTML = `
            <div class="col-span-full bg-white border border-stone-200 p-10 md:p-14 text-center">
                <p class="text-xs font-semibold uppercase tracking-[0.24em] text-brand-lime mb-3">Feed Notice</p>
                <h3 class="font-serif text-3xl font-light text-brand-navy mb-4">Unable to Load Listing Data</h3>
                <p class="text-stone-500 text-sm font-light max-w-xl mx-auto mb-8">
                    Please refresh in a moment, browse Canada-wide listings directly on REALTOR.ca, or request custom alerts below.
                </p>
                <div class="flex flex-wrap justify-center gap-4">
                    <a href="#buyer-alerts" class="inline-flex items-center gap-2 bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-7 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] transition-colors">Get Private Alerts</a>
                    <a href="https://www.realtor.ca/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 border border-brand-navy text-brand-navy hover:bg-stone-50 px-7 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] transition-colors">Explore REALTOR.ca &rarr;</a>
                </div>
            </div>
        `;
    }

    function renderPreSyncState() {
        const citiesChips = state.targetCities
            .map((city) => `<span class="border border-stone-200 bg-stone-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-navy">${escapeHtml(city)}</span>`)
            .join('');
        return `
            <div class="col-span-full bg-white border border-stone-200 border-t-4 border-t-brand-lime p-8 md:p-14 text-center shadow-sm">
                <span class="block text-brand-lime text-[11px] font-semibold uppercase tracking-[0.26em] mb-3">CREA DDF&reg; Integration Ready</span>
                <h3 class="font-serif text-3xl md:text-4xl font-light text-brand-navy mb-4">Live MLS&reg; Sync Awaiting First Workflow Run</h3>
                <p class="text-stone-500 text-sm md:text-base font-light max-w-2xl mx-auto leading-relaxed mb-7">
                    Your automated twice-daily CREA DDF&reg; listing feed is wired for all 11 local Ontario markets. Once the first GitHub Actions sync runs, live properties will appear here automatically.
                </p>
                <div class="flex flex-wrap justify-center gap-2 max-w-3xl mx-auto mb-9">${citiesChips}</div>
                <a href="#buyer-alerts" class="inline-flex items-center gap-2 bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-8 py-4 text-xs font-semibold uppercase tracking-[0.2em] transition-all duration-300">Get Private Area Alerts</a>
            </div>
        `;
    }

    function renderNoMatchesState() {
        return `
            <div class="col-span-full bg-white border border-stone-200 p-10 md:p-14 text-center">
                <p class="text-xs font-semibold uppercase tracking-[0.22em] text-brand-lime mb-2">No Matches</p>
                <h3 class="font-serif text-3xl font-light text-brand-navy mb-3">No Properties Match Those Filters</h3>
                <p class="text-stone-500 text-sm font-light max-w-lg mx-auto mb-7">
                    Try widening your price range, lowering the minimum bedrooms, or clearing filters to view all active listings in Halton &amp; Hamilton.
                </p>
                <button type="button" data-action="reset-filters" class="inline-flex items-center gap-2 bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-8 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] transition-colors cursor-pointer">
                    Reset All Filters
                </button>
            </div>
        `;
    }

    function buildCardHtml(listing) {
        const photoUrl = getPrimaryPhoto(listing);
        const inquiryHref = getInquiryHref(listing);
        const office = listing.office || 'MLS® Participating Brokerage';
        const cleanAddr = formatCleanAddress(listing.address);
        const cleanSub = formatCleanSubdivision(listing.subdivision);
        const locationLabel = [cleanSub, listing.city ? `${listing.city}, ON` : 'Ontario'].filter(Boolean).join(' · ');
        const keyAttr = escapeHtml(listing.key || listing.id || '');

        const iconBed = '<svg class="w-3.5 h-3.5 text-brand-lime shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/></svg>';
        const iconBath = '<svg class="w-3.5 h-3.5 text-brand-lime shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6 6.5 3.5a1.5 1.5 0 0 0-1-.5C4.683 3 4 3.683 4 4.5V17a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><line x1="10" x2="8" y1="5" y2="7"/><line x1="2" x2="22" y1="12" y2="12"/><line x1="7" x2="7" y1="19" y2="21"/><line x1="17" x2="17" y1="19" y2="21"/></svg>';
        const iconSqft = '<svg class="w-3.5 h-3.5 text-brand-lime shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>';
        const iconHome = '<svg class="w-3.5 h-3.5 text-brand-lime shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>';

        const specItems = [];
        if (listing.beds != null) specItems.push(`<span class="inline-flex items-center gap-1.5">${iconBed}<span>${escapeHtml(listing.beds)} Bd</span></span>`);
        if (listing.baths != null) specItems.push(`<span class="inline-flex items-center gap-1.5">${iconBath}<span>${escapeHtml(listing.baths)} Ba</span></span>`);
        if (listing.sqft) specItems.push(`<span class="inline-flex items-center gap-1.5">${iconSqft}<span>${escapeHtml(Number(listing.sqft).toLocaleString('en-CA'))} Sq Ft</span></span>`);
        if (listing.property_type) specItems.push(`<span class="inline-flex items-center gap-1.5 text-stone-500">${iconHome}<span class="truncate max-w-[120px]">${escapeHtml(listing.property_type)}</span></span>`);

        return `
            <article class="bg-white border border-stone-200 hover:border-brand-navy/35 shadow-sm hover:shadow-2xl hover:-translate-y-1 transition-all duration-300 flex flex-col overflow-hidden group">
                <!-- Native 3:2 landscape framing; overlays stay away from top-left REALTOR® watermark -->
                <button type="button" data-action="open-modal" data-listing-key="${keyAttr}" class="relative block w-full aspect-[3/2] bg-brand-navyDeep overflow-hidden text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-lime">
                    <img
                        src="${escapeHtml(photoUrl)}"
                        alt="${escapeHtml(cleanAddr)}"
                        loading="lazy"
                        class="w-full h-full object-cover object-center transition-transform duration-700 group-hover:scale-105"
                    />
                    <div class="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-transparent pointer-events-none"></div>
                    <span class="absolute top-0 right-0 bg-brand-lime text-brand-navy text-[10px] font-bold uppercase tracking-[0.2em] px-3.5 py-1.5 shadow">
                        For Sale
                    </span>
                    <span class="absolute bottom-3 left-3 bg-brand-navy/95 backdrop-blur-sm text-white border-l-2 border-brand-lime px-3.5 py-1.5 text-base font-semibold tracking-tight shadow-lg">
                        ${escapeHtml(formatCurrency(listing.price))}
                    </span>
                    ${listing.id ? `<span class="absolute bottom-3 right-3 bg-black/60 backdrop-blur-sm text-white/95 text-[10px] font-medium tracking-[0.12em] px-2.5 py-1">MLS&reg; ${escapeHtml(listing.id)}</span>` : ''}
                </button>

                <div class="p-5 flex flex-col flex-1">
                    <h3 class="font-serif text-xl font-normal text-brand-navy leading-snug mb-1 line-clamp-1">
                        <button type="button" data-action="open-modal" data-listing-key="${keyAttr}" class="text-left hover:text-brand-lime transition-colors cursor-pointer" title="${escapeHtml(cleanAddr)}">
                            ${escapeHtml(cleanAddr)}
                        </button>
                    </h3>
                    <p class="text-xs text-stone-500 font-light tracking-wide mb-3.5 truncate" title="${escapeHtml(locationLabel)}">${escapeHtml(locationLabel)}</p>

                    ${specItems.length ? `<div class="border-t border-stone-100 pt-3 mb-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-slate-700">${specItems.join('')}</div>` : '<div class="mb-3.5"></div>'}

                    <!-- Refined CREA-Compliant Brokerage Attribution & Compact Actions -->
                    <div class="mt-auto border-t border-stone-100 pt-3 flex items-center justify-between gap-2.5">
                        <p class="text-[11px] text-stone-400 font-light truncate min-w-0 flex-1" title="Listed by ${escapeHtml(office)}">
                            Listed by <span class="text-stone-500 font-normal">${escapeHtml(office)}</span>
                        </p>
                        <div class="flex items-center gap-2 shrink-0">
                            <a
                                href="${escapeHtml(inquiryHref)}"
                                data-action="open-inquiry"
                                data-listing-key="${keyAttr}"
                                class="text-[10px] font-semibold uppercase tracking-[0.15em] text-brand-navy hover:text-brand-lime transition-colors whitespace-nowrap"
                            >
                                Book Showing
                            </a>
                            <span class="h-3 w-px bg-stone-200" aria-hidden="true"></span>
                            <button
                                type="button"
                                data-action="open-modal"
                                data-listing-key="${keyAttr}"
                                class="text-[10px] font-semibold uppercase tracking-[0.15em] bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-2.5 py-1.5 transition-colors cursor-pointer whitespace-nowrap"
                            >
                                Details &rarr;
                            </button>
                        </div>
                    </div>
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
                return `<button type="button" disabled class="px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] border border-stone-200 text-stone-300 cursor-not-allowed">${label}</button>`;
            }
            const cls = active
                ? 'bg-brand-navy text-white border-brand-navy'
                : 'bg-white text-brand-navy border-stone-300 hover:border-brand-navy';
            return `<button type="button" data-action="goto-page" data-page="${page}" class="px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] border ${cls} transition-colors cursor-pointer">${label}</button>`;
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
    // Interactive Leaflet Map View (All Matching Listings)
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
                iconCreateFunction: (cluster) => window.L.divIcon({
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
                <div class="relative w-full aspect-[4/3] bg-brand-navyDeep overflow-hidden mb-2.5">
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
                    <button type="button" data-action="open-modal" data-listing-key="${keyAttr}" class="flex-1 bg-white border border-brand-navy text-brand-navy px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider cursor-pointer hover:bg-stone-50">
                        Details
                    </button>
                    <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${keyAttr}" class="flex-1 bg-brand-navy text-white text-center px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider hover:bg-brand-lime hover:text-brand-navy">
                        Showing
                    </a>
                </div>
            </div>
        `;
    }

    function renderMapMarkers() {
        ensureMapInitialized();
        if (!state.map || !state.clusterGroup) return;
        state.clusterGroup.clearLayers();
        const totalMatching = state.filteredListings.length;
        const mappable = state.filteredListings.filter((item) => {
            const lat = Number(item.lat);
            const lng = Number(item.lng);
            return Number.isFinite(lat) && Number.isFinite(lng) && lat > 40 && lat < 85 && lng < -50 && lng > -145;
        });
        if (el.mapBanner) {
            el.mapBanner.textContent = isPreSyncState()
                ? 'Interactive map is ready and centered on Burlington & Hamilton — live MLS® pins will appear after the first GitHub Actions sync.'
                : `Showing ${mappable.length.toLocaleString('en-CA')} mapped listing${mappable.length === 1 ? '' : 's'} out of ${totalMatching.toLocaleString('en-CA')} matching propert${totalMatching === 1 ? 'y' : 'ies'}.`;
        }
        if (mappable.length === 0) {
            state.map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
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
        if (bounds.length === 1) state.map.setView(bounds[0], 14);
        else state.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
    }

    // -----------------------------------------------------------------------
    // Full-Screen Luxury Property Detail Showcase (#mls-modal)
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
        window.L.marker([lat, lng], {
            icon: window.L.divIcon({
                className: 'mls-price-pin-wrapper',
                html: `<div class="mls-price-pin">${escapeHtml(formatShortPrice(listing.price))}</div>`,
                iconSize: [null, null],
                iconAnchor: [32, 16],
            }),
        }).addTo(map);
        state.detailMap = map;
        setTimeout(() => map.invalidateSize(), 120);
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

    function openModalByKey(key, updateUrl = true) {
        if (!key) return;
        const found = state.allListings.find(
            (item) => String(item.key || item.id) === String(key) || String(item.id) === String(key)
        );
        if (!found || !el.modal || !el.modalBody) return;

        state.modalListing = found;
        state.modalPhotoIndex = 0;
        state.calcDownPct = 20;
        state.calcRatePct = 4.79;
        state.calcAmortYears = 25;

        renderModalContent();
        el.modal.classList.remove('hidden');
        el.modal.scrollTop = 0;
        document.body.style.overflow = 'hidden';
        if (updateUrl && found.id) updateUrlListingParam(found.id);
        initDetailMap(found);
    }

    function closeModal() {
        if (!el.modal) return;
        destroyDetailMap();
        closeLightbox();
        el.modal.classList.add('hidden');
        state.modalListing = null;
        updateUrlListingParam(null);
        if (!el.inquiryModal || el.inquiryModal.classList.contains('hidden')) {
            document.body.style.overflow = '';
        }
    }

    function syncActivePhotoUI() {
        if (!state.modalListing) return;
        const photos = getListingPhotos(state.modalListing);
        const url = photos[state.modalPhotoIndex] || PLACEHOLDER_IMG;
        const counterText = `${state.modalPhotoIndex + 1} / ${photos.length}`;

        const mainImg = document.getElementById('mls-modal-photo');
        const counter = document.getElementById('mls-modal-photo-counter');
        if (mainImg) mainImg.src = url;
        if (counter) counter.textContent = counterText;

        document.querySelectorAll('[data-action="modal-thumb"]').forEach((btn) => {
            const idx = parseInt(btn.getAttribute('data-photo-index') || '-1', 10);
            if (idx === state.modalPhotoIndex) {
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

    function stepModalPhoto(delta) {
        if (!state.modalListing) return;
        const photos = getListingPhotos(state.modalListing);
        if (photos.length <= 1) return;
        state.modalPhotoIndex = (state.modalPhotoIndex + delta + photos.length) % photos.length;
        syncActivePhotoUI();
    }

    function openLightbox() {
        if (!state.modalListing || !el.lightbox) return;
        const photos = getListingPhotos(state.modalListing);
        state.lightboxOpen = true;
        if (el.lightboxPhoto) el.lightboxPhoto.src = photos[state.modalPhotoIndex] || PLACEHOLDER_IMG;
        if (el.lightboxCounter) el.lightboxCounter.textContent = `${state.modalPhotoIndex + 1} / ${photos.length}`;
        const showNav = photos.length > 1;
        el.lightboxPrev?.classList.toggle('hidden', !showNav);
        el.lightboxNext?.classList.toggle('hidden', !showNav);
        el.lightbox.classList.remove('hidden');
    }

    function closeLightbox() {
        state.lightboxOpen = false;
        el.lightbox?.classList.add('hidden');
    }

    function updateMortgageReadout() {
        if (!state.modalListing) return;
        const price = Number(state.modalListing.price) || 0;
        const downDollar = price * (state.calcDownPct / 100);
        const monthly = calcCanadianMonthlyPayment(price, state.calcDownPct, state.calcRatePct, state.calcAmortYears);

        const rateEl = document.getElementById('mls-calc-rate-val');
        const downEl = document.getElementById('mls-calc-down-val');
        const monthlyEl = document.getElementById('mls-calc-monthly');
        if (rateEl) rateEl.textContent = `${state.calcRatePct.toFixed(2)}%`;
        if (downEl) downEl.textContent = formatCurrency(downDollar);
        if (monthlyEl) monthlyEl.textContent = formatCurrency(monthly);

        document.querySelectorAll('[data-calc-down]').forEach((btn) => {
            const val = Number(btn.getAttribute('data-calc-down'));
            const active = val === state.calcDownPct;
            btn.classList.toggle('bg-brand-lime', active);
            btn.classList.toggle('text-brand-navy', active);
            btn.classList.toggle('border-brand-lime', active);
            btn.classList.toggle('bg-white/5', !active);
            btn.classList.toggle('text-stone-300', !active);
            btn.classList.toggle('border-white/15', !active);
        });
        document.querySelectorAll('[data-calc-amort]').forEach((btn) => {
            const val = Number(btn.getAttribute('data-calc-amort'));
            const active = val === state.calcAmortYears;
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
            <details ${openByDefault ? 'open' : ''} class="bg-white border border-stone-200 overflow-hidden">
                <summary class="flex items-center justify-between gap-4 px-6 py-4 cursor-pointer select-none hover:bg-stone-50 transition-colors">
                    <span class="font-serif text-xl font-light text-brand-navy">${escapeHtml(title)}</span>
                    <svg class="mls-chevron w-4 h-4 text-brand-lime shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
                </summary>
                <div class="px-6 pb-5 pt-1 border-t border-stone-100">${rowsHtml}</div>
            </details>
        `;
    }

    function renderModalContent() {
        const listing = state.modalListing;
        if (!listing || !el.modalBody) return;

        const photos = getListingPhotos(listing);
        const currentPhoto = photos[state.modalPhotoIndex] || PLACEHOLDER_IMG;
        const cleanAddr = formatCleanAddress(listing.address);
        const cleanSub = formatCleanSubdivision(listing.subdivision);
        const locationLine = [cleanSub, listing.city, listing.province, listing.postal_code].filter(Boolean).join(', ');
        const realtorUrl = getRealtorCaUrl(listing);
        const inquiryHref = getInquiryHref(listing);
        const keyAttr = escapeHtml(listing.key || listing.id || '');
        const office = listing.office || 'MLS® Participating Brokerage';
        const priceNum = Number(listing.price) || 0;
        const listedDateStr = formatDateShort(listing.listed_date || listing.modified);
        const updatedStr = formatTimestamp(listing.modified);

        // Thumbnail strip
        const thumbsHtml = photos.length > 1
            ? `
                <div class="bg-[#00142C] border-t border-white/10">
                    <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-3">
                        <div class="mls-thumbs-strip flex items-center gap-2.5 overflow-x-auto pb-1">
                            ${photos
                                .map(
                                    (url, idx) => `
                                    <button
                                        type="button"
                                        data-action="modal-thumb"
                                        data-photo-index="${idx}"
                                        aria-label="View photo ${idx + 1}"
                                        class="flex-shrink-0 w-24 h-16 bg-brand-navyDeep overflow-hidden cursor-pointer transition-all ${idx === state.modalPhotoIndex ? 'ring-2 ring-brand-lime opacity-100' : 'opacity-60 hover:opacity-90'}"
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

        // 6-Column KPI Strip
        const kpis = [
            { label: 'Bedrooms', value: listing.beds != null ? listing.beds : '—' },
            { label: 'Bathrooms', value: listing.baths != null ? listing.baths : '—' },
            { label: 'Living Area', value: listing.sqft ? `${Number(listing.sqft).toLocaleString('en-CA')} Sq Ft` : '—' },
            { label: 'Property Type', value: listing.property_type || 'Residential' },
            { label: 'Parking', value: listing.parking != null ? `${listing.parking} Space${listing.parking === 1 ? '' : 's'}` : (listing.garage != null ? `${listing.garage} Garage` : '—') },
            { label: listing.lot_size ? 'Lot Size' : 'Year Built', value: listing.lot_size || listing.year_built || '—' },
        ];
        const kpiStripHtml = kpis
            .map(
                (k) => `
                <div class="px-4 py-4 text-center border-r border-stone-200 last:border-r-0">
                    <span class="block text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400 mb-1">${escapeHtml(k.label)}</span>
                    <span class="font-serif text-lg sm:text-xl font-light text-brand-navy leading-tight">${escapeHtml(k.value)}</span>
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
                                <div class="flex items-start gap-2.5 bg-white border border-stone-200 px-4 py-3 text-sm text-slate-700 font-light">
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
                <section class="bg-white border border-stone-200 p-6 sm:p-8">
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

        // Single-Property Location Map
        const hasCoords = Number.isFinite(Number(listing.lat)) && Number.isFinite(Number(listing.lng)) && Number(listing.lat) > 40 && Number(listing.lat) < 85;
        const mapQuery = hasCoords
            ? `${listing.lat},${listing.lng}`
            : encodeURIComponent(`${cleanAddr}, ${listing.city || ''}, ON`);
        const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${mapQuery}`;
        const streetViewUrl = hasCoords
            ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${listing.lat},${listing.lng}`
            : googleMapsUrl;

        const locationSectionHtml = `
            <section class="bg-stone-100 border border-stone-200 p-6 sm:p-8">
                <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
                    <div>
                        <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Neighbourhood</span>
                        <h2 class="font-serif text-3xl font-light text-brand-navy">Location &amp; Map</h2>
                        <p class="text-xs text-stone-500 font-light mt-1">${escapeHtml(locationLine)}</p>
                    </div>
                    <div class="flex flex-wrap gap-2">
                        <a href="${escapeHtml(googleMapsUrl)}" target="_blank" rel="noopener noreferrer" class="border border-brand-navy text-brand-navy hover:bg-brand-navy hover:text-white px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors">
                            Google Maps &#8599;
                        </a>
                        ${hasCoords ? `<a href="${escapeHtml(streetViewUrl)}" target="_blank" rel="noopener noreferrer" class="border border-stone-300 hover:border-brand-navy text-brand-navy px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors">Street View &#8599;</a>` : ''}
                    </div>
                </div>
                ${hasCoords ? '<div id="mls-detail-map" class="w-full h-[340px] border border-stone-200 bg-white"></div>' : '<p class="text-sm text-stone-500 font-light bg-white border border-stone-200 p-6">Exact map pin is not provided by the local board for this listing. Use Google Maps above to explore the surrounding neighbourhood.</p>'}
            </section>
        `;

        // Mortgage Calculator initial readout
        const initDownDollar = priceNum * (state.calcDownPct / 100);
        const initMonthly = calcCanadianMonthlyPayment(priceNum, state.calcDownPct, state.calcRatePct, state.calcAmortYears);

        // Similar Properties Strip
        const similar = getSimilarListings(listing);
        const similarHtml = similar.length
            ? `
                <section class="bg-white border-t border-stone-200 py-14 sm:py-16">
                    <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10">
                        <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                            <div>
                                <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Explore Nearby</span>
                                <h2 class="font-serif text-3xl font-light text-brand-navy">Similar Properties${listing.city ? ` in ${escapeHtml(listing.city)}` : ''}</h2>
                            </div>
                            <button type="button" data-action="close-modal" class="text-xs font-semibold uppercase tracking-[0.18em] text-brand-navy hover:text-brand-lime transition-colors cursor-pointer self-start sm:self-auto">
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
                                        <button type="button" data-action="open-modal" data-listing-key="${simKey}" class="bg-stone-50 border border-stone-200 hover:border-brand-navy/40 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 text-left overflow-hidden flex flex-col cursor-pointer group">
                                            <div class="relative w-full aspect-[3/2] bg-brand-navyDeep overflow-hidden">
                                                <img src="${escapeHtml(getPrimaryPhoto(sim))}" alt="${escapeHtml(simAddr)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                                                <span class="absolute bottom-2 left-2 bg-brand-navy/95 text-white border-l-2 border-brand-lime px-2.5 py-1 text-xs font-semibold">${escapeHtml(formatCurrency(sim.price))}</span>
                                            </div>
                                            <div class="p-4 flex flex-col flex-1">
                                                <p class="font-serif text-base text-brand-navy leading-snug line-clamp-1 mb-0.5">${escapeHtml(simAddr)}</p>
                                                <p class="text-[11px] text-stone-500 font-light mb-2">${escapeHtml(sim.city || '')}</p>
                                                ${simSpecs ? `<p class="text-[11px] text-slate-600 font-medium mb-2">${escapeHtml(simSpecs)}</p>` : ''}
                                                <p class="mt-auto text-[10px] text-stone-400 font-light truncate">Listed by ${escapeHtml(sim.office || 'MLS® Brokerage')}</p>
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

        el.modalBody.innerHTML = `
            <!-- Sticky Top Navigation Bar -->
            <div class="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-stone-200 shadow-sm">
                <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                        <button type="button" data-action="close-modal" class="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-brand-navy hover:text-brand-lime transition-colors cursor-pointer shrink-0">
                            <span aria-hidden="true">&larr;</span><span>Back to Listings</span>
                        </button>
                        <span class="hidden sm:inline-block h-5 w-px bg-stone-200" aria-hidden="true"></span>
                        <span class="hidden sm:inline-block bg-brand-lime/20 text-brand-navy text-[10px] font-bold uppercase tracking-[0.18em] px-2.5 py-1 shrink-0">For Sale</span>
                        ${listing.id ? `<span class="hidden md:inline-block text-xs text-stone-500 font-medium truncate">MLS&reg; ${escapeHtml(listing.id)}</span>` : ''}
                    </div>
                    <div class="flex items-center gap-2.5 shrink-0">
                        <button type="button" data-action="share-listing" class="inline-flex items-center gap-1.5 border border-stone-300 hover:border-brand-navy text-brand-navy px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer">
                            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/></svg>
                            <span id="mls-share-label">Share</span>
                        </button>
                        <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${keyAttr}" class="inline-flex items-center justify-center bg-brand-lime hover:bg-brand-limeHover text-brand-navy px-4 py-2 text-[10px] font-bold uppercase tracking-[0.16em] transition-colors whitespace-nowrap">
                            Book a Showing
                        </a>
                    </div>
                </div>
            </div>

            <!-- Dark Navy Cinematic Gallery Stage -->
            <div class="bg-brand-navyDeep relative">
                <div class="max-w-[1360px] mx-auto relative flex items-center justify-center min-h-[300px] sm:min-h-[440px] lg:min-h-[520px] px-2 sm:px-6 py-4">
                    <button type="button" data-action="open-lightbox" class="block w-full flex items-center justify-center cursor-zoom-in focus:outline-none" aria-label="Open photo in fullscreen lightbox">
                        <img id="mls-modal-photo" src="${escapeHtml(currentPhoto)}" alt="${escapeHtml(cleanAddr)}" class="max-w-full max-h-[520px] object-contain shadow-2xl" />
                    </button>
                    ${photos.length > 1 ? `
                        <button type="button" data-action="modal-prev" aria-label="Previous photo" class="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 bg-brand-navyDeep/85 hover:bg-brand-lime text-white hover:text-brand-navy border border-white/25 w-11 h-11 flex items-center justify-center text-lg transition-colors cursor-pointer">&larr;</button>
                        <button type="button" data-action="modal-next" aria-label="Next photo" class="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 bg-brand-navyDeep/85 hover:bg-brand-lime text-white hover:text-brand-navy border border-white/25 w-11 h-11 flex items-center justify-center text-lg transition-colors cursor-pointer">&rarr;</button>
                    ` : ''}
                    <button type="button" data-action="open-lightbox" class="absolute bottom-5 left-5 bg-black/65 hover:bg-brand-lime text-white hover:text-brand-navy text-[10px] font-semibold uppercase tracking-[0.18em] px-3 py-1.5 backdrop-blur-sm transition-colors cursor-pointer">
                        Expand Photo
                    </button>
                    <span id="mls-modal-photo-counter" class="absolute bottom-5 right-5 bg-black/65 text-white text-[11px] font-medium px-3 py-1.5 backdrop-blur-sm">${state.modalPhotoIndex + 1} / ${photos.length}</span>
                </div>
                ${thumbsHtml}
            </div>

            <!-- White Editorial Title / Price Band -->
            <div class="bg-white border-b border-stone-200">
                <div class="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-8 sm:py-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
                    <div>
                        <div class="flex flex-wrap items-center gap-2.5 mb-3">
                            <span class="bg-brand-lime/20 text-brand-navy text-[10px] font-bold uppercase tracking-[0.2em] px-2.5 py-1">For Sale</span>
                            ${listing.id ? `<span class="text-xs font-medium text-stone-500 tracking-wide">MLS&reg; #${escapeHtml(listing.id)}</span>` : ''}
                        </div>
                        <h1 class="font-serif text-3xl sm:text-4xl lg:text-5xl font-light text-brand-navy leading-tight mb-2">${escapeHtml(cleanAddr)}</h1>
                        <p class="text-stone-500 text-sm sm:text-base font-light">${escapeHtml(locationLine)}</p>
                    </div>
                    <div class="md:text-right shrink-0">
                        <p class="font-serif text-4xl sm:text-5xl font-light text-brand-navy leading-none">${escapeHtml(formatCurrency(listing.price))}</p>
                        ${listedDateStr ? `<p class="text-xs text-stone-400 font-light mt-2">${listing.listed_date ? 'Listed' : 'Updated'} ${escapeHtml(listedDateStr)}</p>` : ''}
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
                        ${accordionsHtml ? `
                            <section>
                                <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.26em] mb-1.5">Specifications</span>
                                <h2 class="font-serif text-3xl font-light text-brand-navy mb-5">Property Details</h2>
                                <div class="space-y-3">${accordionsHtml}</div>
                            </section>
                        ` : ''}
                        ${locationSectionHtml}
                    </div>

                    <!-- Right Sticky Column -->
                    <aside class="lg:sticky lg:top-24 space-y-6">
                        <!-- 1. Ken Morgan Direct Concierge Card -->
                        <div class="bg-brand-navyDeep text-white p-6 border-t-4 border-brand-lime shadow-xl relative overflow-hidden">
                            <div class="ambient-glow w-[16rem] h-[16rem] top-[-6rem] right-[-6rem]"></div>
                            <div class="relative z-10">
                                <div class="flex items-center gap-3.5 pb-5 mb-5 border-b border-white/15">
                                    <img src="${HEADSHOT_URL}" alt="Ken Morgan, REALTOR®" class="w-14 h-14 rounded-full object-cover object-top border-2 border-brand-lime shrink-0" />
                                    <div>
                                        <p class="font-serif text-xl font-light text-white leading-tight">Ken Morgan</p>
                                        <p class="text-[10px] uppercase tracking-[0.18em] text-brand-lime font-semibold mt-0.5">REALTOR&reg; &middot; Casora Realty Inc.</p>
                                    </div>
                                </div>
                                <div class="space-y-2.5 text-xs mb-6">
                                    <a href="tel:9056301225" class="flex items-center gap-2.5 text-stone-200 hover:text-brand-lime transition-colors">
                                        <span class="text-brand-lime font-semibold uppercase tracking-wider text-[10px] w-14">Direct</span>
                                        <span class="text-sm font-light">905-630-1225</span>
                                    </a>
                                    <a href="mailto:sales@kenmorgan.ca" class="flex items-center gap-2.5 text-stone-200 hover:text-brand-lime transition-colors">
                                        <span class="text-brand-lime font-semibold uppercase tracking-wider text-[10px] w-14">Email</span>
                                        <span class="text-sm font-light">sales@kenmorgan.ca</span>
                                    </a>
                                </div>
                                <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${keyAttr}" class="w-full inline-flex items-center justify-center bg-brand-lime hover:bg-brand-limeHover text-brand-navy px-6 py-4 text-xs font-bold uppercase tracking-[0.18em] transition-colors text-center">
                                    Request Info / Book a Showing
                                </a>
                            </div>
                        </div>

                        <!-- 2. Built-In Canadian Mortgage Calculator -->
                        ${priceNum > 0 ? `
                            <div class="bg-[#050505] text-white p-6 border border-white/10 shadow-xl">
                                <span class="block text-brand-lime text-[10px] font-semibold uppercase tracking-[0.24em] mb-1">Estimate Payments</span>
                                <h3 class="font-serif text-2xl font-light text-white mb-5">Mortgage Calculator</h3>

                                <div class="space-y-4">
                                    <div class="flex items-center justify-between text-xs border-b border-white/10 pb-3">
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
                                            <span class="text-stone-400 uppercase tracking-[0.14em]">Down Payment</span>
                                            <span id="mls-calc-down-val" class="text-white font-medium">${escapeHtml(formatCurrency(initDownDollar))}</span>
                                        </div>
                                        <div class="grid grid-cols-5 gap-1.5">
                                            ${[5, 10, 20, 25, 35].map((pct) => `<button type="button" data-calc-down="${pct}" class="py-1.5 text-[11px] font-semibold border transition-colors cursor-pointer ${pct === state.calcDownPct ? 'bg-brand-lime text-brand-navy border-brand-lime' : 'bg-white/5 text-stone-300 border-white/15 hover:border-brand-lime'}">${pct}%</button>`).join('')}
                                        </div>
                                    </div>

                                    <div>
                                        <span class="block text-xs text-stone-400 uppercase tracking-[0.14em] mb-2">Amortization</span>
                                        <div class="grid grid-cols-4 gap-1.5">
                                            ${[15, 20, 25, 30].map((yr) => `<button type="button" data-calc-amort="${yr}" class="py-1.5 text-[11px] font-semibold border transition-colors cursor-pointer ${yr === state.calcAmortYears ? 'bg-brand-lime text-brand-navy border-brand-lime' : 'bg-white/5 text-stone-300 border-white/15 hover:border-brand-lime'}">${yr} yr</button>`).join('')}
                                        </div>
                                    </div>

                                    <div class="pt-4 border-t border-white/15 text-center">
                                        <span class="block text-[10px] uppercase tracking-[0.22em] text-stone-400 mb-1">Est. Monthly Payment</span>
                                        <p id="mls-calc-monthly" class="font-serif text-4xl font-light text-brand-lime">${escapeHtml(formatCurrency(initMonthly))}</p>
                                        <p class="text-[10px] text-stone-500 font-light mt-2 leading-relaxed">Canadian semi-annual compounding estimate. Excludes CMHC insurance, taxes &amp; utilities.</p>
                                        <a href="../tools/home-financing-toolkit/" class="inline-block mt-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-300 hover:text-brand-lime underline">Full Financing &amp; Rent vs. Buy Toolkit &rarr;</a>
                                    </div>
                                </div>
                            </div>
                        ` : ''}

                        <!-- 3. Official CREA Listing Source & Attribution Box -->
                        <div class="bg-white border border-stone-200 p-5 shadow-sm">
                            <div class="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-stone-100">
                                <div>
                                    <span class="block text-[10px] font-bold uppercase tracking-[0.22em] text-brand-lime mb-1">Listing Source</span>
                                    <p class="text-xs text-stone-500 font-light leading-snug">Verify complete official details on REALTOR.ca.</p>
                                    <a href="${escapeHtml(realtorUrl)}" target="_blank" rel="noopener noreferrer" class="inline-block mt-2.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-brand-navy underline hover:text-brand-lime">View on REALTOR.ca &rarr;</a>
                                </div>
                                <a
                                    href="${escapeHtml(realtorUrl)}"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="flex-shrink-0 block w-[90px] h-[90px] min-w-[90px] aspect-square hover:opacity-90 transition-opacity"
                                    aria-label="View MLS® ${escapeHtml(listing.id || '')} on REALTOR.ca® — Powered by REALTOR.ca®"
                                    title="View full listing on REALTOR.ca®"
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

            ${similarHtml}
        `;
    }

    // -----------------------------------------------------------------------
    // In-Page Direct Concierge & Showing Request Modal
    // -----------------------------------------------------------------------
    function openInquiryByKey(key) {
        if (!key || !el.inquiryModal || !el.inquiryForm) return;
        const listing = state.allListings.find(
            (item) => String(item.key || item.id) === String(key) || String(item.id) === String(key)
        );
        if (!listing) return;

        const photoUrl = getPrimaryPhoto(listing);
        const cleanAddr = formatCleanAddress(listing.address);
        const fullAddr = [cleanAddr, listing.city, listing.province].filter(Boolean).join(', ');
        const mlsId = listing.id ? String(listing.id) : '';
        const office = listing.office || 'MLS® Participating Brokerage';

        if (el.inquiryPropertyCard) {
            el.inquiryPropertyCard.innerHTML = `
                <p class="text-[9px] font-semibold uppercase tracking-[0.2em] text-brand-lime mb-2">Selected Property</p>
                <div class="w-full aspect-[4/3] bg-black/40 overflow-hidden mb-3">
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
            el.inquiryStatus.className = 'hidden text-xs sm:text-sm font-light px-4 py-3 border';
        }
        el.inquiryForm.classList.remove('hidden');
        el.inquirySuccess?.classList.add('hidden');
        el.inquiryModal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
        el.inquiryName?.focus();
    }

    function closeInquiryModal(closeDetailToo = false) {
        el.inquiryModal?.classList.add('hidden');
        if (closeDetailToo) closeModal();
        if (!el.modal || el.modal.classList.contains('hidden')) {
            document.body.style.overflow = '';
        }
    }

    function showInquiryStatus(message, tone) {
        if (!el.inquiryStatus) return;
        el.inquiryStatus.textContent = message;
        el.inquiryStatus.className = 'text-xs sm:text-sm font-light px-4 py-3 border';
        if (tone === 'error') el.inquiryStatus.classList.add('bg-red-50', 'border-red-300', 'text-red-900');
        else el.inquiryStatus.classList.add('bg-lime-50', 'border-brand-lime', 'text-brand-navy');
    }

    async function handleInquirySubmit(event) {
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
                showInquiryStatus(data.message || 'Unable to send right now. Please call 905-630-1225 or email sales@kenmorgan.ca.', 'error');
            }
        } catch (_) {
            showInquiryStatus('Connection error. Please call 905-630-1225 or email sales@kenmorgan.ca.', 'error');
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = originalHTML;
            }
        }
    }

    // -----------------------------------------------------------------------
    // Events
    // -----------------------------------------------------------------------
    function bindEvents() {
        let searchTimer = null;
        el.searchInput?.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => applyFilters(true), 160);
        });

        [el.citySelect, el.priceSelect, el.bedsSelect, el.typeSelect, el.sortSelect].forEach((control) => {
            control?.addEventListener('change', () => applyFilters(true));
        });

        el.resetBtn?.addEventListener('click', resetFilters);
        el.viewGridBtn?.addEventListener('click', () => setView('grid'));
        el.viewMapBtn?.addEventListener('click', () => setView('map'));

        // Live mortgage calculator rate slider inside detail view
        document.addEventListener('input', (event) => {
            if (event.target && event.target.id === 'mls-calc-rate') {
                state.calcRatePct = Number(event.target.value) || 4.79;
                updateMortgageReadout();
            }
        });

        // Delegated click handlers across grid, pagination, map popups, detail view, lightbox
        document.addEventListener('click', (event) => {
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

            if (action === 'open-modal') {
                event.preventDefault();
                openModalByKey(target.getAttribute('data-listing-key'), true);
            } else if (action === 'close-modal') {
                event.preventDefault();
                closeModal();
            } else if (action === 'open-inquiry') {
                event.preventDefault();
                openInquiryByKey(target.getAttribute('data-listing-key'));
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
            } else if (action === 'modal-prev') {
                stepModalPhoto(-1);
            } else if (action === 'modal-next') {
                stepModalPhoto(1);
            } else if (action === 'modal-thumb') {
                const idx = parseInt(target.getAttribute('data-photo-index') || '0', 10);
                if (Number.isFinite(idx)) {
                    state.modalPhotoIndex = idx;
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
            } else if (action === 'share-listing') {
                const labelEl = document.getElementById('mls-share-label');
                const shareUrl = window.location.href;
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(shareUrl).then(() => {
                        if (labelEl) {
                            labelEl.textContent = 'Link Copied!';
                            setTimeout(() => { labelEl.textContent = 'Share'; }, 2000);
                        }
                    }).catch(() => {});
                }
            }
        });

        // Lightbox controls
        el.lightboxClose?.addEventListener('click', closeLightbox);
        el.lightboxPrev?.addEventListener('click', () => stepModalPhoto(-1));
        el.lightboxNext?.addEventListener('click', () => stepModalPhoto(1));
        el.lightbox?.addEventListener('click', (event) => {
            if (event.target === el.lightbox) closeLightbox();
        });

        // Modal controls
        el.modalClose?.addEventListener('click', closeModal);
        el.inquiryClose?.addEventListener('click', () => closeInquiryModal(false));
        el.inquiryCancel?.addEventListener('click', () => closeInquiryModal(false));
        el.inquiryContinue?.addEventListener('click', () => closeInquiryModal(true));
        el.inquiryModal?.addEventListener('click', (event) => {
            if (event.target === el.inquiryModal) closeInquiryModal(false);
        });
        el.inquiryForm?.addEventListener('submit', handleInquirySubmit);

        // Layered Escape / Arrow keys
        document.addEventListener('keydown', (event) => {
            if (state.lightboxOpen) {
                if (event.key === 'Escape') closeLightbox();
                else if (event.key === 'ArrowLeft') stepModalPhoto(-1);
                else if (event.key === 'ArrowRight') stepModalPhoto(1);
                return;
            }
            if (el.inquiryModal && !el.inquiryModal.classList.contains('hidden')) {
                if (event.key === 'Escape') closeInquiryModal(false);
                return;
            }
            if (!el.modal || el.modal.classList.contains('hidden')) return;
            if (event.key === 'Escape') closeModal();
            else if (event.key === 'ArrowLeft') stepModalPhoto(-1);
            else if (event.key === 'ArrowRight') stepModalPhoto(1);
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        cacheElements();
        if (!el.gridContainer) return;
        bindEvents();
        loadListings();
    });
})();
