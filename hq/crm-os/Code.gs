/**
 * ============================================================================
 *  Ken Morgan CRM OS — Private Salesforce-Style Web App + Auto-Draft Engine
 *  Runs 100% inside kenmorgan3001@gmail.com ($0/month, PIPEDA/RECO private!)
 * ============================================================================
 *  Files required in this Apps Script project:
 *    1. Code.gs        (this file)
 *    2. Dashboard.html (HTML file named "Dashboard")
 *
 *  Deploy once as Web App:
 *    Deploy -> New deployment -> Web app -> Execute as: Me -> Access: Only myself
 */

const CRM_SPREADSHEET_ID = '1LuICfTqu-RvRiUEAIYX1ysG-i7T6unxlBBPQTDSu7vo';
const CRM_SHEET_NAME = 'Leads';
const ACTIVE_DEALS_SHEET = 'Active Deals';
const PAST_CLIENTS_SHEET = 'Past Clients';
const PROCESSED_LABEL = 'KM-Logged';
const SEARCH_QUERY = 'label:"01. KenMorgan.ca Mail" newer_than:7d -label:' + PROCESSED_LABEL + ' -subject:"New Draft Ready:" (from:web3forms.com OR subject:"[Open House Sign-In]" OR subject:"[Door Knock / Flyer]" OR subject:"KenMorgan.ca")';
const DRIVE_ROOT_NAME = 'KM Real Estate Clients';

// ── 1. WEB APP ENTRY POINT ──────────────────────────────────────────────────
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Dashboard')
    .setTitle('Ken Morgan CRM OS')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// ── 2. CRM DATA API (called by Dashboard.html via google.script.run) ────────
function getSpreadsheet_() {
  return SpreadsheetApp.openById(CRM_SPREADSHEET_ID);
}

function getTz_(ss) {
  return ss.getSpreadsheetTimeZone() || 'America/Toronto';
}

function ensureLeadHeaders_(sheet) {
  const expected = ['Date', 'Source', 'Name', 'Email', 'Phone', 'Property / Area', 'Status', 'Subject', 'Next Follow-Up', 'Notes', 'Drive Folder'];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(expected);
  } else if (sheet.getLastColumn() < 11) {
    sheet.getRange(1, 11).setValue('Drive Folder');
  }
}

function getCrmData() {
  const ss = getSpreadsheet_();
  const tz = getTz_(ss);
  const fmtVal = (v) => {
    if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
    return v === null || v === undefined ? '' : String(v);
  };

  // Leads
  let leadsSheet = ss.getSheetByName(CRM_SHEET_NAME);
  if (!leadsSheet) {
    leadsSheet = ss.insertSheet(CRM_SHEET_NAME);
  }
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
      status: fmtVal(row[6]) || 'New',
      subject: fmtVal(row[7]),
      followUp: fmtVal(row[8]) || 'Day 1',
      notes: fmtVal(row[9]),
      driveUrl: fmtVal(row[10]),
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

  // KPIs
  const statusCount = (s) => leads.filter((l) => l.status === s).length;
  return {
    ok: true,
    updatedAt: Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a'),
    kpis: {
      totalLeads: leads.length,
      newLeads: statusCount('New'),
      activeClients: statusCount('Active Client') + statusCount('Met / Showing'),
      activeDeals: deals.length,
      closed: statusCount('Closed') + pastClients.length,
    },
    leads: leads.reverse(), // newest first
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
  if (payload.status !== undefined) sheet.getRange(r, 7).setValue(payload.status);
  if (payload.followUp !== undefined) sheet.getRange(r, 9).setValue(payload.followUp);
  if (payload.notes !== undefined) sheet.getRange(r, 10).setValue(payload.notes);
  return { ok: true };
}

function addManualLead(payload) {
  const ss = getSpreadsheet_();
  const tz = getTz_(ss);
  let sheet = ss.getSheetByName(CRM_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(CRM_SHEET_NAME);
  ensureLeadHeaders_(sheet);
  const nowStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
  const name = (payload.name || '').trim();
  if (!name) throw new Error('Lead name is required.');
  sheet.appendRow([
    nowStr,
    payload.source || 'Phone / Referral',
    name,
    (payload.email || '').trim(),
    (payload.phone || '').trim(),
    (payload.property || '').trim(),
    payload.status || 'New',
    payload.subject || ('Manual Lead — ' + name),
    payload.followUp || 'Day 1',
    (payload.notes || '').trim(),
    '',
  ]);
  return { ok: true };
}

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

  const subFolders = [
    '01. RECO Guide & FINTRAC',
    '02. Offers & Agreements',
    '03. Inspections & Status Cert',
    '04. Marketing, Photos & Video',
    '05. Lawyer & Closing Docs',
  ];
  subFolders.forEach((sf) => getOrCreate(dealDir, sf));

  const url = dealDir.getUrl();
  sheet.getRange(r, 11).setValue(url);
  return { ok: true, url: url, existed: false };
}

function createDraftForLead(rowIndex) {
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
  const meta = {
    prop: prop,
    market: '',
    markets: source === 'Market Alert' ? prop : '',
    mlsNumber: mlsMatch ? mlsMatch[1] : '',
    subjectAddr: prop,
  };
  const plainBody = buildDraftReply(source, firstName, meta);
  const htmlBody = buildHtmlDraftReply(source, firstName, meta);
  const draftSubject = /^Re:/i.test(subject) ? subject : 'Re: ' + subject;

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
  return { ok: true, email: email };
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

      sheet.appendRow([dateStr, source, name, email, phone, prop || meta.markets || meta.market || meta.city, 'New', subject, 'Day 1', body.slice(0, 300), '']);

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
  const areaList = rawAreas.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  const firstCity = areaList[0] || m.market || m.city || '';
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
    const compUrl = m.market ? `https://kenmorgan.ca/listings/?city=${encodeURIComponent(m.market)}#mls-search` : '';
    return [
      `Hi ${firstName},`,
      `Thanks for requesting a tailored market snapshot${m.prop ? ' for ' + m.prop : ''}. I&rsquo;m pulling together real, street-level numbers using active competition and recent comparable sales (no automated guesses!).`,
      summaryBits.length ? 'Details noted from your request:\n' + summaryBits.map((b) => '&bull; ' + b).join('\n') : '',
      `[[LINK_BTN]]https://kenmorgan.ca/sellers/|Preview My Seller Strategy &rarr;`,
      `[[SUB_LINKS]]While I prepare your report: ${compUrl ? `<a href="${compUrl}" style="color:#002A5C;text-decoration:none;">Active ${m.market} Competition</a> &middot; ` : ''}<a href="https://kenmorgan.ca/guides/" style="color:#002A5C;text-decoration:none;">Seller Guides</a> &middot; <a href="https://kenmorgan.ca/testimonials/" style="color:#002A5C;text-decoration:none;">Client Stories</a>`,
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
  return paras.join('\n\n') + `\n\nBest regards,\nKen Morgan, REALTOR®\nSales Representative | Casora Realty Inc.\nDirect: 905-630-1225 | Office: 905-332-4111\nsales@kenmorgan.ca | https://kenmorgan.ca`;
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
        <div style="font-size:10.5px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Sales Representative &middot; Casora Realty Inc.</div>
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
