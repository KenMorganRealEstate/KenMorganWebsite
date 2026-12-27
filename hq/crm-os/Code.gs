/**
 * ============================================================================
 * Ken Morgan CRM OS — Elastic Pipeline & Auto-Draft Engine (v6)
 * Runs 100% inside kenmorgan3001@gmail.com ($0/month, PIPEDA/RECO private!)
 * ============================================================================
 * Required files:
 *   1. Code.gs        (this file)
 *   2. Dashboard.html (HTML file named "Dashboard")
 */

const CRM_SPREADSHEET_ID = '1LuICfTqu-RvRiUEAIYX1ysG-i7T6unxlBBPQTDSu7vo';
const CRM_SHEET_NAME = 'Leads';
const ACTIVE_DEALS_SHEET = 'Active Deals';
const PAST_CLIENTS_SHEET = 'Past Clients';
const PROCESSED_LABEL = 'KM-Logged';
const DRIVE_ROOT_NAME = 'KM Real Estate Clients';

const SEARCH_QUERY =
  'label:"01. KenMorgan.ca Mail" newer_than:7d -label:' + PROCESSED_LABEL +
  ' -subject:"New Draft Ready:" (from:web3forms.com OR subject:"[Open House Sign-In]" OR subject:"[Door Knock / Flyer]" OR subject:"KenMorgan.ca")';

// Strict values matching your Leads!G dropdown validation
const ALLOWED_STATUSES = [
  'New',
  'Contacted',
  'Met / Showing',
  'Active Client',
  'Nurture',
  'Cold',
  'Closed',
];

// ── 1. WEB APP ENTRY POINT ──────────────────────────────────────────────────
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Dashboard')
    .setTitle('Ken Morgan CRM OS')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// ── 2. ELASTIC NORMALIZERS (Natural Language -> Clean CRM Schema) ───────────
function normalizeStatus_(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'New';
  const exact = ALLOWED_STATUSES.find((a) => a.toLowerCase() === s);
  if (exact) return exact;

  if (/hot|active|ready|pre-approved|signed|listing soon|buying soon/.test(s)) return 'Active Client';
  if (/met|showing|open house|coffee|tour|walkthrough|presentation/.test(s)) return 'Met / Showing';
  if (/contacted|called|texted|emailed|spoke|replied/.test(s)) return 'Contacted';
  if (/nurture|warm|future|later|next year|2027|2028|downsiz|thinking/.test(s)) return 'Nurture';
  if (/cold|dead|not interested|wrong number|unsub|dnd/.test(s)) return 'Cold';
  if (/closed|sold|firm|completed/.test(s)) return 'Closed';
  return 'New';
}

function detectSource_(rawSource, textBlob) {
  const combined = (String(rawSource || '') + ' ' + String(textBlob || '')).toLowerCase();
  if (/open house/.test(combined)) return 'Open House';
  if (/door knock|flyer|canvass|postcard|door hanger/.test(combined)) return 'Door Knock / Flyer';
  if (/cold call|prospecting call|circle prospect|expired|fsbo/.test(combined)) return 'Cold Call';
  if (/referral|referred by|friend of|brother|sister|neighbour|neighbor|past client/.test(combined)) return 'Phone / Referral';
  if (/parking lot|grocery|store|costco|tim horton|coffee|gym|golf|dog park|school|hockey|soccer|event|party|bar|pub|karaoke|church|community|met someone|ran into/.test(combined)) {
    return 'Community / Encounter';
  }
  if (/evaluation|valuation|cma|what is my home worth/.test(combined)) return 'Home Evaluation';
  if (/alert|onehome/.test(combined)) return 'Market Alert';
  if (/showing|property inquiry|listing inquiry|mls[#®:\s]*[a-z0-9]{5,}/i.test(combined)) return 'Property Inquiry';
  if (/testimonial|review/.test(combined)) return 'Testimonial';
  if (/concierge/.test(combined)) return 'Concierge';
  return rawSource ? String(rawSource).trim() : 'Website';
}

function defaultActionPlan_(source, status) {
  if (source === 'Open House') return status === 'Active Client' ? 'Open House (High Intent)' : 'Open House Follow-Up';
  if (source === 'Community / Encounter') return 'Casual Encounter (Warm Touch)';
  if (source === 'Cold Call') return 'Cold Call Follow-Up';
  if (source === 'Door Knock / Flyer') return 'Door Knock Follow-Up';
  if (source === 'Phone / Referral') return 'Referral / Direct Outreach';
  if (source === 'Home Evaluation') return 'CMA / Evaluation Follow-Up';
  return '';
}

function normalizeFollowUp_(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'Day 1';
  if (/^day\s+\d+$/i.test(s)) return s.replace(/\s+/g, ' ').replace(/^day/i, 'Day');
  return s;
}

// ── 3. SPREADSHEET HELPERS ──────────────────────────────────────────────────
function getSpreadsheet_() {
  return SpreadsheetApp.openById(CRM_SPREADSHEET_ID);
}

function getTz_(ss) {
  return ss.getSpreadsheetTimeZone() || 'America/Toronto';
}

function ensureLeadHeaders_(sheet) {
  const expected = [
    'Date', 'Source', 'Name', 'Email', 'Phone',
    'Property / Area', 'Status', 'Subject', 'Next Follow-Up',
    'Notes', 'Drive Folder', 'Action Plan',
  ];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(expected);
  } else {
    for (let i = 0; i < expected.length; i++) {
      if (sheet.getLastColumn() < i + 1) {
        sheet.getRange(1, i + 1).setValue(expected[i]);
      }
    }
  }
}

function prependLeadRow_(sheet, values) {
  if (sheet.getLastRow() < 2) {
    sheet.getRange(2, 1, 1, values.length).setValues([values]);
  } else {
    sheet.insertRowBefore(2);
    const cols = Math.max(sheet.getLastColumn(), values.length);
    const src = sheet.getRange(3, 1, 1, cols);
    const dst = sheet.getRange(2, 1, 1, cols);
    src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    sheet.getRange(2, 1, 1, values.length).setValues([values]);
  }
}

// ── 4. CRM DATA API ─────────────────────────────────────────────────────────
function getCrmData() {
  const ss = getSpreadsheet_();
  const tz = getTz_(ss);
  const fmtVal = (v) => {
    if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
    return v === null || v === undefined ? '' : String(v);
  };

  let leadsSheet = ss.getSheetByName(CRM_SHEET_NAME);
  if (!leadsSheet) leadsSheet = ss.insertSheet(CRM_SHEET_NAME);
  ensureLeadHeaders_(leadsSheet);

  const leadsValues = leadsSheet.getDataRange().getValues();
  const leads = [];
  for (let r = 1; r < leadsValues.length; r++) {
    const row = leadsValues[r];
    if (!row.join('').trim()) continue;
    leads.push({
      rowIndex: r + 1,
      date: fmtVal(row[0]),
      source: fmtVal(row[1]) || 'Website',
      name: fmtVal(row[2]) || 'Unnamed Lead',
      email: fmtVal(row[3]),
      phone: fmtVal(row[4]),
      property: fmtVal(row[5]),
      status: normalizeStatus_(fmtVal(row[6])),
      subject: fmtVal(row[7]),
      followUp: normalizeFollowUp_(fmtVal(row[8])),
      notes: fmtVal(row[9]),
      driveUrl: fmtVal(row[10]),
      actionPlan: fmtVal(row[11]),
    });
  }

  // Active Deals
  const dealsSheet = ss.getSheetByName(ACTIVE_DEALS_SHEET);
  const deals = [];
  if (dealsSheet && dealsSheet.getLastRow() > 1) {
    const dv = dealsSheet.getDataRange().getValues();
    for (let r = 1; r < dv.length; r++) {
      const row = dv[r];
      if (!row.join('').trim()) continue;
      deals.push({
        rowIndex: r + 1,
        address: fmtVal(row[0]),
        client: fmtVal(row[1]),
        side: fmtVal(row[2]),
        status: fmtVal(row[3]),
        price: fmtVal(row[4]),
        condDate: fmtVal(row[5]),
        closeDate: fmtVal(row[6]),
        lawyer: fmtVal(row[7]),
        nextStep: fmtVal(row[8]),
        notes: fmtVal(row[9]),
      });
    }
  }

  // Past Clients
  const pastSheet = ss.getSheetByName(PAST_CLIENTS_SHEET);
  const pastClients = [];
  if (pastSheet && pastSheet.getLastRow() > 1) {
    const pv = pastSheet.getDataRange().getValues();
    for (let r = 1; r < pv.length; r++) {
      const row = pv[r];
      if (!row.join('').trim()) continue;
      pastClients.push({
        rowIndex: r + 1,
        closedDate: fmtVal(row[0]),
        name: fmtVal(row[1]),
        address: fmtVal(row[2]),
        side: fmtVal(row[3]),
        email: fmtVal(row[4]),
        phone: fmtVal(row[5]),
        reviewRequested: fmtVal(row[6]),
        annualCheckIn: fmtVal(row[7]),
        notes: fmtVal(row[8]),
      });
    }
  }

  const statusCount = (s) => leads.filter((l) => l.status === s).length;
  return {
    ok: true,
    updatedAt: Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a'),
    allowedStatuses: ALLOWED_STATUSES,
    kpis: {
      totalLeads: leads.length,
      newLeads: statusCount('New'),
      contacted: statusCount('Contacted'),
      activeClients: statusCount('Active Client') + statusCount('Met / Showing'),
      nurture: statusCount('Nurture'),
      activeDeals: deals.length,
      closed: statusCount('Closed') + pastClients.length,
    },
    leads: leads.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    deals: deals,
    pastClients: pastClients,
  };
}

function updateLead(payload) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CRM_SHEET_NAME);
  const r = Number(payload.rowIndex);
  if (!sheet || r < 2) throw new Error('Invalid row index.');
  if (payload.property !== undefined) sheet.getRange(r, 6).setValue(payload.property);
  if (payload.status !== undefined) sheet.getRange(r, 7).setValue(normalizeStatus_(payload.status));
  if (payload.followUp !== undefined) sheet.getRange(r, 9).setValue(normalizeFollowUp_(payload.followUp));
  if (payload.notes !== undefined) sheet.getRange(r, 10).setValue(payload.notes);
  if (payload.actionPlan !== undefined) sheet.getRange(r, 12).setValue(payload.actionPlan);
  return { ok: true };
}

