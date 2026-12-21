(() => {
    'use strict';

    const DATA_URL = '../assets/data/listings.json';
    const BADGE_URL = '../assets/images/logos/powered-by-realtor-ca.svg';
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
        modalListing: null,
        modalPhotoIndex: 0,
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
    // Security & Formatting Helpers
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
            // Fall through to fallback
        }
        return fallback;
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
        if (num >= 1000) {
            return `$${Math.round(num / 1000)}K`;
        }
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

    function getInquiryHref(listing) {
        const addrParts = [listing.address, listing.city, listing.province].filter(Boolean);
        const fullAddr = addrParts.join(', ');
        const params = new URLSearchParams();
        if (listing.id) params.set('mls', String(listing.id));
        if (fullAddr) params.set('address', fullAddr);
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
        if (!cleaned.length) {
            cleaned.push(getPrimaryPhoto(listing));
        }
        return cleaned;
    }

    function isPreSyncState() {
        return !state.lastUpdatedUtc && state.allListings.length === 0;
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
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const data = await response.json();
            state.lastUpdatedUtc = data.last_updated_utc || null;
            state.targetCities = Array.isArray(data.target_cities) && data.target_cities.length
                ? data.target_cities
                : FALLBACK_CITIES.slice();
            state.allListings = Array.isArray(data.listings) ? data.listings : [];
        } catch (err) {
            renderErrorState();
            return;
        }

        populateCityDropdown();
        populatePropertyTypeDropdown();
        applyQueryPreselection();
        updateLastUpdatedLabel();
        applyFilters(true);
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
            if (target) {
                el.citySelect.value = target.value;
            }
        }
        const queryView = (params.get('view') || '').trim().toLowerCase();
        if (queryView === 'map') {
            setView('map', false);
        }
    }

    function updateLastUpdatedLabel() {
        if (!el.statusBar) return;
        const formatted = formatTimestamp(state.lastUpdatedUtc);
        if (formatted) {
            el.statusBar.textContent = `Last Synced: ${formatted}`;
        } else {
            el.statusBar.textContent = 'Sync Status: Awaiting Initial CREA DDF® Run';
        }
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

            if (propType) {
                const itemType = String(item.property_type || '').toLowerCase();
                if (!itemType.includes(propType)) return false;
            }

            if (keyword) {
                const haystack = [
                    item.id,
                    item.address,
                    item.city,
                    item.subdivision,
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
            if (sortBy === 'price-asc') {
                return (Number(a.price) || 0) - (Number(b.price) || 0);
            }
            if (sortBy === 'price-desc') {
                return (Number(b.price) || 0) - (Number(a.price) || 0);
            }
            // newest
            const ta = Date.parse(a.modified || '') || 0;
            const tb = Date.parse(b.modified || '') || 0;
            return tb - ta;
        });

        state.filteredListings = filtered;
        updateSummaryLabel();

        if (state.view === 'map') {
            renderMapMarkers();
        } else {
            renderGrid();
        }
    }

    function updateSummaryLabel() {
        if (!el.resultsSummary) return;
        if (isPreSyncState()) {
            el.resultsSummary.textContent = 'Ready for first automated MLS® feed sync (11 markets configured)';
            return;
        }
        const total = state.filteredListings.length;
        const all = state.allListings.length;
        if (total === all) {
            el.resultsSummary.textContent = `${total.toLocaleString('en-CA')} active residential listing${total === 1 ? '' : 's'}`;
        } else {
            el.resultsSummary.textContent = `Showing ${total.toLocaleString('en-CA')} of ${all.toLocaleString('en-CA')} active listing${all === 1 ? '' : 's'}`;
        }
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
            if (state.map) {
                setTimeout(() => state.map.invalidateSize(), 60);
            }
            if (triggerRender) renderMapMarkers();
        } else {
            el.mapWrapper?.classList.add('hidden');
            el.gridContainer?.classList.remove('hidden');
            el.pagination?.classList.remove('hidden');
            if (triggerRender) renderGrid();
        }
    }

    // -----------------------------------------------------------------------
    // Rendering: Grid, Empty States & Pagination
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
                    Please refresh in a moment, browse Canada-wide listings directly on REALTOR.ca, or request custom alerts below and Ken will send matching properties directly.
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
            .map(
                (city) =>
                    `<span class="border border-stone-200 bg-stone-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-navy">${escapeHtml(city)}</span>`
            )
            .join('');

        return `
            <div class="col-span-full bg-white border border-stone-200 border-t-4 border-t-brand-lime p-8 md:p-14 text-center shadow-sm">
                <div class="w-16 h-16 mx-auto mb-6 border border-brand-lime/60 bg-stone-50 flex items-center justify-center text-brand-navy">
                    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                </div>
                <span class="block text-brand-lime text-[11px] font-semibold uppercase tracking-[0.26em] mb-3">CREA DDF&reg; Integration Ready</span>
                <h3 class="font-serif text-3xl md:text-4xl font-light text-brand-navy mb-4">
                    Live MLS&reg; Sync Awaiting First Workflow Run
                </h3>
                <p class="text-stone-500 text-sm md:text-base font-light max-w-2xl mx-auto leading-relaxed mb-7">
                    Your automated twice-daily CREA DDF&reg; listing feed is wired and ready to populate active residential homes, prices, photos, brokerage attribution, and interactive map pins across all 11 local Ontario markets. Once the first GitHub Actions sync runs, live properties will appear here automatically.
                </p>
                <div class="flex flex-wrap justify-center gap-2 max-w-3xl mx-auto mb-9">
                    ${citiesChips}
                </div>
                <div class="flex flex-wrap justify-center items-center gap-4">
                    <a href="#buyer-alerts" class="inline-flex items-center gap-2 bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-8 py-4 text-xs font-semibold uppercase tracking-[0.2em] transition-all duration-300">
                        Get Private Area Alerts
                    </a>
                    <a href="https://www.realtor.ca/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 border border-stone-300 hover:border-brand-navy text-brand-navy px-7 py-4 text-xs font-semibold uppercase tracking-[0.18em] transition-colors">
                        Explore All of Canada on REALTOR.ca &rarr;
                    </a>
                </div>
                <div class="mt-10 pt-6 border-t border-stone-100 flex flex-col items-center gap-2">
                    <a href="https://www.realtor.ca/" target="_blank" rel="noopener noreferrer" class="inline-block w-[90px] h-[90px] min-w-[90px] aspect-square hover:opacity-90 transition-opacity" aria-label="Powered by REALTOR.ca®">
                        <img src="${BADGE_URL}" alt="Powered by REALTOR.ca®" width="90" height="90" class="w-[90px] h-[90px] aspect-square object-contain" />
                    </a>
                    <span class="text-[11px] text-stone-400 font-light">Listings refreshed automatically every 12 hours via CREA DDF&reg;</span>
                </div>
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
        const realtorUrl = getRealtorCaUrl(listing);
        const inquiryHref = getInquiryHref(listing);
        const office = listing.office || 'MLS® Participating Brokerage';
        const specs = [];
        if (listing.beds != null) specs.push(`${listing.beds} Bed`);
        if (listing.baths != null) specs.push(`${listing.baths} Bath`);
        if (listing.sqft) specs.push(`${Number(listing.sqft).toLocaleString('en-CA')} Sq Ft`);

        const locationLabel = [listing.subdivision, listing.city].filter(Boolean).join(' · ') || 'Ontario';
        const keyAttr = escapeHtml(listing.key || listing.id || '');

        return `
            <article class="bg-white border border-stone-200 hover:border-brand-navy/40 shadow-sm hover:shadow-xl transition-all duration-300 flex flex-col overflow-hidden group">
                <!-- Uncropped photo container preserves original listing watermarks -->
                <button type="button" data-action="open-modal" data-listing-key="${keyAttr}" class="relative block w-full aspect-[4/3] bg-brand-navyDeep overflow-hidden text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-lime">
                    <img
                        src="${escapeHtml(photoUrl)}"
                        alt="${escapeHtml(listing.address || 'Property listing')}"
                        loading="lazy"
                        class="w-full h-full object-contain transition-transform duration-500 group-hover:scale-[1.02]"
                    />
                    <span class="absolute top-3 left-3 bg-brand-lime text-brand-navy text-[10px] font-bold uppercase tracking-[0.18em] px-2.5 py-1 shadow">
                        ${escapeHtml(listing.property_type || 'Residential')}
                    </span>
                    ${listing.id ? `<span class="absolute top-3 right-3 bg-brand-navyDeep/85 backdrop-blur-sm text-white text-[10px] font-medium tracking-[0.12em] px-2.5 py-1">MLS&reg; ${escapeHtml(listing.id)}</span>` : ''}
                </button>

                <div class="p-6 flex flex-col flex-1">
                    <p class="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-400 mb-1.5 truncate">${escapeHtml(locationLabel)}</p>
                    <p class="font-serif text-2xl font-light text-brand-navy mb-1">${escapeHtml(formatCurrency(listing.price))}</p>
                    <h3 class="text-sm font-medium text-slate-800 mb-2 leading-snug line-clamp-2 min-h-[2.5rem]">
                        <button type="button" data-action="open-modal" data-listing-key="${keyAttr}" class="text-left hover:text-brand-navy hover:underline cursor-pointer">
                            ${escapeHtml(listing.address || 'Address Available Upon Request')}
                        </button>
                    </h3>
                    ${specs.length ? `<p class="text-xs text-stone-500 font-light tracking-wide mb-4">${escapeHtml(specs.join(' · '))}</p>` : '<div class="mb-4"></div>'}

                    <!-- Mandatory CREA Attribution Row: Brokerage Name + 90×90 Clickable Badge -->
                    <div class="mt-auto pt-4 border-t border-stone-100 flex items-center justify-between gap-3">
                        <div class="min-w-0 flex-1">
                            <span class="block text-[9px] font-semibold uppercase tracking-[0.18em] text-stone-400 mb-0.5">Listed by</span>
                            <p class="text-[11px] font-medium text-brand-navy leading-tight break-words">${escapeHtml(office)}</p>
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

                    <div class="mt-4 pt-4 border-t border-stone-100 flex flex-col sm:flex-row gap-2.5">
                        <button
                            type="button"
                            data-action="open-modal"
                            data-listing-key="${keyAttr}"
                            class="flex-1 inline-flex items-center justify-center border border-brand-navy text-brand-navy hover:bg-stone-50 px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer"
                        >
                            View Details
                        </button>
                        <a
                            href="${escapeHtml(inquiryHref)}"
                            data-action="open-inquiry"
                            data-listing-key="${keyAttr}"
                            class="flex-1 inline-flex items-center justify-center bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors text-center"
                        >
                            Book Showing
                        </a>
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
        const pageItems = state.filteredListings.slice(start, start + PAGE_SIZE);
        el.gridContainer.innerHTML = pageItems.map(buildCardHtml).join('');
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
                if (prev && p - prev > 1) {
                    buttons.push('<span class="px-2 text-stone-400 text-xs">&hellip;</span>');
                }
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
                iconCreateFunction: (cluster) => {
                    const count = cluster.getChildCount();
                    return window.L.divIcon({
                        html: `<div class="mls-cluster-icon"><span>${count}</span></div>`,
                        className: 'mls-cluster-wrapper',
                        iconSize: [42, 42],
                    });
                },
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
        const keyAttr = escapeHtml(listing.key || listing.id || '');
        const specs = [];
        if (listing.beds != null) specs.push(`${listing.beds} Bd`);
        if (listing.baths != null) specs.push(`${listing.baths} Ba`);

        return `
            <div class="mls-popup-card">
                <div class="relative w-full aspect-[4/3] bg-brand-navyDeep overflow-hidden mb-2.5">
                    <img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(listing.address || 'Property')}" class="w-full h-full object-contain" />
                </div>
                <p class="font-serif text-lg font-medium text-brand-navy leading-tight m-0">${escapeHtml(formatCurrency(listing.price))}</p>
                <p class="text-xs font-medium text-slate-800 leading-snug mt-0.5 mb-1">${escapeHtml(listing.address || '')}${listing.city ? `, ${escapeHtml(listing.city)}` : ''}</p>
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
            if (isPreSyncState()) {
                el.mapBanner.textContent =
                    'Interactive map is ready and centered on Burlington & Hamilton — live MLS® pins will appear after the first GitHub Actions sync.';
            } else {
                el.mapBanner.textContent = `Showing ${mappable.length.toLocaleString('en-CA')} mapped listing${mappable.length === 1 ? '' : 's'} out of ${totalMatching.toLocaleString('en-CA')} matching propert${totalMatching === 1 ? 'y' : 'ies'}.`;
            }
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

            const pinIcon = window.L.divIcon({
                className: 'mls-price-pin-wrapper',
                html: `<div class="mls-price-pin">${escapeHtml(formatShortPrice(listing.price))}</div>`,
                iconSize: [null, null],
                iconAnchor: [32, 16],
                popupAnchor: [0, -14],
            });

            const marker = window.L.marker([lat, lng], { icon: pinIcon });
            marker.bindPopup(() => buildPopupHtml(listing), {
                maxWidth: 310,
                minWidth: 260,
                className: 'mls-leaflet-popup',
            });
            state.clusterGroup.addLayer(marker);
        });

        if (bounds.length === 1) {
            state.map.setView(bounds[0], 14);
        } else if (bounds.length > 1) {
            state.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
        }
    }

    // -----------------------------------------------------------------------
    // Detail Modal & Gallery Carousel
    // -----------------------------------------------------------------------
    function openModalByKey(key) {
        if (!key) return;
        const found = state.allListings.find(
            (item) => String(item.key || item.id) === String(key) || String(item.id) === String(key)
        );
        if (!found || !el.modal || !el.modalBody) return;

        state.modalListing = found;
        state.modalPhotoIndex = 0;
        renderModalContent();
        el.modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
        el.modalClose?.focus();
    }

    function closeModal() {
        if (!el.modal) return;
        el.modal.classList.add('hidden');
        state.modalListing = null;
        if (!el.inquiryModal || el.inquiryModal.classList.contains('hidden')) {
            document.body.style.overflow = '';
        }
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
        const addrLine = listing.address || 'Address Available Upon Request';
        const fullAddr = [listing.address, listing.city, listing.province].filter(Boolean).join(', ');
        const mlsId = listing.id ? String(listing.id) : '';
        const office = listing.office || 'MLS® Participating Brokerage';

        if (el.inquiryPropertyCard) {
            el.inquiryPropertyCard.innerHTML = `
                <p class="text-[9px] font-semibold uppercase tracking-[0.2em] text-brand-lime mb-2">Selected Property</p>
                <div class="w-full aspect-[4/3] bg-black/40 overflow-hidden mb-3">
                    <img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(addrLine)}" class="w-full h-full object-contain" />
                </div>
                <p class="font-serif text-xl font-light text-white leading-tight">${escapeHtml(formatCurrency(listing.price))}</p>
                <p class="text-xs font-medium text-stone-100 mt-1 leading-snug">${escapeHtml(addrLine)}</p>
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
        if (el.inquiryMessage) {
            el.inquiryMessage.value = `I would like to request more information / book a showing for ${desc}.`;
        }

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
        if (el.inquiryModal) {
            el.inquiryModal.classList.add('hidden');
        }
        if (closeDetailToo) {
            closeModal();
        }
        if (!el.modal || el.modal.classList.contains('hidden')) {
            document.body.style.overflow = '';
        }
    }

    function showInquiryStatus(message, tone) {
        if (!el.inquiryStatus) return;
        el.inquiryStatus.textContent = message;
        el.inquiryStatus.className = 'text-xs sm:text-sm font-light px-4 py-3 border';
        if (tone === 'error') {
            el.inquiryStatus.classList.add('bg-red-50', 'border-red-300', 'text-red-900');
        } else {
            el.inquiryStatus.classList.add('bg-lime-50', 'border-brand-lime', 'text-brand-navy');
        }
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
                showInquiryStatus(
                    data.message || 'Unable to send right now. Please call 905-630-1225 or email sales@kenmorgan.ca.',
                    'error'
                );
            }
        } catch (err) {
            showInquiryStatus(
                'Connection error. Please call 905-630-1225 or email sales@kenmorgan.ca.',
                'error'
            );
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = originalHTML;
            }
        }
    }

    function stepModalPhoto(delta) {
        if (!state.modalListing) return;
        const photos = getListingPhotos(state.modalListing);
        if (photos.length <= 1) return;
        state.modalPhotoIndex = (state.modalPhotoIndex + delta + photos.length) % photos.length;
        const img = el.modalBody?.querySelector('#mls-modal-photo');
        const counter = el.modalBody?.querySelector('#mls-modal-photo-counter');
        if (img) img.src = photos[state.modalPhotoIndex];
        if (counter) counter.textContent = `${state.modalPhotoIndex + 1} / ${photos.length}`;
    }

    function renderModalContent() {
        const listing = state.modalListing;
        if (!listing || !el.modalBody) return;

        const photos = getListingPhotos(listing);
        const currentPhoto = photos[state.modalPhotoIndex] || PLACEHOLDER_IMG;
        const realtorUrl = getRealtorCaUrl(listing);
        const inquiryHref = getInquiryHref(listing);
        const office = listing.office || 'MLS® Participating Brokerage';
        const location = [listing.subdivision, listing.city, listing.province, listing.postal_code]
            .filter(Boolean)
            .join(', ');

        const specs = [
            { label: 'Bedrooms', value: listing.beds != null ? listing.beds : '—' },
            { label: 'Bathrooms', value: listing.baths != null ? listing.baths : '—' },
            { label: 'Living Area', value: listing.sqft ? `${Number(listing.sqft).toLocaleString('en-CA')} Sq Ft` : '—' },
            { label: 'Property Type', value: listing.property_type || 'Residential' },
        ];

        const specsHtml = specs
            .map(
                (s) => `
                <div class="bg-stone-50 border border-stone-200 p-4">
                    <span class="block text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400 mb-1">${escapeHtml(s.label)}</span>
                    <span class="font-serif text-lg text-brand-navy font-light">${escapeHtml(s.value)}</span>
                </div>
            `
            )
            .join('');

        const navHtml =
            photos.length > 1
                ? `
                    <button type="button" data-action="modal-prev" aria-label="Previous photo" class="absolute left-3 top-1/2 -translate-y-1/2 bg-brand-navyDeep/85 hover:bg-brand-lime text-white hover:text-brand-navy w-10 h-10 flex items-center justify-center transition-colors cursor-pointer">&larr;</button>
                    <button type="button" data-action="modal-next" aria-label="Next photo" class="absolute right-3 top-1/2 -translate-y-1/2 bg-brand-navyDeep/85 hover:bg-brand-lime text-white hover:text-brand-navy w-10 h-10 flex items-center justify-center transition-colors cursor-pointer">&rarr;</button>
                    <span id="mls-modal-photo-counter" class="absolute bottom-3 right-3 bg-brand-navyDeep/85 text-white text-[11px] font-medium px-3 py-1">${state.modalPhotoIndex + 1} / ${photos.length}</span>
                `
                : '';

        el.modalBody.innerHTML = `
            <div class="grid grid-cols-1 lg:grid-cols-12">
                <!-- Left Uncropped Gallery -->
                <div class="lg:col-span-7 relative bg-brand-navyDeep flex items-center justify-center min-h-[280px] lg:min-h-[520px] overflow-hidden">
                    <img id="mls-modal-photo" src="${escapeHtml(currentPhoto)}" alt="${escapeHtml(listing.address || 'Property listing')}" class="w-full h-full max-h-[580px] object-contain" />
                    ${navHtml}
                </div>

                <!-- Right Details & Compliance Panel -->
                <div class="lg:col-span-5 p-6 sm:p-8 flex flex-col max-h-[82vh] overflow-y-auto">
                    <div class="pr-8 mb-4">
                        ${listing.id ? `<p class="text-[10px] font-semibold uppercase tracking-[0.22em] text-brand-lime mb-1.5">MLS&reg; # ${escapeHtml(listing.id)}</p>` : ''}
                        <p class="font-serif text-3xl sm:text-4xl font-light text-brand-navy mb-2">${escapeHtml(formatCurrency(listing.price))}</p>
                        <h3 class="text-lg font-medium text-slate-800 leading-snug">${escapeHtml(listing.address || 'Address Available Upon Request')}</h3>
                        <p class="text-xs text-stone-500 font-light mt-1">${escapeHtml(location)}</p>
                    </div>

                    <div class="grid grid-cols-2 gap-3 mb-6">
                        ${specsHtml}
                    </div>

                    ${listing.remarks ? `
                        <div class="mb-6">
                            <h4 class="text-[10px] font-semibold uppercase tracking-[0.2em] text-brand-navy mb-2">Property Overview</h4>
                            <p class="text-sm text-stone-600 font-light leading-relaxed">${escapeHtml(listing.remarks)}</p>
                        </div>
                    ` : ''}

                    <!-- Mandatory Brokerage Attribution + 90×90 Clickable Badge -->
                    <div class="mt-auto pt-5 border-t border-stone-200 flex items-center justify-between gap-4 mb-6">
                        <div class="min-w-0">
                            <span class="block text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-400 mb-0.5">Listed by</span>
                            <p class="text-sm font-medium text-brand-navy leading-snug break-words">${escapeHtml(office)}</p>
                            ${listing.modified ? `<p class="text-[10px] text-stone-400 font-light mt-1">Updated ${escapeHtml(formatTimestamp(listing.modified) || '')}</p>` : ''}
                        </div>
                        <a
                            href="${escapeHtml(realtorUrl)}"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="flex-shrink-0 block w-[90px] h-[90px] min-w-[90px] aspect-square hover:opacity-90 transition-opacity"
                            aria-label="View full listing on REALTOR.ca®"
                        >
                            <img src="${BADGE_URL}" alt="Powered by REALTOR.ca®" width="90" height="90" class="w-[90px] h-[90px] aspect-square object-contain" />
                        </a>
                    </div>

                    <div class="flex flex-col sm:flex-row gap-3">
                        <a href="${escapeHtml(inquiryHref)}" data-action="open-inquiry" data-listing-key="${escapeHtml(listing.key || listing.id || '')}" class="flex-1 inline-flex items-center justify-center bg-brand-navy hover:bg-brand-lime text-white hover:text-brand-navy px-6 py-4 text-xs font-semibold uppercase tracking-[0.18em] transition-colors text-center">
                            Request Info / Book Showing
                        </a>
                        <a href="${escapeHtml(realtorUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center border border-stone-300 hover:border-brand-navy text-brand-navy px-5 py-4 text-xs font-semibold uppercase tracking-[0.18em] transition-colors text-center">
                            REALTOR.ca &rarr;
                        </a>
                    </div>
                </div>
            </div>
        `;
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

        // Delegated clicks across grid, pagination, map popups, and modal
        document.addEventListener('click', (event) => {
            const target = event.target.closest('[data-action]');
            if (!target) return;

            const action = target.getAttribute('data-action');
            if (action === 'open-modal') {
                event.preventDefault();
                openModalByKey(target.getAttribute('data-listing-key'));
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
            }
        });

        el.modalClose?.addEventListener('click', closeModal);
        el.modal?.addEventListener('click', (event) => {
            if (event.target === el.modal) closeModal();
        });

        el.inquiryClose?.addEventListener('click', () => closeInquiryModal(false));
        el.inquiryCancel?.addEventListener('click', () => closeInquiryModal(false));
        el.inquiryContinue?.addEventListener('click', () => closeInquiryModal(true));
        el.inquiryModal?.addEventListener('click', (event) => {
            if (event.target === el.inquiryModal) closeInquiryModal(false);
        });
        el.inquiryForm?.addEventListener('submit', handleInquirySubmit);

        document.addEventListener('keydown', (event) => {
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
