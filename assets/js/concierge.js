/*
 * Ken Morgan Real Estate — Guided Real Estate Concierge (Zero-Cost, Private, Live MLS® Powered)
 * Self-contained widget: Navy (#002A5C) + Lime (#A4C214) + Playfair Display
 * - Pulls REAL matching properties directly from assets/data/listings.json
 * - Multi-step Buying, Home Evaluation, Selling, Area Info & Quick Q&A flows
 * - In-widget horizontal listing carousel + Quick Look preview panel
 * - Brief tasteful typing indicator (never stalls!) + transparent fallback for off-topic questions
 * - Minimize, New Conversation (+), and saved Past Conversations history (localStorage)
 * - Direct Web3Forms submission straight to sales@kenmorgan.ca (no third-party chat platform)
 */
(function () {
    'use strict';
    if (window.__KM_CONCIERGE_LOADED) return;
    window.__KM_CONCIERGE_LOADED = true;

    const WEB3FORMS_KEY = '603499e7-1839-4fb6-b948-7654608b8ef1';
    const STORAGE_KEY = 'km_concierge_history_v1';

    // Determine relative root path from current <script> src so it works at /, /listings/, /past-sales/slug/, etc.
    const selfScript = document.currentScript || Array.from(document.querySelectorAll('script[src]')).find((s) => s.src.includes('concierge.js'));
    let ROOT_PREFIX = '';
    if (selfScript) {
        const rawSrc = selfScript.getAttribute('src') || '';
        const idx = rawSrc.indexOf('assets/js/concierge.js');
        if (idx >= 0) ROOT_PREFIX = rawSrc.slice(0, idx);
    }

    const LISTINGS_URL = `${ROOT_PREFIX}assets/data/listings.json`;
    const SITE_INDEX_URL = `${ROOT_PREFIX}assets/data/site-search.json`;
    const AVATAR_URL = `${ROOT_PREFIX}assets/images/shared/ken-morgan-suit-headshot.png`;

    let cachedListings = null;
    let listingsPromise = null;
    let cachedSiteIndex = null;
    let siteIndexPromise = null;

    function loadListingsOnce() {
        if (cachedListings) return Promise.resolve(cachedListings);
        if (listingsPromise) return listingsPromise;
        listingsPromise = fetch(LISTINGS_URL)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
                cachedListings = Array.isArray(d?.listings) ? d.listings : [];
                return cachedListings;
            })
            .catch(() => {
                cachedListings = [];
                return cachedListings;
            });
        return listingsPromise;
    }

    function loadSiteIndexOnce() {
        if (cachedSiteIndex) return Promise.resolve(cachedSiteIndex);
        if (siteIndexPromise) return siteIndexPromise;
        siteIndexPromise = fetch(SITE_INDEX_URL)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
                cachedSiteIndex = Array.isArray(d?.entries) ? d.entries : [];
                return cachedSiteIndex;
            })
            .catch(() => {
                cachedSiteIndex = [];
                return cachedSiteIndex;
            });
        return siteIndexPromise;
    }

    const SEARCH_STOP_WORDS = new Set([
        'the', 'a', 'an', 'in', 'on', 'of', 'to', 'for', 'is', 'are', 'was', 'be',
        'what', 'whats', 'how', 'when', 'where', 'which', 'who', 'why', 'about',
        'with', 'involved', 'my', 'me', 'i', 'im', 'can', 'could', 'you', 'your',
        'show', 'find', 'look', 'looking', 'do', 'does', 'need', 'there', 'some',
        'like', 'tell', 'and', 'or', 'at', 'by', 'from', 'it', 'this', 'that', 'any',
        'info', 'information', 'page', 'pages', 'site', 'website', 'link', 'links'
    ]);

    function searchSiteEntries(entries, rawQuery) {
        const low = String(rawQuery || '').toLowerCase().trim();
        if (!low || !entries.length) return [];
        const rawTokens = low.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
        const tokens = rawTokens.filter((t) => !SEARCH_STOP_WORDS.has(t));
        const activeTokens = tokens.length ? tokens : rawTokens;
        if (!activeTokens.length) return [];

        const phraseClean = activeTokens.join(' ');
        const scored = [];
        entries.forEach((entry) => {
            const title = String(entry.title || '').toLowerCase();
            const section = String(entry.section || '').toLowerCase();
            const snippet = String(entry.snippet || '').toLowerCase();
            const text = String(entry.text || '').toLowerCase();
            let score = 0;

            if (phraseClean.length >= 4 && (title.includes(phraseClean) || text.includes(phraseClean))) {
                score += title.includes(phraseClean) ? 14 : 6;
            }
            let matchedCount = 0;
            activeTokens.forEach((tok) => {
                let hit = false;
                if (title.includes(tok)) { score += 7; hit = true; }
                if (section.includes(tok)) { score += 4; hit = true; }
                if (snippet.includes(tok)) { score += 3; hit = true; }
                if (text.includes(tok)) { score += 1.5; hit = true; }
                if (hit) matchedCount += 1;
            });

            if (matchedCount === 0) return;
            // Require strong relevance for multi-word queries
            if (activeTokens.length >= 2 && matchedCount < Math.min(2, activeTokens.length)) {
                score -= 2;
            }
            // Slight boost for deep-linked guides & resource tabs over generic page wrappers
            if (String(entry.url || '').includes('#')) score += 1.5;

            if (score >= 4) {
                scored.push({ entry, score });
            }
        });

        scored.sort((a, b) => b.score - a.score);
        const seen = new Set();
        const top = [];
        for (const row of scored) {
            if (seen.has(row.entry.url)) continue;
            seen.add(row.entry.url);
            top.push(row.entry);
            if (top.length >= 3) break;
        }
        return top;
    }

    function renderSiteResultsCard(results, queryText) {
        addBotMsg(`Here ${results.length === 1 ? 'is the best match' : `are the top ${results.length} matches`} on my site for <strong>&ldquo;${esc(queryText)}&rdquo;</strong>:`);
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-left:32px;';
        results.forEach((r) => {
            const href = `${ROOT_PREFIX}${r.url}`;
            const a = document.createElement('a');
            a.href = href;
            a.style.cssText = 'display:block;text-decoration:none;background:rgba(255,255,255,0.08);border:1px solid rgba(164,194,20,0.42);border-radius:11px;padding:10px 12px;transition:all 0.2s;';
            a.innerHTML = `
                <div style="font-size:9px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#A4C214;margin-bottom:3px;">${esc(r.section || 'Page')}</div>
                <div style="font-size:13px;font-weight:600;color:#fff;line-height:1.3;">${esc(r.title)} <span style="color:#A4C214;">&rarr;</span></div>
                <div style="font-size:11px;color:#cbd5e1;line-height:1.4;margin-top:4px;">${esc(r.snippet || '')}</div>
            `;
            a.addEventListener('mouseenter', () => { a.style.background = 'rgba(164,194,20,0.16)'; a.style.borderColor = '#A4C214'; });
            a.addEventListener('mouseleave', () => { a.style.background = 'rgba(255,255,255,0.08)'; a.style.borderColor = 'rgba(164,194,20,0.42)'; });
            wrap.appendChild(a);
        });
        msgsEl.appendChild(wrap);
        scrollBottom();
        addChips([
            { label: 'Send a quick note', onClick: () => startQuickNoteFlow(`Question about: ${queryText}`) },
            { label: 'Start over', onClick: () => { addUserMsg('Start over'); botReplyWithDots(() => { addBotMsg("No problem—what would you like to explore next?"); showHomeChips(); }, 420); } },
        ]);
    }

    function esc(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function fmtPrice(n) {
        const num = Number(n);
        if (!Number.isFinite(num) || num <= 0) return 'Price on Request';
        return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(num);
    }

    // CREA DDF groups detached, townhouses, and condos together as "Single Family",
    // so infer the true residential style from remarks & address clues.
    const NON_RESIDENTIAL_TYPES = ['vacant land', 'business', 'industrial', 'office', 'retail', 'agriculture', 'institutional'];

    function isResidentialListing(item) {
        const pt = String(item.property_type || '').toLowerCase();
        if (!pt) return true;
        return !NON_RESIDENTIAL_TYPES.some((bad) => pt.includes(bad));
    }

    function classifyListingType(item) {
        const pt = String(item.property_type || '').toLowerCase();
        const rm = String(item.remarks || '').toLowerCase();
        const addr = String(item.address || '').toLowerCase();

        if (!isResidentialListing(item)) return 'NonResidential';
        if (pt.includes('multi')) return 'Multi-family';
        if (pt.includes('condo')) return 'Condo';
        if (pt.includes('town') || pt.includes('row')) return 'Town';

        if (/\b(townhomes?|townhouses?|town\s*homes?|row\s*\/?\s*townhouse|freehold\s+town|condo\s+town|stacked\s+town|end[- ]unit\s+town)\b/.test(rm)) {
            return 'Town';
        }
        if (/\b(condos?|condominiums?|apartments?|penthouses?|high[- ]?rise|condo\s+suite|loft)\b/.test(rm)) {
            return 'Condo';
        }
        if (/unit\s*#?\s*\d+/.test(addr) && /\b(maintenance\s+fee|condo\s+fee|monthly\s+fee|underground|elevator|locker|amenities|balcony|building)\b/.test(rm)) {
            return 'Condo';
        }
        if (pt.includes('single') || pt.includes('detached')) return 'Single Family';
        return 'Other';
    }

    function displayListingType(item) {
        const c = classifyListingType(item);
        if (c === 'Town') return 'Townhouse';
        if (c === 'Condo') return 'Condo';
        if (c === 'Single Family') return 'Detached';
        return item.property_type || 'Residential';
    }

    // -------------------------------------------------------------------------
    // Styles (Scoped to #km-concierge-root)
    // -------------------------------------------------------------------------
    function injectStyles() {
        if (document.getElementById('km-concierge-styles')) return;
        const style = document.createElement('style');
        style.id = 'km-concierge-styles';
        style.textContent = `
            #km-concierge-root { font-family: 'Inter', system-ui, -apple-system, sans-serif; }
            #km-cg-launcher {
                position: fixed; bottom: 88px; right: 20px; z-index: 95;
                display: inline-flex; align-items: center; gap: 10px;
                background: linear-gradient(145deg, #002A5C, #001B3B);
                color: #fff; border: 2px solid #A4C214; border-radius: 9999px;
                padding: 8px 16px 8px 8px; cursor: pointer;
                box-shadow: 0 14px 34px rgba(0, 27, 59, 0.38);
                transition: transform 0.25s ease, box-shadow 0.25s ease;
            }
            @media (min-width: 768px) { #km-cg-launcher { bottom: 26px; right: 92px; } }
            #km-cg-launcher:hover { transform: translateY(-2px); box-shadow: 0 18px 40px rgba(0, 27, 59, 0.48); }
            #km-cg-launcher img { width: 34px; height: 34px; border-radius: 9999px; object-fit: cover; object-position: top; border: 1.5px solid #A4C214; }
            #km-cg-panel {
                position: fixed; bottom: 82px; right: 14px; z-index: 110;
                width: min(390px, calc(100vw - 28px)); height: min(610px, calc(100vh - 110px));
                background: #0b192c; color: #f8fafc;
                border: 1px solid rgba(164, 194, 20, 0.45); border-radius: 18px;
                box-shadow: 0 28px 65px rgba(0, 15, 35, 0.55);
                display: none; flex-direction: column; overflow: hidden;
            }
            @media (min-width: 768px) { #km-cg-panel { bottom: 24px; right: 24px; } }
            #km-cg-panel.open { display: flex; animation: kmCgPop 0.25s cubic-bezier(0.22, 1, 0.36, 1); }
            @keyframes kmCgPop { from { opacity: 0; transform: translateY(14px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
            .km-cg-header {
                display: flex; align-items: center; justify-content: space-between;
                padding: 12px 14px; background: #001B3B; border-bottom: 1px solid rgba(255,255,255,0.12);
            }
            .km-cg-iconbtn {
                width: 30px; height: 30px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.14);
                background: rgba(255,255,255,0.05); color: #cbd5e1; cursor: pointer;
                display: inline-flex; align-items: center; justify-content: center; transition: all 0.2s;
            }
            .km-cg-iconbtn:hover { background: #A4C214; color: #002A5C; border-color: #A4C214; }
            .km-cg-body { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; position: relative; }
            .km-cg-body::-webkit-scrollbar { width: 5px; }
            .km-cg-body::-webkit-scrollbar-thumb { background: rgba(164,194,20,0.4); border-radius: 4px; }
            .km-cg-msg-bot {
                align-self: flex-start; max-width: 88%; display: flex; gap: 8px; align-items: flex-end;
            }
            .km-cg-msg-bot img { width: 24px; height: 24px; border-radius: 9999px; object-fit: cover; object-position: top; shrink: 0; flex-shrink: 0; border: 1px solid rgba(164,194,20,0.6); }
            .km-cg-bubble-bot {
                background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.12);
                color: #f1f5f9; padding: 10px 13px; border-radius: 14px 14px 14px 4px; font-size: 13px; line-height: 1.48;
            }
            .km-cg-bubble-user {
                align-self: flex-end; max-width: 84%;
                background: #A4C214; color: #002A5C; font-weight: 600;
                padding: 9px 13px; border-radius: 14px 14px 4px 14px; font-size: 13px; line-height: 1.4;
            }
            .km-cg-chips { display: flex; flex-wrap: wrap; gap: 6px; padding-left: 32px; }
            .km-cg-chip {
                background: rgba(255,255,255,0.06); color: #e2e8f0; border: 1px solid rgba(164,194,20,0.5);
                border-radius: 9999px; padding: 6px 12px; font-size: 12px; cursor: pointer; transition: all 0.2s;
            }
            .km-cg-chip:hover { background: #A4C214; color: #002A5C; font-weight: 600; }
            .km-cg-card {
                background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.14);
                border-radius: 14px; padding: 13px; margin-left: 32px;
            }
            .km-cg-dots { display: inline-flex; gap: 4px; align-items: center; padding: 4px 2px; }
            .km-cg-dots span { width: 6px; height: 6px; border-radius: 9999px; background: #A4C214; animation: kmCgDot 1.1s infinite ease-in-out; }
            .km-cg-dots span:nth-child(2) { animation-delay: 0.16s; }
            .km-cg-dots span:nth-child(3) { animation-delay: 0.32s; }
            @keyframes kmCgDot { 0%, 80%, 100% { transform: scale(0.65); opacity: 0.45; } 40% { transform: scale(1); opacity: 1; } }
            .km-cg-carousel { display: flex; gap: 10px; overflow-x: auto; padding: 4px 2px 8px 32px; scroll-snap-type: x mandatory; }
            .km-cg-carousel::-webkit-scrollbar { height: 5px; }
            .km-cg-carousel::-webkit-scrollbar-thumb { background: rgba(164,194,20,0.5); border-radius: 4px; }
            .km-cg-lcard {
                flex: 0 0 220px; scroll-snap-align: start; background: #fff; color: #002A5C;
                border-radius: 12px; overflow: hidden; border: 1px solid rgba(255,255,255,0.2);
                display: flex; flex-direction: column;
            }
            .km-cg-lcard img { width: 100%; height: 118px; object-fit: cover; display: block; }
            .km-cg-input {
                width: 100%; background: rgba(0,27,59,0.9); border: 1px solid rgba(255,255,255,0.22);
                color: #fff; border-radius: 9px; padding: 8px 11px; font-size: 13px; outline: none;
            }
            .km-cg-input:focus { border-color: #A4C214; }
            .km-cg-footer {
                padding: 10px 12px; background: #001B3B; border-top: 1px solid rgba(255,255,255,0.12);
                display: flex; gap: 8px; align-items: center;
            }
            .km-cg-overlay {
                position: absolute; inset: 0; background: #0b192c; z-index: 10;
                display: none; flex-direction: column; overflow-y: auto; padding: 14px;
            }
            .km-cg-overlay.open { display: flex; }
        `;
        document.head.appendChild(style);
    }

    // -------------------------------------------------------------------------
    // State & Persistence (Past Conversations)
    // -------------------------------------------------------------------------
    let historyList = [];
    try { historyList = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') || []; } catch (_) { historyList = []; }

    let currentConvo = { id: String(Date.now()), title: 'New conversation', ts: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), log: [] };

    function saveHistory() {
        if (!currentConvo.log.length) return;
        const idx = historyList.findIndex((c) => c.id === currentConvo.id);
        if (idx >= 0) historyList[idx] = currentConvo;
        else historyList.unshift(currentConvo);
        historyList = historyList.slice(0, 12);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(historyList)); } catch (_) {}
    }

    // -------------------------------------------------------------------------
    // DOM Scaffold
    // -------------------------------------------------------------------------
    injectStyles();
    const root = document.createElement('div');
    root.id = 'km-concierge-root';
    root.innerHTML = `
        <button id="km-cg-launcher" type="button" aria-label="Open Ken Morgan Real Estate Concierge">
            <img src="${AVATAR_URL}" alt="Ken Morgan" />
            <span style="display:flex;flex-direction:column;align-items:flex-start;line-height:1.15;">
                <span style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#A4C214;">Concierge</span>
                <span style="font-size:11px;font-weight:400;color:#f8fafc;">Ask Ken</span>
            </span>
        </button>

        <section id="km-cg-panel" role="dialog" aria-label="Ken Morgan Real Estate Concierge">
            <div class="km-cg-header">
                <div style="display:flex;align-items:center;gap:6px;">
                    <button id="km-cg-hist-btn" type="button" class="km-cg-iconbtn" title="Past conversations" aria-label="Past conversations">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                    </button>
                    <button id="km-cg-new-btn" type="button" class="km-cg-iconbtn" title="New conversation" aria-label="New conversation">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                    </button>
                </div>
                <div style="text-align:center;">
                    <div style="font-family:'Playfair Display',Georgia,serif;font-size:15px;color:#fff;">Ken Morgan</div>
                    <div style="font-size:9px;letter-spacing:0.22em;text-transform:uppercase;color:#A4C214;font-weight:700;">Real Estate Concierge</div>
                </div>
                <button id="km-cg-min-btn" type="button" class="km-cg-iconbtn" title="Minimize" aria-label="Minimize concierge">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>
                </button>
            </div>

            <div id="km-cg-body" class="km-cg-body">
                <div id="km-cg-messages" style="display:flex;flex-direction:column;gap:10px;"></div>
                <div id="km-cg-history" class="km-cg-overlay"></div>
                <div id="km-cg-detail" class="km-cg-overlay"></div>
            </div>

            <form id="km-cg-form" class="km-cg-footer">
                <input id="km-cg-text" type="text" class="km-cg-input" placeholder="Ask a question or pick an option..." autocomplete="off" />
                <button type="submit" aria-label="Send message" style="width:36px;height:36px;border-radius:9px;background:#A4C214;color:#002A5C;border:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                </button>
            </form>
        </section>
    `;
    document.body.appendChild(root);

    const launcher = document.getElementById('km-cg-launcher');
    const panel = document.getElementById('km-cg-panel');
    const bodyEl = document.getElementById('km-cg-body');
    const msgsEl = document.getElementById('km-cg-messages');
    const histEl = document.getElementById('km-cg-history');
    const detailEl = document.getElementById('km-cg-detail');
    const textInput = document.getElementById('km-cg-text');

    function scrollBottom() {
        setTimeout(() => { bodyEl.scrollTop = bodyEl.scrollHeight; }, 30);
    }

    function addBotMsg(html, save = true) {
        const wrap = document.createElement('div');
        wrap.className = 'km-cg-msg-bot';
        wrap.innerHTML = `<img src="${AVATAR_URL}" alt="" /><div class="km-cg-bubble-bot">${html}</div>`;
        msgsEl.appendChild(wrap);
        if (save) { currentConvo.log.push({ role: 'bot', html }); saveHistory(); }
        scrollBottom();
    }

    function addUserMsg(text, save = true) {
        const div = document.createElement('div');
        div.className = 'km-cg-bubble-user';
        div.textContent = text;
        msgsEl.appendChild(div);
        if (save) {
            if (currentConvo.title === 'New conversation') currentConvo.title = text.slice(0, 38);
            currentConvo.log.push({ role: 'user', text });
            saveHistory();
        }
        scrollBottom();
    }

    function botReplyWithDots(fn, delayMs = 680) {
        const wrap = document.createElement('div');
        wrap.className = 'km-cg-msg-bot';
        wrap.innerHTML = `<img src="${AVATAR_URL}" alt="" /><div class="km-cg-bubble-bot"><span class="km-cg-dots"><span></span><span></span><span></span></span></div>`;
        msgsEl.appendChild(wrap);
        scrollBottom();
        setTimeout(() => {
            wrap.remove();
            fn();
        }, delayMs);
    }

    function addChips(items) {
        const row = document.createElement('div');
        row.className = 'km-cg-chips';
        items.forEach((item) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'km-cg-chip';
            b.textContent = item.label;
            b.addEventListener('click', () => { row.remove(); item.onClick(); });
            row.appendChild(b);
        });
        msgsEl.appendChild(row);
        scrollBottom();
    }

    function showHomeChips() {
        addChips([
            { label: "I'm looking to buy", onClick: () => startBuyerFlow() },
            { label: "What's my home worth?", onClick: () => startValuationFlow() },
            { label: 'I want to sell my home', onClick: () => startSellerFlow() },
            { label: 'Send a quick note', onClick: () => startQuickNoteFlow() },
            { label: 'Set up area alerts', onClick: () => { addUserMsg('Set up area alerts'); window.location.href = `${ROOT_PREFIX}listings/#buyer-alerts`; } },
            { label: 'Affordability calculator', onClick: () => { addUserMsg('Affordability calculator'); window.location.href = `${ROOT_PREFIX}tools/home-financing-toolkit/#affordability`; } },
            { label: 'Explore 16 communities', onClick: () => { addUserMsg('Explore 16 communities'); window.location.href = `${ROOT_PREFIX}communities/`; } },
            { label: 'Closing costs & guides', onClick: () => { addUserMsg('Closing costs & guides'); window.location.href = `${ROOT_PREFIX}guides/`; } },
        ]);
    }

    function startWelcome() {
        msgsEl.innerHTML = '';
        histEl.classList.remove('open');
        detailEl.classList.remove('open');
        addBotMsg("Hi there! Welcome to <strong>Ken Morgan Real Estate</strong>. Whether you're buying, selling, or just exploring, I can help you right here. What brings you in today?", false);
        showHomeChips();
    }

    // -------------------------------------------------------------------------
    // BUYER GUIDED FLOW (1 of 4 -> REAL Live MLS® Carousel!)
    // -------------------------------------------------------------------------
    function startBuyerFlow() {
        addUserMsg("I'm looking to buy");
        const answers = { area: 'Burlington', type: 'Any', priceMax: Infinity, priceLabel: 'Any Price', timeline: 'Just exploring', minBeds: 0 };

        botReplyWithDots(() => {
            addBotMsg("Great! A few quick taps and I'll pull <strong>live MLS&reg; listings</strong> matching what you want.");
            showStep(1);
        });

        function showStep(step) {
            const card = document.createElement('div');
            card.className = 'km-cg-card';
            const header = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><span style="font-size:10px;font-weight:700;color:#A4C214;letter-spacing:0.16em;text-transform:uppercase;">Step ${step} of 4</span><span style="display:flex;gap:4px;">${[1,2,3,4].map((d) => `<span style="width:6px;height:6px;border-radius:9999px;background:${d<=step?'#A4C214':'rgba(255,255,255,0.2)'};"></span>`).join('')}</span></div>`;

            const renderOpts = (opts, onPick) => {
                const wrap = document.createElement('div');
                wrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;';
                opts.forEach((o) => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'km-cg-chip';
                    b.textContent = o.label;
                    b.addEventListener('click', () => { card.remove(); onPick(o); });
                    wrap.appendChild(b);
                });
                card.appendChild(wrap);
            };

            if (step === 1) {
                card.innerHTML = `${header}<div style="font-size:13px;font-weight:600;color:#fff;">Which area are you most interested in?</div>`;
                renderOpts(
                    ['Burlington', 'Oakville', 'Hamilton', 'Ancaster', 'Waterdown', 'Stoney Creek', 'Dundas', 'Grimsby', 'Milton'].map((c) => ({ label: c, value: c })),
                    (o) => { answers.area = o.value; showStep(2); }
                );
            } else if (step === 2) {
                card.innerHTML = `${header}<div style="font-size:13px;font-weight:600;color:#fff;">What type of home are you considering?</div>`;
                renderOpts(
                    [
                        { label: 'Detached', value: 'Single Family' },
                        { label: 'Townhouse', value: 'Town' },
                        { label: 'Condo', value: 'Condo' },
                        { label: 'Any type', value: 'Any' },
                    ],
                    (o) => { answers.type = o.value; showStep(3); }
                );
            } else if (step === 3) {
                card.innerHTML = `${header}<div style="font-size:13px;font-weight:600;color:#fff;">What price range should we start with?</div>`;
                renderOpts(
                    [
                        { label: 'Under $750K', min: 0, max: 750000 },
                        { label: '$750K – $1M', min: 750000, max: 1000000 },
                        { label: '$1M – $1.5M', min: 1000000, max: 1500000 },
                        { label: 'Over $1.5M', min: 1500000, max: Infinity },
                    ],
                    (o) => { answers.priceMin = o.min; answers.priceMax = o.max; answers.priceLabel = o.label; showStep(4); }
                );
            } else {
                card.innerHTML = `${header}<div style="font-size:13px;font-weight:600;color:#fff;">When are you hoping to move?</div>`;
                renderOpts(
                    ['As soon as possible', 'Within 3 months', 'Within 6 months', 'Just exploring'].map((t) => ({ label: t, value: t })),
                    (o) => {
                        answers.timeline = o.value;
                        addUserMsg(`${answers.area} · ${answers.priceLabel} · ${answers.timeline}`);
                        showMatches(answers);
                    }
                );
            }
            msgsEl.appendChild(card);
            scrollBottom();
        }
    }

    async function showMatches(answers) {
        const list = await loadListingsOnce();
        const allMatches = list
            .filter((item) => {
                if (answers.area && String(item.city || '').toLowerCase() !== answers.area.toLowerCase()) return false;
                if (!isResidentialListing(item)) return false;
                const p = Number(item.price) || 0;
                const hasMin = Number(answers.priceMin) > 0;
                const hasMax = Number.isFinite(answers.priceMax) && answers.priceMax < Infinity;
                if ((hasMin || hasMax) && p <= 0) return false;
                if (p < (answers.priceMin || 0) || p > (answers.priceMax || Infinity)) return false;
                if (answers.type && answers.type !== 'Any') {
                    const inferred = classifyListingType(item);
                    if (answers.type === 'Condo' && inferred !== 'Condo') return false;
                    if (answers.type === 'Town' && inferred !== 'Town') return false;
                    if (answers.type === 'Single Family' && inferred !== 'Single Family') return false;
                }
                if (answers.minBeds > 0 && !(Number(item.beds) >= answers.minBeds)) return false;
                return true;
            })
            .sort((a, b) => {
                const da = String(a.modified || a.listed_date || '');
                const db = String(b.modified || b.listed_date || '');
                if (da && db && da !== db) return db.localeCompare(da);
                return (Number(a.price) || 0) - (Number(b.price) || 0);
            });

        const totalCount = allMatches.length;
        const matches = allMatches.slice(0, 6);

        botReplyWithDots(() => {
            if (!matches.length) {
                addBotMsg(`I didn't find exact matches right now in <strong>${esc(answers.area)}</strong> under those filters. Want to browse all ${esc(answers.area)} listings, get instant alerts, or try another search?`);
                const chips = [];
                if (answers.type && answers.type !== 'Any') {
                    chips.push({
                        label: `All types (${answers.priceLabel})`,
                        onClick: () => {
                            const relaxed = { ...answers, type: 'Any' };
                            addUserMsg(`Show all types in ${answers.area} · ${answers.priceLabel}`);
                            showMatches(relaxed);
                        }
                    });
                }
                chips.push(
                    { label: `Browse ${answers.area}`, onClick: () => { window.location.href = `${ROOT_PREFIX}listings/?city=${encodeURIComponent(answers.area)}#mls-search`; } },
                    { label: `Get ${answers.area} Alerts`, onClick: () => { window.location.href = `${ROOT_PREFIX}listings/?area=${encodeURIComponent(answers.area)}#buyer-alerts`; } },
                    { label: 'Start over', onClick: () => { addUserMsg('Start over'); botReplyWithDots(() => { addBotMsg("No problem—what would you like to explore next?"); showHomeChips(); }, 420); } }
                );
                addChips(chips);
                return;
            }

            const typeNote = answers.type && answers.type !== 'Any'
                ? ` (${esc(answers.type === 'Single Family' ? 'Detached' : answers.type === 'Town' ? 'Townhouse' : answers.type)})`
                : '';
            addBotMsg(`I found <strong>${totalCount}</strong> live listing${totalCount > 1 ? 's' : ''} in <strong>${esc(answers.area)}</strong>${typeNote} &middot; ${esc(answers.priceLabel)}${totalCount > 6 ? ' — showing the 6 newest:' : ':'}`);
            const carousel = document.createElement('div');
            carousel.className = 'km-cg-carousel';
            matches.forEach((m) => {
                const card = document.createElement('div');
                card.className = 'km-cg-lcard';
                const imgSrc = m.photo || `${ROOT_PREFIX}assets/images/shared/showcase-living-staged.jpg`;
                const fullUrl = `${ROOT_PREFIX}listings/?listing=${encodeURIComponent(m.id || m.key || '')}`;
                const typeLbl = displayListingType(m);
                card.innerHTML = `
                    <a href="${esc(fullUrl)}" style="display:block;text-decoration:none;">
                        <img src="${esc(imgSrc)}" alt="${esc(m.address || '')}" loading="lazy" />
                    </a>
                    <div style="padding:10px;display:flex;flex-direction:column;flex:1;">
                        <div style="font-family:'Playfair Display',Georgia,serif;font-size:17px;color:#002A5C;font-weight:600;">${esc(fmtPrice(m.price))}</div>
                        <a href="${esc(fullUrl)}" style="font-size:11px;font-weight:600;color:#1e293b;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-decoration:none;">${esc(m.address || '')}</a>
                        <div style="font-size:10px;color:#64748b;margin-top:2px;">${m.beds != null ? `${m.beds} Bd` : ''}${m.baths != null ? ` · ${m.baths} Ba` : ''} · ${esc(typeLbl)}</div>
                        <div style="display:flex;gap:6px;margin-top:8px;">
                            <a href="${esc(fullUrl)}" style="flex:1;text-align:center;background:#002A5C;color:#fff;border-radius:7px;padding:7px 6px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;text-decoration:none;">Full Listing &rarr;</a>
                            <button type="button" data-ask-listing="1" style="background:#f4f7ec;color:#002A5C;border:1px solid #A4C214;border-radius:7px;padding:7px 8px;font-size:10px;font-weight:700;cursor:pointer;">Ask</button>
                        </div>
                    </div>
                `;
                card.querySelector('[data-ask-listing]')?.addEventListener('click', () => startQuickNoteFlow(`Question about ${m.address || 'this listing'} (MLS® #${m.id || ''})`));
                carousel.appendChild(card);
            });
            msgsEl.appendChild(carousel);
            scrollBottom();

            addChips([
                { label: 'Show 3+ bedrooms', onClick: () => { answers.minBeds = 3; addUserMsg('Show 3+ bedroom options'); showMatches(answers); } },
                { label: `All ${answers.area} Listings`, onClick: () => { window.location.href = `${ROOT_PREFIX}listings/?city=${encodeURIComponent(answers.area)}#mls-search`; } },
                { label: `Get ${answers.area} Alerts`, onClick: () => { window.location.href = `${ROOT_PREFIX}listings/?area=${encodeURIComponent(answers.area)}#buyer-alerts`; } },
                { label: 'Start over', onClick: () => { addUserMsg('Start over'); botReplyWithDots(() => { addBotMsg("Sure thing—what would you like to explore next?"); showHomeChips(); }, 420); } },
            ]);
        }, 620);
    }

    function openQuickLook(m) {
        const imgSrc = m.photo || `${ROOT_PREFIX}assets/images/shared/showcase-living-staged.jpg`;
        const fullUrl = `${ROOT_PREFIX}listings/?listing=${encodeURIComponent(m.id || m.key || '')}`;
        detailEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                <button type="button" id="km-cg-ql-back" style="background:none;border:none;color:#A4C214;font-size:12px;font-weight:700;cursor:pointer;">&larr; Back to Chat</button>
                <span style="font-size:10px;color:#94a3b8;">MLS&reg; #${esc(m.id || '')}</span>
            </div>
            <img src="${esc(imgSrc)}" alt="${esc(m.address || '')}" style="width:100%;height:175px;object-fit:cover;border-radius:12px;margin-bottom:12px;" />
            <div style="font-family:'Playfair Display',Georgia,serif;font-size:26px;color:#fff;">${esc(fmtPrice(m.price))}</div>
            <div style="font-size:14px;font-weight:600;color:#A4C214;margin-top:2px;">${esc(m.address || '')}</div>
            <div style="font-size:12px;color:#cbd5e1;margin-bottom:12px;">${esc([m.city, 'ON'].filter(Boolean).join(', '))}</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
                <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);padding:8px 10px;border-radius:9px;"><div style="font-size:9px;color:#94a3b8;text-transform:uppercase;">Bedrooms</div><div style="font-size:14px;font-weight:700;">${m.beds != null ? esc(m.beds) : '—'}</div></div>
                <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);padding:8px 10px;border-radius:9px;"><div style="font-size:9px;color:#94a3b8;text-transform:uppercase;">Bathrooms</div><div style="font-size:14px;font-weight:700;">${m.baths != null ? esc(m.baths) : '—'}</div></div>
                <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);padding:8px 10px;border-radius:9px;"><div style="font-size:9px;color:#94a3b8;text-transform:uppercase;">Type</div><div style="font-size:12px;font-weight:600;">${esc(displayListingType(m))}</div></div>
                <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);padding:8px 10px;border-radius:9px;"><div style="font-size:9px;color:#94a3b8;text-transform:uppercase;">Brokerage</div><div style="font-size:10px;font-weight:500;">${esc(m.office || 'MLS®')}</div></div>
            </div>
            <p style="font-size:12px;color:#cbd5e1;line-height:1.5;margin-bottom:14px;">${esc((m.remarks || '').slice(0, 220))}${m.remarks && m.remarks.length > 220 ? '…' : ''}</p>
            <a href="${esc(fullUrl)}" style="display:block;text-align:center;background:#A4C214;color:#002A5C;font-weight:700;text-transform:uppercase;letter-spacing:0.14em;font-size:11px;padding:11px;border-radius:9px;text-decoration:none;">View Full Listing &rarr;</a>
        `;
        detailEl.classList.add('open');
        detailEl.querySelector('#km-cg-ql-back').addEventListener('click', () => detailEl.classList.remove('open'));
    }

    // -------------------------------------------------------------------------
    // HOME EVALUATION IN-WIDGET FORM (Direct to sales@kenmorgan.ca)
    // -------------------------------------------------------------------------
    function startValuationFlow() {
        addUserMsg("What's my home worth?");
        botReplyWithDots(() => {
            addBotMsg("I'd be happy to prepare a <strong>confidential, data-driven home evaluation</strong>. Enter a few quick details below and it comes straight to my inbox.");
            const card = document.createElement('form');
            card.className = 'km-cg-card';
            card.style.cssText += 'display:flex;flex-direction:column;gap:8px;';
            card.innerHTML = `
                <input type="hidden" name="access_key" value="${WEB3FORMS_KEY}" />
                <input type="hidden" name="subject" value="Concierge Home Evaluation Request — KenMorgan.ca" />
                <input type="hidden" name="from_name" value="KenMorgan.ca Concierge" />
                <input type="text" name="property_address" required placeholder="Property address *" class="km-cg-input" />
                <input type="text" name="name" required placeholder="Your name *" class="km-cg-input" />
                <input type="email" name="email" required placeholder="Email address *" class="km-cg-input" />
                <input type="tel" name="phone" placeholder="Phone (optional)" class="km-cg-input" />
                <button type="submit" style="background:#A4C214;color:#002A5C;border:none;border-radius:9px;padding:10px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.14em;cursor:pointer;">Request Free Evaluation</button>
                <div style="font-size:10px;color:#94a3b8;text-align:center;">100% private &mdash; straight to Ken&rsquo;s inbox only.</div>
            `;
            card.addEventListener('submit', async (e) => {
                e.preventDefault();
                const btn = card.querySelector('button[type="submit"]');
                btn.disabled = true; btn.textContent = 'Sending...';
                try {
                    const r = await fetch('https://api.web3forms.com/submit', { method: 'POST', body: new FormData(card), headers: { Accept: 'application/json' } });
                    const d = await r.json();
                    card.remove();
                    if (r.ok && d.success) {
                        addBotMsg("Thank you! Your evaluation request went straight to my inbox and I'll follow up personally with a tailored market report.");
                    } else {
                        addBotMsg("Something went sideways — feel free to call or text me directly at <strong>905-630-1225</strong>.");
                    }
                } catch (_) {
                    addBotMsg("Connection issue — please call or text <strong>905-630-1225</strong>.");
                }
            });
            msgsEl.appendChild(card);
            scrollBottom();
        });
    }

    function startQuickNoteFlow(prefillText = '') {
        addUserMsg(prefillText || 'Send a quick note');
        botReplyWithDots(() => {
            addBotMsg("Send me a quick note below—it goes straight to my inbox at <strong>sales@kenmorgan.ca</strong> and I'll reply personally.");
            const card = document.createElement('form');
            card.className = 'km-cg-card';
            card.style.cssText += 'display:flex;flex-direction:column;gap:8px;';
            card.innerHTML = `
                <input type="hidden" name="access_key" value="${WEB3FORMS_KEY}" />
                <input type="hidden" name="subject" value="Concierge Quick Note — KenMorgan.ca" />
                <input type="hidden" name="from_name" value="KenMorgan.ca Concierge" />
                <input type="text" name="name" required placeholder="Your name *" class="km-cg-input" />
                <input type="email" name="email" required placeholder="Email address *" class="km-cg-input" />
                <textarea name="message" rows="3" required placeholder="How can I help? *" class="km-cg-input" style="resize:vertical;">${esc(prefillText)}</textarea>
                <button type="submit" style="background:#A4C214;color:#002A5C;border:none;border-radius:9px;padding:10px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.14em;cursor:pointer;">Send Straight to Ken</button>
                <div style="font-size:10px;color:#94a3b8;text-align:center;">100% private &mdash; straight to Ken&rsquo;s inbox only.</div>
            `;
            card.addEventListener('submit', async (e) => {
                e.preventDefault();
                const btn = card.querySelector('button[type="submit"]');
                btn.disabled = true; btn.textContent = 'Sending...';
                try {
                    const r = await fetch('https://api.web3forms.com/submit', { method: 'POST', body: new FormData(card), headers: { Accept: 'application/json' } });
                    const d = await r.json();
                    card.remove();
                    if (r.ok && d.success) {
                        addBotMsg("Got it! Your note went straight to my inbox and I'll follow up personally.");
                    } else {
                        addBotMsg("Something went sideways — please call or text me directly at <strong>905-630-1225</strong>.");
                    }
                } catch (_) {
                    addBotMsg("Connection issue — please call or text <strong>905-630-1225</strong>.");
                }
            });
            msgsEl.appendChild(card);
            scrollBottom();
        });
    }

    function startSellerFlow() {
        addUserMsg('I want to sell my home');
        botReplyWithDots(() => {
            addBotMsg("Every listing receives my <strong>5-5-5 pricing strategy</strong> (5 active, 5 pending &amp; 5 sold comparables), <strong>Dual-Board MLS&reg; reach</strong> (Cornerstone Hamilton-Burlington &amp; TRREB Toronto boards), twilight media, interactive virtual staging, and <strong>direct, personal availability&mdash;day or evening</strong>&mdash;whenever you need me.");
            addChips([
                { label: 'Free Home Evaluation', onClick: () => startValuationFlow() },
                { label: 'See Selling Blueprint', onClick: () => { window.location.href = `${ROOT_PREFIX}sellers/`; } },
                { label: 'Sold Showcase Example', onClick: () => { window.location.href = `${ROOT_PREFIX}past-sales/burlington-corner-townhome/`; } },
            ]);
        });
    }

    function startAreaInfo(area) {
        addUserMsg(`Tell me about ${area}`);
        botReplyWithDots(() => {
            addBotMsg(`<strong>${esc(area)}</strong> is one of my core markets—great neighbourhoods, parks, schools, and commuter access. Want to browse live listings or explore all 16 community profiles?`);
            addChips([
                { label: `Browse ${area} Listings`, onClick: () => { window.location.href = `${ROOT_PREFIX}listings/?city=${encodeURIComponent(area)}#mls-search`; } },
                { label: 'All 16 Communities', onClick: () => { window.location.href = `${ROOT_PREFIX}communities/`; } },
            ]);
        });
    }

    // -------------------------------------------------------------------------
    // Free-text Smart Router (With Transparent Honest Fallback — NEVER Stalls!)
    // -------------------------------------------------------------------------
    function parseBuyerIntent(text) {
        const low = text.toLowerCase();
        const localCities = ['Burlington', 'Oakville', 'Hamilton', 'Ancaster', 'Waterdown', 'Stoney Creek', 'Dundas', 'Grimsby', 'Flamborough', 'Carlisle', 'Milton'];
        const extendedCities = ['Mississauga', 'Toronto', 'Niagara-on-the-Lake', 'St. Catharines', 'Niagara Falls'];

        const matchedLocal = localCities.find((c) => low.includes(c.toLowerCase()));
        const matchedExt = !matchedLocal ? extendedCities.find((c) => low.includes(c.toLowerCase())) : null;

        let type = 'Any';
        if (/\b(townhouses?|townhomes?|town\s*homes?|town|row)\b/.test(low)) type = 'Town';
        else if (/\b(condos?|condominiums?|apartments?|lofts?)\b/.test(low)) type = 'Condo';
        else if (/\b(detached|single\s*family|bungalows?|houses?)\b/.test(low)) type = 'Single Family';

        let priceMin = 0;
        let priceMax = Infinity;
        let priceLabel = 'Any Price';
        const parseAmount = (numStr, unit) => {
            const clean = Number(String(numStr).replace(/,/g, ''));
            if (!Number.isFinite(clean)) return null;
            if (unit === 'm') return Math.round(clean * 1000000);
            if (unit === 'k') return Math.round(clean * 1000);
            return Math.round(clean);
        };
        const mRange = low.match(/\$?\s*(\d+(?:\.\d+)?)\s*(k|m|mil|million)?\s*(?:to|–|-)\s*\$?\s*(\d+(?:\.\d+)?)\s*(k|m|mil|million)\b/);
        const mMil = low.match(/(?:under|below|max|up to|<)?\s*\$?\s*(\d+(?:\.\d+)?)\s*(?:m|mil|million)\b/);
        const mK = low.match(/(?:under|below|max|up to|<)?\s*\$?\s*(\d{3,4})\s*k\b/);
        const mRaw = low.match(/(?:under|below|max|up to|<)?\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d{6,7})\b/);
        if (mRange) {
            const u2 = mRange[4].startsWith('m') ? 'm' : 'k';
            const u1 = mRange[2] ? (mRange[2].startsWith('m') ? 'm' : 'k') : u2;
            const lo = parseAmount(mRange[1], u1);
            const hi = parseAmount(mRange[3], u2);
            if (lo != null && hi != null && hi > lo) {
                priceMin = lo;
                priceMax = hi;
                priceLabel = `${fmtPrice(lo)} – ${fmtPrice(hi)}`;
            }
        } else if (mMil) {
            priceMax = Math.round(Number(mMil[1]) * 1000000);
            priceLabel = `Under $${mMil[1]}M`;
        } else if (mK) {
            priceMax = Math.round(Number(mK[1]) * 1000);
            priceLabel = `Under $${mK[1]}K`;
        } else if (mRaw) {
            priceMax = Number(mRaw[1].replace(/,/g, ''));
            priceLabel = `Under ${fmtPrice(priceMax)}`;
        }

        const mBed = low.match(/\b(\d)\s*\+?\s*(?:bed|beds|bedroom|bedrooms|br|bd)\b/);
        const minBeds = mBed ? Number(mBed[1]) : 0;

        return { area: matchedLocal || '', extendedArea: matchedExt || '', type, priceMin, priceMax, priceLabel, minBeds };
    }

    function handleFreeText(raw) {
        const q = raw.trim();
        if (!q) return;
        addUserMsg(q);
        const low = q.toLowerCase();

        // Check for rich natural-language listing queries FIRST (e.g., "townhouse under 750k in Waterdown")
        const parsed = parseBuyerIntent(q);
        if (parsed.extendedArea) {
            botReplyWithDots(() => {
                addBotMsg(`I can jump you straight to live <strong>${esc(parsed.extendedArea)}</strong> listings right now!`);
                addChips([
                    { label: `Browse ${parsed.extendedArea} Listings`, onClick: () => { window.location.href = `${ROOT_PREFIX}listings/?keyword=${encodeURIComponent(parsed.extendedArea)}#mls-search`; } },
                    { label: `Get ${parsed.extendedArea} Alerts`, onClick: () => { window.location.href = `${ROOT_PREFIX}listings/?area=${encodeURIComponent(parsed.extendedArea)}#buyer-alerts`; } },
                ]);
            }, 520);
            return;
        }
        if (parsed.area && (parsed.type !== 'Any' || parsed.priceMax < Infinity || parsed.minBeds > 0 || /\b(buy|looking|search|find|show|listing|mls|home|house)\b/.test(low))) {
            showMatches(parsed);
            return;
        }

        // Kick off site search lookup in parallel for non-listing queries
        loadSiteIndexOnce().then((siteEntries) => {
            botReplyWithDots(() => {
                const siteMatches = searchSiteEntries(siteEntries, q);
                if (/\b(worth|value|evaluation|evaluation|estimate|cma)\b/.test(low)) {
                    startValuationFlow();
                } else if (/\b(sell my|list my|listing plan|commission)\b/.test(low)) {
                    startSellerFlow();
                } else if (parsed.area) {
                    startAreaInfo(parsed.area);
                } else if (/\b(note|message|ask ken|talk|speak)\b/.test(low)) {
                    startQuickNoteFlow();
                } else if (/\b(phone|call|text|email|contact|number)\b/.test(low) && !siteMatches.length) {
                    addBotMsg("You can reach me directly anytime:<br><strong>Direct:</strong> <a href='tel:9056301225' style='color:#A4C214;'>905-630-1225</a><br><strong>Email:</strong> <a href='mailto:sales@kenmorgan.ca' style='color:#A4C214;'>sales@kenmorgan.ca</a>");
                } else if (siteMatches.length) {
                    renderSiteResultsCard(siteMatches, q);
                } else if (/\b(buy|buying|search|house|home|condo|townhouse|townhome|listing|mls)\b/.test(low)) {
                    addBotMsg("Let's narrow it down so I can pull live MLS&reg; listings for you right here! (You can also type something like <em>\"townhouse under 750k in Waterdown\"</em>.)");
                    showHomeChips();
                } else if (/\b(phone|call|text|email|contact|number|ken)\b/.test(low)) {
                    addBotMsg("You can reach me directly anytime:<br><strong>Direct:</strong> <a href='tel:9056301225' style='color:#A4C214;'>905-630-1225</a><br><strong>Email:</strong> <a href='mailto:sales@kenmorgan.ca' style='color:#A4C214;'>sales@kenmorgan.ca</a>");
                } else {
                    // Transparent, honest fallback (never stalls!)
                    addBotMsg("Just to be transparent—I'm a <strong>guided real estate concierge</strong> rather than an open-ended chatbot, so I stick to buying, selling, evaluations, site resources, and local listings. Try typing something like <em>\"paperwork involved in buying\"</em> or <em>\"townhouse under 750k in Waterdown\"</em>!");
                    showHomeChips();
                }
            }, 520);
        });
    }

    // -------------------------------------------------------------------------
    // History Drawer
    // -------------------------------------------------------------------------
    function openHistory() {
        histEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                <span style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.16em;color:#A4C214;">Past Conversations</span>
                <button type="button" id="km-cg-hist-close" style="background:none;border:none;color:#cbd5e1;font-size:18px;cursor:pointer;">&times;</button>
            </div>
            ${historyList.length ? historyList.map((c) => `
                <button type="button" data-hist-id="${esc(c.id)}" style="text-align:left;width:100%;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:10px 12px;margin-bottom:8px;cursor:pointer;color:#fff;">
                    <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.title)}</div>
                    <div style="font-size:10px;color:#94a3b8;margin-top:2px;">${esc(c.ts || '')}</div>
                </button>
            `).join('') : '<p style="font-size:12px;color:#94a3b8;">No saved conversations yet.</p>'}
        `;
        histEl.classList.add('open');
        histEl.querySelector('#km-cg-hist-close').addEventListener('click', () => histEl.classList.remove('open'));
        histEl.querySelectorAll('[data-hist-id]').forEach((b) => {
            b.addEventListener('click', () => {
                const found = historyList.find((c) => c.id === b.getAttribute('data-hist-id'));
                if (!found) return;
                currentConvo = found;
                msgsEl.innerHTML = '';
                found.log.forEach((entry) => {
                    if (entry.role === 'user') addUserMsg(entry.text, false);
                    else addBotMsg(entry.html, false);
                });
                histEl.classList.remove('open');
                showHomeChips();
            });
        });
    }

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------
    launcher.addEventListener('click', () => {
        panel.classList.add('open');
        launcher.style.display = 'none';
        if (!msgsEl.children.length) startWelcome();
        loadListingsOnce();
        loadSiteIndexOnce();
    });
    document.getElementById('km-cg-min-btn').addEventListener('click', () => {
        panel.classList.remove('open');
        launcher.style.display = 'inline-flex';
    });
    document.getElementById('km-cg-new-btn').addEventListener('click', () => {
        currentConvo = { id: String(Date.now()), title: 'New conversation', ts: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), log: [] };
        startWelcome();
    });
    document.getElementById('km-cg-hist-btn').addEventListener('click', openHistory);
    document.getElementById('km-cg-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const val = textInput.value;
        textInput.value = '';
        handleFreeText(val);
    });
})();