function deleteLead(rowIndex) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CRM_SHEET_NAME);
  const r = Number(rowIndex);
  if (!sheet || r < 2 || r > sheet.getLastRow()) throw new Error('Invalid row index.');
  sheet.deleteRow(r);
  return { ok: true };
}

function addManualLead(payload) {
  return addBrainDumpLead(payload);
}

// Unified entry point for manual adds & natural-language brain dumps
function addBrainDumpLead(payload) {
  const ss = getSpreadsheet_();
  const tz = getTz_(ss);
  let sheet = ss.getSheetByName(CRM_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(CRM_SHEET_NAME);
  ensureLeadHeaders_(sheet);

  const nowStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
  const name = (payload.name || '').trim();
  if (!name) throw new Error('Lead name is required.');

  const notes = (payload.notes || '').trim();
  const subject = (payload.subject || ('Field Lead — ' + name)).trim();
  const source = detectSource_(payload.source, subject + ' ' + notes);
  const status = normalizeStatus_(payload.status || (source === 'Open House' ? 'Met / Showing' : 'New'));
  const followUp = normalizeFollowUp_(payload.followUp || 'Day 1');
  const actionPlan = (payload.actionPlan || defaultActionPlan_(source, status)).trim();

  prependLeadRow_(sheet, [
    nowStr,
    source,
    name,
    (payload.email || '').trim(),
    (payload.phone || '').trim(),
    (payload.property || '').trim(),
    status,
    subject,
    followUp,
    notes,
    (payload.driveUrl || '').trim(),
    actionPlan,
  ]);
  return { ok: true, source: source, status: status, actionPlan: actionPlan };
}

// ── 5. GOOGLE DRIVE DEAL ROOM ───────────────────────────────────────────────
function createDealFolder(rowIndex) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CRM_SHEET_NAME);
  ensureLeadHeaders_(sheet);
  const r = Number(rowIndex);
  const row = sheet.getRange(r, 1, 1, 11).getValues()[0];
  const existingUrl = String(row[10] || '').trim();
  if (existingUrl) return { ok: true, url: existingUrl, existed: true };

  const name = String(row[2] || 'Client').trim();
  const prop = String(row[5] || '').trim();
  const year = String(new Date().getFullYear());
  const folderName = prop ? `${name} — ${prop}` : name;

  const getOrCreate = (parent, title) => {
    const it = parent ? parent.getFoldersByName(title) : DriveApp.getFoldersByName(title);
    if (it.hasNext()) return it.next();
    return parent ? parent.createFolder(title) : DriveApp.createFolder(title);
  };

  const root = getOrCreate(null, DRIVE_ROOT_NAME);
  const yearDir = getOrCreate(root, year);
  const dealDir = getOrCreate(yearDir, folderName);

  [
    '01. RECO Guide & FINTRAC',
    '02. Offers & Agreements',
    '03. Inspections & Status Cert',
    '04. Marketing, Photos & Video',
    '05. Lawyer & Closing Docs',
  ].forEach((sf) => getOrCreate(dealDir, sf));

  const url = dealDir.getUrl();
  sheet.getRange(r, 11).setValue(url);
  return { ok: true, url: url, existed: false };
}

// ── 6. EMAIL TEMPLATES & DRAFT ENGINE ───────────────────────────────────────
function getTemplateCatalog() {
  return [
    { group: 'Auto (By Lead Source)', id: 'auto', label: 'Auto-Match From Lead Source' },
    { group: 'Action Plan Follow-Ups', id: 'ap-day3', label: 'Day 3 — Similar Homes Check-In' },
    { group: 'Action Plan Follow-Ups', id: 'ap-day7', label: 'Day 7 — Local Market Snapshot' },
    { group: 'Action Plan Follow-Ups', id: 'ap-day14', label: 'Day 14 — Winning Offer Strategy' },
    { group: 'Action Plan Follow-Ups', id: 'ap-day30', label: 'Day 30 — Still Keeping an Eye Out?' },
    { group: 'Action Plan Follow-Ups', id: 'ap-sphere', label: 'Sphere / Friend-of-a-Friend Intro' },
    { group: 'Action Plan Follow-Ups', id: 'ap-event', label: 'Community Encounter Follow-Up' },
    { group: 'Monthly Gentle Presence', id: 'mo-area', label: 'Monthly — Local Sales Worth Noting' },
    { group: 'Monthly Gentle Presence', id: 'mo-diy', label: 'Monthly — High-ROI Prep vs. Skip' },
    { group: 'Monthly Gentle Presence', id: 'mo-proof', label: 'Monthly — What Clients Are Saying' },
    { group: 'Monthly Gentle Presence', id: 'mo-process', label: 'Monthly — How My Approach Works' },
    { group: 'Monthly Gentle Presence', id: 'mo-street', label: 'Monthly — In Your Neighbourhood Soon' },
    { group: 'Monthly Gentle Presence', id: 'mo-quiet', label: 'Monthly — Any Quiet Questions?' },
    { group: 'Client & Deal Templates', id: 'm-reco', label: '1. RECO Info Guide (Mandatory First Step)' },
    { group: 'Client & Deal Templates', id: 'm-buyer', label: '2. Buyer Welcome & Strategy' },
    { group: 'Client & Deal Templates', id: 'm-tour', label: '3. Showing Tour Confirmation' },
    { group: 'Client & Deal Templates', id: 'm-cond', label: '4. Conditional Property Update' },
    { group: 'Client & Deal Templates', id: 'm-accepted', label: '5. Offer Accepted — Next Steps' },
    { group: 'Client & Deal Templates', id: 'm-firm', label: '6. Sold / Firm Congratulations' },
    { group: 'Client & Deal Templates', id: 'm-postlist', label: '7. After Listing Presentation' },
    { group: 'Client & Deal Templates', id: 'm-cma', label: '8. Valuation Follow-Up' },
    { group: 'Client & Deal Templates', id: 'm-prep', label: '9. Seller Prep Checklist' },
    { group: 'Client & Deal Templates', id: 'm-photo', label: '10. Photo & Video Shoot Confirm' },
    { group: 'Client & Deal Templates', id: 'm-expired', label: '11. Expired / Re-List Check-In' },
    { group: 'Client & Deal Templates', id: 'm-anniv', label: '12. 1-Year Home Anniversary' },
  ];
}

const KNOWN_CITIES = [
  'Niagara-on-the-Lake', 'St. Catharines', 'Niagara Falls', 'Stoney Creek',
  'Burlington', 'Oakville', 'Waterdown', 'Hamilton', 'Ancaster',
  'Dundas', 'Grimsby', 'Flamborough', 'Carlisle', 'Milton',
  'Mississauga', 'Toronto',
];

function extractCities_(raw) {
  const text = String(raw || '');
  if (!text) return [];
  const lower = text.toLowerCase();
  const found = [];
  KNOWN_CITIES.forEach((city) => {
    const idx = lower.indexOf(city.toLowerCase());
    if (idx !== -1) found.push({ city: city, idx: idx });
  });
  found.sort((a, b) => a.idx - b.idx);
  return found.map((x) => x.city);
}

function extractPrimaryCity_(prop, subject) {
  const fromProp = extractCities_(prop);
  if (fromProp.length) return fromProp[0];
  const fromSubj = extractCities_(subject);
  if (fromSubj.length) return fromSubj[0];
  return '';
}

function buildNamedTemplate_(templateId, firstName, prop, city) {
  const safeAddr = prop || '[Property Address]';
  const cleanCity = extractPrimaryCity_(city, prop) || '';
  const safeCity = cleanCity || 'Burlington';
  const cityUrl = cleanCity ? `https://kenmorgan.ca/listings/?city=${encodeURIComponent(cleanCity)}#mls-search` : 'https://kenmorgan.ca/listings/#mls-search';
  const T = {
    'ap-day3': {
      subj: `A few similar options near ${safeCity}`,
      paras: [`Hi ${firstName},`, `Just circling back quickly after we connected! I pulled together active homes in ${safeCity} that match the style and areas buyers have been asking about most this week.`, `[[LINK_BTN]]${cityUrl}|Browse Live ${safeCity} Listings &rarr;`, `Let me know if any catch your eye—or tell me one must-have feature and I&rsquo;ll narrow it right down.`],
    },
    'ap-day7': {
      subj: `Quick ${safeCity} market snapshot`,
      paras: [`Hi ${firstName},`, `One week in—I wanted to send over two zero-fluff tools so you can track pricing and monthly numbers on your own schedule without getting spammed by third-party portals.`, `[[LINK_BTN]]https://kenmorgan.ca/tools/home-financing-toolkit/|Open Home Financing Toolkit &rarr;`, `[[SUB_LINKS]]Live homes: <a href="${cityUrl}" style="color:#002A5C;text-decoration:none;">${safeCity} Listings</a> &middot; <a href="https://kenmorgan.ca/communities/" style="color:#002A5C;text-decoration:none;">Community Guides</a>`, `Always happy to pull real comparable sales whenever you&rsquo;re curious.`],
    },
    'ap-day14': {
      subj: `A quick edge when you find the right home`,
      paras: [`Hi ${firstName},`, `When the right home shows up, preparation beats speed. Here&rsquo;s my concise overview of how we protect your budget, spot negotiation leverage (including days on market), and move cleanly.`, `[[LINK_BTN]]https://kenmorgan.ca/buyers/|Read My Buyer&rsquo;s Strategy &rarr;`, `[[SUB_LINKS]]More reading: <a href="https://kenmorgan.ca/guides/" style="color:#002A5C;text-decoration:none;">Ontario Buyer Guides</a>`, `Reply anytime if you&rsquo;d like to run through a specific street or neighbourhood.`],
    },
    'ap-day30': {
      subj: `Still keeping an eye on ${safeCity}?`,
      paras: [`Hi ${firstName},`, `Just checking in—no rush, no sales pitch. Real estate timing is personal, and plans shift.`, `[[LINK_BTN]]${cityUrl}|Check What&rsquo;s New in ${safeCity} &rarr;`, `Whenever you want to adjust your search criteria or take a quiet look at a home, just hit reply.`],
    },
    'ap-sphere': {
      subj: `Great connecting — Ken Morgan`,
      paras: [`Hi ${firstName},`, `It was great hearing about your plans! No pressure at all—I&rsquo;d be glad to grab a quick coffee or hop on a 10-minute call whenever it fits your week.`, `[[LINK_BTN]]https://kenmorgan.ca/|Explore kenmorgan.ca &rarr;`, `In the meantime, feel free to browse live MLS&reg; listings or text me anytime at 905-630-1225.`],
    },
    'ap-event': {
      subj: `Great meeting you!`,
      paras: [`Hi ${firstName},`, `It was a genuine pleasure meeting you recently! Here&rsquo;s my direct contact info and website in case real estate ever comes up—whether for you or someone you care about.`, `[[LINK_BTN]]https://kenmorgan.ca/communities/|Explore Local Communities &rarr;`, `Always happy to be a calm, honest local resource whenever you need one.`],
    },
    'mo-area': {
      subj: `Recent sales activity in ${safeCity}`,
      paras: [`Hi ${firstName},`, `A few homes have quietly changed hands in and around ${safeCity} recently—the kind of street-level shifts that don&rsquo;t show up accurately in online estimates.`, `[[LINK_BTN]]${cityUrl}|See Active Competition in ${safeCity} &rarr;`, `If you&rsquo;d ever like a concise, private breakdown of what comparable homes actually sold for near you, just reply with your street name.`],
    },
    'mo-diy': {
      subj: `Before you renovate: what actually pays back`,
      paras: [`Hi ${firstName},`, `One of the most common questions I hear from homeowners is which pre-sale fixes are genuinely worth the time and money—and which ones you should skip entirely.`, `[[LINK_BTN]]https://kenmorgan.ca/guides/|Open My Prep &amp; ROI Guides &rarr;`, `Text me a quick photo if you&rsquo;re ever debating a project—I&rsquo;ll give you an honest, local straight answer.`],
    },
    'mo-proof': {
      subj: `What recent Halton & Hamilton clients are saying`,
      paras: [`Hi ${firstName},`, `If you&rsquo;re ever wondering what it&rsquo;s actually like to work together—calm guidance, honest pricing, and zero pressure—I let my past clients speak for me.`, `[[LINK_BTN]]https://kenmorgan.ca/testimonials/|Read Client Stories &rarr;`, `Always here whenever the timing feels right on your end.`],
    },
    'mo-process': {
      subj: `How I keep moves calm & predictable`,
      paras: [`Hi ${firstName},`, `Your time is valuable, so I&rsquo;ll keep this short: I built my entire process around clarity—real data, elevated presentation, and direct personal communication with zero hand-offs.`, `[[LINK_BTN]]https://kenmorgan.ca/sellers/|Preview My 4-Stage Process &rarr;`, `Take a peek whenever you have two minutes—no obligation, ever.`],
    },
    'mo-street': {
      subj: `I’ll be in ${safeCity} next week`,
      paras: [`Hi ${firstName},`, `I&rsquo;ll be in ${safeCity} next week reviewing recent sales and active inventory for a couple of local homeowners. If you&rsquo;d ever like a quiet 10-minute check-in on where your home sits in today&rsquo;s market, just let me know.`, `[[LINK_BTN]]https://kenmorgan.ca/sellers/#valuation-form|Request a Private Snapshot &rarr;`, `No pressure at all—I&rsquo;m always glad to stay a useful local resource.`],
    },
    'mo-quiet': {
      subj: `Any quiet real estate questions?`,
      paras: [`Hi ${firstName},`, `Even if you have zero plans to move anytime soon, I&rsquo;m always happy to answer a quick question about neighbourhood values, interest rates, renovations, or trusted local trades.`, `[[LINK_BTN]]https://kenmorgan.ca/|Visit kenmorgan.ca &rarr;`, `Just hit reply anytime—it comes straight to me.`],
    },
    'm-reco': {
      subj: 'Required First Step: RECO Information Guide',
      paras: [`Hi ${firstName},`, `Before we dive into showings, pricing, or offers, Ontario requires every real estate professional to share the official <strong>RECO Information Guide</strong>. It&rsquo;s a quick, plain-English overview of how representation works and how your interests are protected.`, `[[LINK_BTN]]https://www.reco.on.ca/consumers/things-you-need-to-know/reco-information-guide/|Read RECO Information Guide &rarr;`, `[[SUB_LINKS]]Quick ID verification (FINTRAC) is handled securely through our brokerage app when we move forward.`],
    },
    'm-buyer': {
      subj: 'Welcome — Your Home Search Strategy',
      paras: [`Hi ${firstName},`, `I&rsquo;m looking forward to helping you find the right home—and protecting your interests, timing, and budget at every step with zero pressure.`, `[[LINK_BTN]]https://kenmorgan.ca/buyers/|Explore My Buyer&rsquo;s Strategy &rarr;`, `[[SUB_LINKS]]<a href="https://kenmorgan.ca/listings/" style="color:#002A5C;text-decoration:none;">Live Listings</a> &middot; <a href="https://kenmorgan.ca/tools/home-financing-toolkit/" style="color:#002A5C;text-decoration:none;">Financing Toolkit</a>`],
    },
    'm-tour': {
      subj: 'Confirmed: Your Private Showing Tour',
      paras: [`Hi ${firstName},`, `We&rsquo;re all set for our showing tour! I&rsquo;ve lined up our appointments so we can move comfortably without feeling rushed.`, `[[LINK_BTN]]https://kenmorgan.ca/listings/|Browse Live Listings &amp; Notes &rarr;`, `Text or call me at 905-630-1225 if your timing shifts at all.`],
    },
    'm-cond': {
      subj: `Update on ${safeAddr} — Currently Conditional`,
      paras: [`Hi ${firstName},`, `Quick update on <strong>${safeAddr}</strong>—the sellers have accepted a conditional offer. I&rsquo;m keeping a close eye on it and will let you know immediately if it comes back up.`, `[[LINK_BTN]]${cityUrl}|See Similar Active Homes &rarr;`, `[[SUB_LINKS]]<a href="https://kenmorgan.ca/listings/#buyer-alerts" style="color:#002A5C;text-decoration:none;">Set Up Custom Alerts</a>`],
    },
    'm-accepted': {
      subj: `Congratulations! Offer Accepted on ${safeAddr}`,
      paras: [`Hi ${firstName},`, `Congratulations—your offer on <strong>${safeAddr}</strong> has been officially accepted! I&rsquo;m coordinating next steps with your lender and lawyer so everything stays smooth from deposit through closing day.`, `[[LINK_BTN]]https://kenmorgan.ca/tools/home-financing-toolkit/|Closing Costs &amp; Mortgage Toolkit &rarr;`, `Reach out anytime if a question pops up along the way.`],
    },
    'm-firm': {
      subj: `It’s Official — ${safeAddr} Is Firm!`,
      paras: [`Hi ${firstName},`, `All conditions have been fulfilled and <strong>${safeAddr}</strong> is officially <strong>firm</strong>! Final paperwork is on its way for your records. Thank you for placing your trust in me—congratulations!`, `[[LINK_BTN]]https://kenmorgan.ca/testimonials/|Share a Quick Review (Optional) &rarr;`],
    },
    'm-postlist': {
      subj: `Thank You for Having Me Over — ${safeAddr}`,
      paras: [`Hi ${firstName},`, `Thank you again for inviting me into your home and walking me through <strong>${safeAddr}</strong>. I genuinely appreciate the conversation and the chance to share how I would position your property.`, `[[LINK_BTN]]https://kenmorgan.ca/sellers/|Review My 4-Stage Seller Strategy &rarr;`, `Take your time reviewing everything—call or text me anytime with questions.`],
    },
    'm-cma': {
      subj: `Your Market Snapshot — ${safeAddr}`,
      paras: [`Hi ${firstName},`, `After reviewing recent comparable sales and active competition around <strong>${safeAddr}</strong>, I&rsquo;m ready to walk through a realistic pricing range and net proceeds breakdown whenever you&rsquo;re ready—zero pressure.`, `[[LINK_BTN]]${cityUrl}|View Active Competition in ${safeCity} &rarr;`, `[[SUB_LINKS]]<a href="https://kenmorgan.ca/sellers/" style="color:#002A5C;text-decoration:none;">My Seller Strategy</a>`],
    },
    'm-prep': {
      subj: `Quick Prep Checklist for ${safeAddr}`,
      paras: [`Hi ${firstName},`, `To get <strong>${safeAddr}</strong> looking its absolute best for photography and showings, focus on the high-ROI basics: declutter counters, brighten lighting, deep clean, and boost curb appeal.`, `[[LINK_BTN]]https://kenmorgan.ca/guides/|Open Full Seller Prep Guides &rarr;`, `Text me a quick photo anytime if you&rsquo;re unsure whether a fix is worth tackling!`],
    },
    'm-photo': {
      subj: `Photo & Media Shoot Confirmation — ${safeAddr}`,
      paras: [`Hi ${firstName},`, `I&rsquo;ve tentatively booked our photographer/videographer for <strong>${safeAddr}</strong>. Please plan for about 2 hours—tuck cars out of the driveway, turn all lights on, and hide bins/pet bowls. I&rsquo;ll be on-site the entire shoot.`, `[[LINK_BTN]]https://kenmorgan.ca/sellers/|Preview How Your Home Will Shine &rarr;`],
    },
    'm-expired': {
      subj: `A Fresh Approach for ${safeAddr}`,
      paras: [`Hi ${firstName},`, `I noticed your home is no longer actively listed. <em>(If you&rsquo;re currently working with another brokerage, please disregard this note.)</em> When a listing pauses, it usually comes down to positioning, presentation, or timing. I&rsquo;d be glad to share a calm, honest second opinion whenever you&rsquo;re ready.`, `[[LINK_BTN]]https://kenmorgan.ca/sellers/|See My Modern Marketing Strategy &rarr;`],
    },
    'm-anniv': {
      subj: `Happy Home Anniversary! — ${safeAddr}`,
      paras: [`Hi ${firstName},`, `Hard to believe it&rsquo;s been another year in <strong>${safeAddr}</strong>! I hope you&rsquo;ve been enjoying the home and the neighbourhood. Reply anytime if you&rsquo;re curious what homes nearby are selling for or need a local trade recommendation.`, `[[LINK_BTN]]${cityUrl}|Check What&rsquo;s Listed Nearby &rarr;`, `[[SUB_LINKS]]If I ever earned it, I&rsquo;d be grateful for a quick note on <a href="https://kenmorgan.ca/testimonials/" style="color:#002A5C;font-weight:600;text-decoration:none;">my Testimonials page</a>.`],
    },
  };
  return T[templateId] || null;
}

function createDraftForLead(rowIndex, templateId) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CRM_SHEET_NAME);
  const r = Number(rowIndex);
  const row = sheet.getRange(r, 1, 1, 10).getValues()[0];
  const source = String(row[1] || 'Website');
  const name = String(row[2] || 'There');
  const email = String(row[3] || '').trim();
  const prop = String(row[5] || '').trim();
  const subject = String(row[7] || 'Following Up — KenMorgan.ca');

  if (!email) throw new Error('This lead does not have an email address.');
  const firstName = name.split(' ')[0];
  const mlsMatch = (subject + ' ' + prop).match(/MLS[#®:\s]*([A-Z0-9]{5,12})/i);
  const cityGuess = extractPrimaryCity_(prop, subject);

  let plainBody = '';
  let htmlBody = '';
  let draftSubject = /^Re:/i.test(subject) ? subject : 'Re: ' + subject;

  const named = templateId && templateId !== 'auto' ? buildNamedTemplate_(templateId, firstName, prop, cityGuess) : null;
  if (named) {
    draftSubject = named.subj;
    plainBody = named.paras.map((p) => p.replace(/\[\[LINK_BTN\]\]([^|]+)\|([^\n]+)/g, '$2: $1').replace(/\[\[SUB_LINKS\]\]/g, '').replace(/<[^>]+>/g, '').replace(/&rsquo;/g, "'").replace(/&rarr;/g, '->').replace(/&reg;/g, '®').replace(/&middot;/g, '·').replace(/&amp;/g, '&')).join('\n\n')
      + `\n\nBest regards,\nKen Morgan, REALTOR®\nSales Representative | Casora Realty Inc., Brokerage\nDirect: 905-630-1225 | Office: 905-332-4111\nsales@kenmorgan.ca | https://kenmorgan.ca`;
    htmlBody = renderHtmlShell_(named.paras);
  } else {
    const meta = {
      prop: prop,
      market: '',
      markets: source === 'Market Alert' ? prop : '',
      mlsNumber: mlsMatch ? mlsMatch[1] : '',
      subjectAddr: prop,
    };
    plainBody = buildDraftReply(source, firstName, meta);
    htmlBody = buildHtmlDraftReply(source, firstName, meta);
  }

  try {
    GmailApp.createDraft(email, draftSubject, plainBody, {
      htmlBody: htmlBody,
      from: 'sales@kenmorgan.ca',
      name: 'Ken Morgan, REALTOR®',
    });
  } catch (e) {
    GmailApp.createDraft(email, draftSubject, plainBody, {
      htmlBody: htmlBody,
      name: 'Ken Morgan, REALTOR®',
    });
  }
  return { ok: true, email: email, subject: draftSubject };
}

function renderHtmlShell_(paras) {
  const bodyHtml = paras.map((p) => {
    if (p.indexOf('[[LINK_BTN]]') === 0) {
      const parts = p.replace('[[LINK_BTN]]', '').split('|');
      return `<p style="margin:4px 0 14px;"><a href="${parts[0]}" style="display:inline-block;background:#002A5C;color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;padding:11px 20px;border-bottom:3px solid #A4C214;">${parts[1]}</a></p>`;
    }
    if (p.indexOf('[[SUB_LINKS]]') === 0) {
      return `<p style="margin:0 0 16px;font-size:12px;color:#64748b;">${p.replace('[[SUB_LINKS]]', '')}</p>`;
    }
    if (p.indexOf('\n&bull;') !== -1) {
      const lines = p.split('\n');
      const heading = lines[0];
      const items = lines.slice(1).map((li) => `<div style="margin:2px 0;">${li}</div>`).join('');
      return `<div style="background:#f8fafc;border-left:3px solid #A4C214;padding:10px 14px;margin:0 0 16px;font-size:13px;color:#0f172a;"><div style="font-weight:600;color:#002A5C;margin-bottom:4px;">${heading}</div>${items}</div>`;
    }
    return `<p style="margin:0 0 14px;">${p}</p>`;
  }).join('\n  ');
  return `<div style="font-family:Inter,Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#1e293b;max-width:600px;">
  ${bodyHtml}
  <p style="margin:0 0 8px;">Best regards,</p>
  <img src="https://kenmorgan.ca/assets/images/logos/ken-signature.png" alt="Ken Morgan Signature" width="120" style="display:block;border:0;height:auto;margin:0 0 12px;" />
  <table cellpadding="0" cellspacing="0" border="0" style="border-top:3px solid #A4C214;padding-top:14px;margin-top:4px;width:100%;max-width:520px;">
    <tr>
      <td style="vertical-align:top;padding-right:16px;width:84px;">
        <img src="https://kenmorgan.ca/assets/images/logos/ken-morgan-logo.png" alt="Ken Morgan" width="76" style="display:block;border:0;height:auto;" />
      </td>
      <td style="vertical-align:top;font-family:Inter,Arial,Helvetica,sans-serif;font-size:12.5px;line-height:1.5;color:#334155;">
        <div style="font-family:Georgia,serif;font-size:17px;font-weight:600;color:#002A5C;">Ken Morgan, REALTOR&reg;</div>
        <div style="font-size:10.5px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Sales Representative &middot; Casora Realty Inc., Brokerage</div>
        <div><strong>Direct:</strong> <a href="tel:9056301225" style="color:#002A5C;text-decoration:none;">905-630-1225</a> &nbsp;|&nbsp; <strong>Office:</strong> 905-332-4111</div>
        <div><a href="mailto:sales@kenmorgan.ca" style="color:#002A5C;text-decoration:none;">sales@kenmorgan.ca</a> &nbsp;|&nbsp; <a href="https://kenmorgan.ca" style="color:#002A5C;font-weight:600;text-decoration:none;">kenmorgan.ca</a></div>
        <div style="margin-top:8px;">
          <img src="https://kenmorgan.ca/assets/images/logos/casora-primary-blue.png" alt="Casora Realty Inc." width="96" style="display:block;border:0;height:auto;" />
        </div>
        <div style="font-size:10.5px;color:#94a3b8;margin-top:4px;">2465 Walkers Line, Burlington, ON L7M 4K4 &middot; Independently Owned &amp; Operated</div>
      </td>
    </tr>
  </table>
</div>`;
}

// ── 3. EXISTING 15-MINUTE GMAIL AUTO-LOGGER & BRANDED DRAFT ENGINE ──────────
function processKenMorganLeads() {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(CRM_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(CRM_SHEET_NAME);
  ensureLeadHeaders_(sheet);

  let label = GmailApp.getUserLabelByName(PROCESSED_LABEL);
  if (!label) label = GmailApp.createLabel(PROCESSED_LABEL);

  const props = PropertiesService.getScriptProperties();
  const seenKey = 'KM_SEEN_MSG_IDS';
  let seenIds = [];
  try { seenIds = JSON.parse(props.getProperty(seenKey) || '[]'); } catch (e) { seenIds = []; }
  const seenSet = new Set(seenIds);

  const threads = GmailApp.search(SEARCH_QUERY, 0, 25);
  threads.forEach((thread) => {
    const msgs = thread.getMessages();
    msgs.forEach((msg) => {
      const msgId = msg.getId();
      if (seenSet.has(msgId)) return;
      const subject = msg.getSubject() || '';
      if (/^New Draft Ready:/i.test(subject)) return;
      const body = msg.getPlainBody() || '';
      const dateStr = Utilities.formatDate(msg.getDate(), getTz_(ss), 'yyyy-MM-dd HH:mm');

      const pick = (regex) => {
        const m = body.match(regex);
        return m ? m[1].trim() : '';
      };

      const name = pick(/(?:^|\n)\s*name\s*[:\-]\s*(.+)/i) || 'There';
      const replyTo = (msg.getReplyTo() || '').match(/([^\s<>]+@[^\s<>]+)/);
      const email = (replyTo ? replyTo[1].trim() : '') || pick(/(?:^|\n)\s*email\s*[:\-]\s*([^\s\n]+@[^\s\n]+)/i);
      const phone = pick(/(?:^|\n)\s*phone\s*[:\-]\s*(.+)/i);
      const prop = pick(/(?:property_address|open_house_property|listing_address|alert_area|area)\s*[:\-]\s*(.+)/i);
      const mlsFromSubject = (subject.match(/MLS[#®:\s]*([A-Z0-9]{5,12})/i) || [])[1] || '';
      const addrFromSubject = subject.replace(/^\[[^\]]+\]\s*/, '').replace(/\s*\(MLS[#®:\s]*[A-Z0-9]+\)\s*/i, '').replace(/\s*[—\-–|]\s*(?:KenMorgan\.ca|Property Inquiry|Showing).*$/i, '').trim();
      const meta = {
        prop: prop,
        market: pick(/(?:^|\n)\s*market\s*[:\-]\s*(.+)/i),
        markets: pick(/(?:^|\n)\s*markets(?:\[\])?\s*[:\-]\s*(.+)/i),
        otherCity: pick(/(?:^|\n)\s*other_city\s*[:\-]\s*(.+)/i),
        priceRange: pick(/(?:^|\n)\s*price_range\s*[:\-]\s*(.+)/i),
        propertyType: pick(/(?:^|\n)\s*property_type\s*[:\-]\s*(.+)/i),
        alertRole: pick(/(?:^|\n)\s*alert_role\s*[:\-]\s*(.+)/i),
        alertPrefs: pick(/(?:^|\n)\s*alert_preferences(?:\[\])?\s*[:\-]\s*(.+)/i),
        timeline: pick(/(?:^|\n)\s*timeline\s*[:\-]\s*(.+)/i),
        inquiryType: pick(/(?:^|\n)\s*inquiry_type\s*[:\-]\s*(.+)/i),
        preferredContact: pick(/(?:^|\n)\s*preferred_contact\s*[:\-]\s*(.+)/i),
        mlsNumber: pick(/(?:^|\n)\s*(?:mls_number|mls|listing_id)\s*[:\-]\s*([A-Z0-9]{5,12})/i) || mlsFromSubject,
        city: pick(/(?:^|\n)\s*city\s*[:\-]\s*(.+)/i),
        rating: pick(/(?:^|\n)\s*rating\s*[:\-]\s*(.+)/i),
        subjectAddr: addrFromSubject,
      };

      let source = 'Website';
      let subLabelName = '01. KenMorgan.ca Mail/New Leads';
      if (/testimonial|review/i.test(subject)) source = 'Testimonial';
      else if (/open house/i.test(subject)) {
        source = 'Open House';
        subLabelName = '01. KenMorgan.ca Mail/Open Houses';
      } else if (/door knock|flyer/i.test(subject)) {
        source = 'Door Knock / Flyer';
        subLabelName = '01. KenMorgan.ca Mail/Door Knocking';
      } else if (/evaluation|valuation/i.test(subject)) source = 'Home Evaluation';
      else if (/alert/i.test(subject)) source = 'Market Alert';
      else if (/showing|property inquiry|listing inquiry|mls[#®:\s]*[A-Z0-9]{5,}/i.test(subject) || (meta.mlsNumber && meta.mlsNumber !== 'N/A')) source = 'Property Inquiry';
      else if (/concierge/i.test(subject)) source = 'Concierge';

      const subLabel = GmailApp.getUserLabelByName(subLabelName);
      if (subLabel) thread.addLabel(subLabel);

      prependLeadRow_(sheet, [dateStr, source, name, email, phone, prop || meta.markets || meta.market || meta.city, 'New', subject, 'Day 1', body.slice(0, 300), '', '']);

      if (email && !/web3forms\.com$/i.test(email)) {
        const firstName = name.split(' ')[0];
        const plainBody = buildDraftReply(source, firstName, meta);
        const htmlBody = buildHtmlDraftReply(source, firstName, meta);
        try {
          GmailApp.createDraft(email, 'Re: ' + subject, plainBody, {
            htmlBody: htmlBody,
            from: 'sales@kenmorgan.ca',
            name: 'Ken Morgan, REALTOR®',
          });
        } catch (e) {
          GmailApp.createDraft(email, 'Re: ' + subject, plainBody, {
            htmlBody: htmlBody,
            name: 'Ken Morgan, REALTOR®',
          });
        }
      }

      seenSet.add(msgId);
      seenIds.push(msgId);
    });

    thread.addLabel(label);
  });

  if (seenIds.length > 500) seenIds = seenIds.slice(seenIds.length - 500);
  props.setProperty(seenKey, JSON.stringify(seenIds));
}

// ── 4. SMART BRANDED HTML DRAFT TEMPLATES ───────────────────────────────────
function buildDraftParagraphs(source, firstName, meta) {
  const m = meta || {};
  const rawAreas = [m.markets, m.otherCity].filter(Boolean).join(', ');
  const parsedKnown = extractCities_(rawAreas || m.market || m.city || m.prop || m.subjectAddr);
  const areaList = parsedKnown.length ? parsedKnown : [];
  const firstCity = areaList[0] || '';
  const summaryBits = [];

  if (source === 'Market Alert') {
    if (m.alertRole) summaryBits.push('Focus: ' + m.alertRole);
    if (rawAreas) summaryBits.push('Area(s): ' + rawAreas);
    if (m.propertyType) summaryBits.push('Home Type: ' + m.propertyType);
    if (m.priceRange) summaryBits.push('Price Range: ' + m.priceRange);
    if (m.alertPrefs) summaryBits.push('Updates: ' + m.alertPrefs);
    const alertUrl = firstCity ? `https://kenmorgan.ca/listings/?city=${encodeURIComponent(firstCity)}#mls-search` : 'https://kenmorgan.ca/listings/#mls-search';
    const alertLabel = firstCity ? `Browse Live ${firstCity} Listings &rarr;` : 'Browse Live MLS&reg; Listings &rarr;';
    const extraLinks = areaList.slice(1, 5).map((c) => `<a href="https://kenmorgan.ca/listings/?city=${encodeURIComponent(c)}#mls-search" style="color:#002A5C;font-weight:600;text-decoration:none;">${c}</a>`);
    return [
      `Hi ${firstName},`,
      `Thanks for setting up a custom listing alert on kenmorgan.ca! I&rsquo;m putting together your tailored OneHome&trade; / MLS&reg; feed right now so new listings and market updates come straight to you—no clutter, no third-party portals.`,
      summaryBits.length ? 'Here is what I have noted from your request:\n' + summaryBits.map((b) => '&bull; ' + b).join('\n') : '',
      `[[LINK_BTN]]${alertUrl}|${alertLabel}`,
      extraLinks.length ? `[[SUB_LINKS]]Also explore live listings in: ${extraLinks.join(' &middot; ')}` : '',
      `[[SUB_LINKS]]Helpful tools: <a href="https://kenmorgan.ca/communities/" style="color:#002A5C;text-decoration:none;">Community Guides</a> &middot; <a href="https://kenmorgan.ca/tools/home-financing-toolkit/" style="color:#002A5C;text-decoration:none;">Home Financing Toolkit</a>`,
      `If you&rsquo;d like to narrow down bedrooms, preferred streets, or school zones, just reply here and I&rsquo;ll fine-tune it immediately.`,
    ].filter(Boolean);
  }

  if (source === 'Property Inquiry') {
    const cleanAddr = m.prop || m.subjectAddr || 'the property';
    const hasMls = m.mlsNumber && m.mlsNumber !== 'N/A';
    const listingUrl = hasMls ? `https://kenmorgan.ca/listings/?listing=${encodeURIComponent(m.mlsNumber)}` : 'https://kenmorgan.ca/listings/';
    const refLine = `${cleanAddr}${hasMls ? ` (MLS® ${m.mlsNumber})` : ''}`;
    if (m.preferredContact) summaryBits.push('Preferred Contact: ' + m.preferredContact);
    return [
      `Hi ${firstName},`,
      `Thanks for reaching out about ${refLine}! I&rsquo;m reviewing the details right now and would be happy to share comparable sales, answer questions, or coordinate a private showing.`,
      summaryBits.length ? 'Quick recap:\n' + summaryBits.map((b) => '&bull; ' + b).join('\n') : '',
      `[[LINK_BTN]]${listingUrl}|${hasMls ? 'View Full Listing on kenmorgan.ca &rarr;' : 'Browse Live MLS&reg; Listings &rarr;'}`,
      `[[SUB_LINKS]]Helpful next steps: <a href="https://kenmorgan.ca/tools/home-financing-toolkit/" style="color:#002A5C;text-decoration:none;">Mortgage &amp; Closing Calculators</a> &middot; <a href="https://kenmorgan.ca/buyers/" style="color:#002A5C;text-decoration:none;">Buyer&rsquo;s Strategy</a>`,
      `Just reply here with a couple of times that work for you—or call/text me directly at 905-630-1225.`,
    ].filter(Boolean);
  }

  if (source === 'Open House') {
    const homeLabel = m.prop ? `${m.prop}${m.mlsNumber && m.mlsNumber !== 'N/A' ? ` (MLS® ${m.mlsNumber})` : ''}` : 'the open house today';
    const listingUrl = (m.mlsNumber && m.mlsNumber !== 'N/A') ? `https://kenmorgan.ca/listings/?listing=${encodeURIComponent(m.mlsNumber)}` : 'https://kenmorgan.ca/listings/';
    return [
      `Hi ${firstName},`,
      `Thanks so much for stopping by ${homeLabel}! It was great meeting you.`,
      `[[LINK_BTN]]${listingUrl}|${(m.mlsNumber && m.mlsNumber !== 'N/A') ? 'Revisit Listing Details on kenmorgan.ca &rarr;' : 'Browse Similar Listings &rarr;'}`,
      `[[SUB_LINKS]]Helpful resources: <a href="https://kenmorgan.ca/listings/" style="color:#002A5C;text-decoration:none;">Explore Similar Homes</a> &middot; <a href="https://kenmorgan.ca/tools/home-financing-toolkit/" style="color:#002A5C;text-decoration:none;">Home Financing Toolkit</a>`,
      `If any questions came up after you left—or if you&rsquo;d like recent comparable sales for the street, utility/tax details, or updates on similar homes—just reply here anytime.`,
    ].filter(Boolean);
  }

  if (source === 'Home Evaluation' || source === 'Door Knock / Flyer') {
    if (m.prop) summaryBits.push('Property: ' + m.prop);
    if (m.market) summaryBits.push('Area: ' + m.market);
    if (m.timeline) summaryBits.push('Timeline: ' + m.timeline);
    const cleanMarket = extractPrimaryCity_(m.market || m.prop, m.subjectAddr);
    const compUrl = cleanMarket ? `https://kenmorgan.ca/listings/?city=${encodeURIComponent(cleanMarket)}#mls-search` : '';
    return [
      `Hi ${firstName},`,
      `Thanks for requesting a tailored market snapshot${m.prop ? ' for ' + m.prop : ''}. I&rsquo;m pulling together real, street-level numbers using active competition and recent comparable sales (no automated guesses!).`,
      summaryBits.length ? 'Details noted from your request:\n' + summaryBits.map((b) => '&bull; ' + b).join('\n') : '',
      `[[LINK_BTN]]https://kenmorgan.ca/sellers/|Preview My Seller Strategy &rarr;`,
      `[[SUB_LINKS]]While I prepare your report: ${compUrl ? `<a href="${compUrl}" style="color:#002A5C;text-decoration:none;">Active ${cleanMarket} Competition</a> &middot; ` : ''}<a href="https://kenmorgan.ca/guides/" style="color:#002A5C;text-decoration:none;">Seller Guides</a> &middot; <a href="https://kenmorgan.ca/testimonials/" style="color:#002A5C;text-decoration:none;">Client Stories</a>`,
      `I&rsquo;ll follow up shortly with what I find. Feel free to reply with any recent renovations or features you&rsquo;d like me to factor in.`,
    ].filter(Boolean);
  }

  if (source === 'Testimonial') {
    return [
      `Hi ${firstName},`,
      `Thank you so much for taking the time to share a review${m.city ? ' about your move in ' + m.city : ''}! I truly appreciate your kind words and your trust.`,
      `[[LINK_BTN]]https://kenmorgan.ca/testimonials/|Visit Client Stories on kenmorgan.ca &rarr;`,
      `It was a pleasure working with you—please never hesitate to reach out anytime if you or someone you know needs a hand with real estate.`,
    ];
  }

  if (m.inquiryType) summaryBits.push('Topic: ' + m.inquiryType);
  if (m.preferredContact) summaryBits.push('Preferred Contact: ' + m.preferredContact);
  const topicLow = (m.inquiryType || '').toLowerCase();
  let ctaUrl = 'https://kenmorgan.ca/listings/';
  let ctaLabel = 'Browse Live MLS&reg; Listings &rarr;';
  if (/sell|valuation|list/.test(topicLow)) {
    ctaUrl = 'https://kenmorgan.ca/sellers/';
    ctaLabel = 'Explore My Seller Strategy &rarr;';
  } else if (/invest|mortgage|financ/.test(topicLow)) {
    ctaUrl = 'https://kenmorgan.ca/tools/home-financing-toolkit/';
    ctaLabel = 'Open Home Financing Toolkit &rarr;';
  }
  const contactLine = m.preferredContact ? `I&rsquo;ll follow up using your preferred method (${m.preferredContact}).` : `Let me know the best time to connect, or just reply right here with any questions.`;
  return [
    `Hi ${firstName},`,
    `Thank you for reaching out via kenmorgan.ca${m.inquiryType ? ' regarding ' + m.inquiryType : ''}. I received your note directly—no third-party portals or hand-offs—and I&rsquo;m happy to help.`,
    summaryBits.length ? 'Quick recap of your request:\n' + summaryBits.map((b) => '&bull; ' + b).join('\n') : '',
    `[[LINK_BTN]]${ctaUrl}|${ctaLabel}`,
    `[[SUB_LINKS]]Explore: <a href="https://kenmorgan.ca/communities/" style="color:#002A5C;text-decoration:none;">Communities</a> &middot; <a href="https://kenmorgan.ca/guides/" style="color:#002A5C;text-decoration:none;">Guides</a> &middot; <a href="https://kenmorgan.ca/tools/" style="color:#002A5C;text-decoration:none;">Tools</a>`,
    contactLine,
  ].filter(Boolean);
}

function buildDraftReply(source, firstName, meta) {
  const paras = buildDraftParagraphs(source, firstName, meta).map((p) => {
    if (p.indexOf('[[LINK_BTN]]') === 0) {
      const parts = p.replace('[[LINK_BTN]]', '').split('|');
      return `${parts[1].replace(/&rarr;/g, '->').replace(/&reg;/g, '®')}: ${parts[0]}`;
    }
    if (p.indexOf('[[SUB_LINKS]]') === 0) {
      return p.replace('[[SUB_LINKS]]', '').replace(/<[^>]+>/g, '').replace(/&middot;/g, '·').replace(/&amp;/g, '&').replace(/&rsquo;/g, "'");
    }
    return p.replace(/&rsquo;/g, "'").replace(/&trade;/g, '™').replace(/&reg;/g, '®').replace(/&bull;/g, '•').replace(/&mdash;/g, '—');
  });
  return paras.join('\n\n') + `\n\nBest regards,\nKen Morgan, REALTOR®\nSales Representative | Casora Realty Inc., Brokerage\nDirect: 905-630-1225 | Office: 905-332-4111\nsales@kenmorgan.ca | https://kenmorgan.ca`;
}

function buildHtmlDraftReply(source, firstName, meta) {
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const paras = buildDraftParagraphs(source, esc(firstName), meta);
  const bodyHtml = paras.map((p) => {
    if (p.indexOf('[[LINK_BTN]]') === 0) {
      const parts = p.replace('[[LINK_BTN]]', '').split('|');
      return `<p style="margin:4px 0 14px;"><a href="${parts[0]}" style="display:inline-block;background:#002A5C;color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;padding:11px 20px;border-bottom:3px solid #A4C214;">${parts[1]}</a></p>`;
    }
    if (p.indexOf('[[SUB_LINKS]]') === 0) {
      return `<p style="margin:0 0 16px;font-size:12px;color:#64748b;">${p.replace('[[SUB_LINKS]]', '')}</p>`;
    }
    if (p.indexOf('\n&bull;') !== -1) {
      const lines = p.split('\n');
      const heading = lines[0];
      const items = lines.slice(1).map((li) => `<div style="margin:2px 0;">${li}</div>`).join('');
      return `<div style="background:#f8fafc;border-left:3px solid #A4C214;padding:10px 14px;margin:0 0 16px;font-size:13px;color:#0f172a;"><div style="font-weight:600;color:#002A5C;margin-bottom:4px;">${heading}</div>${items}</div>`;
    }
    return `<p style="margin:0 0 14px;">${p}</p>`;
  }).join('\n  ');
  return `<div style="font-family:Inter,Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#1e293b;max-width:600px;">
  ${bodyHtml}
  <p style="margin:0 0 8px;">Best regards,</p>
  <img src="https://kenmorgan.ca/assets/images/logos/ken-signature.png" alt="Ken Morgan Signature" width="120" style="display:block;border:0;height:auto;margin:0 0 12px;" />
  <table cellpadding="0" cellspacing="0" border="0" style="border-top:3px solid #A4C214;padding-top:14px;margin-top:4px;width:100%;max-width:520px;">
    <tr>
      <td style="vertical-align:top;padding-right:16px;width:84px;">
        <img src="https://kenmorgan.ca/assets/images/logos/ken-morgan-logo.png" alt="Ken Morgan" width="76" style="display:block;border:0;height:auto;" />
      </td>
      <td style="vertical-align:top;font-family:Inter,Arial,Helvetica,sans-serif;font-size:12.5px;line-height:1.5;color:#334155;">
        <div style="font-family:Georgia,serif;font-size:17px;font-weight:600;color:#002A5C;">Ken Morgan, REALTOR&reg;</div>
        <div style="font-size:10.5px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Sales Representative &middot; Casora Realty Inc., Brokerage</div>
        <div><strong>Direct:</strong> <a href="tel:9056301225" style="color:#002A5C;text-decoration:none;">905-630-1225</a> &nbsp;|&nbsp; <strong>Office:</strong> 905-332-4111</div>
        <div><a href="mailto:sales@kenmorgan.ca" style="color:#002A5C;text-decoration:none;">sales@kenmorgan.ca</a> &nbsp;|&nbsp; <a href="https://kenmorgan.ca" style="color:#002A5C;font-weight:600;text-decoration:none;">kenmorgan.ca</a></div>
        <div style="margin-top:8px;">
          <img src="https://kenmorgan.ca/assets/images/logos/casora-primary-blue.png" alt="Casora Realty Inc." width="96" style="display:block;border:0;height:auto;" />
        </div>
        <div style="font-size:10.5px;color:#94a3b8;margin-top:4px;">2465 Walkers Line, Burlington, ON L7M 4K4 &middot; Independently Owned &amp; Operated</div>
      </td>
    </tr>
  </table>
</div>`;
}
