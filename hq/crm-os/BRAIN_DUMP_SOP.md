# Ken Morgan — Field Brain Dump SOP (Mandatory Checklist)

Consult this sheet **every time** Ken pastes or dictates a natural-language **field brain dump** (open house, door knock, phone call, referral, or follow-up update).

## Core Connected IDs (`kenmorgan3001@gmail.com`)
- **CRM Google Sheet:** `KM Real Estate CRM` — ID `1LuICfTqu-RvRiUEAIYX1ysG-i7T6unxlBBPQTDSu7vo` (`Leads!A:L`)
- **Drive Root Folder:** `KM Real Estate Clients` — ID `1UmQIX29gbbC6K4U-5Q3PhEhhX-Jk6llL` (under current year subfolder, e.g. `2026` / `2027`)
- **Apps Script CRM OS Web App:** `https://script.google.com/macros/s/AKfycbxmKnhbxOh0c4plwUhk1v08SypMMIWUnT9fKBy_v5n1N3EWB_0hcusEt6kdHMT9gPSc4g/exec`
- **Website Live Links:**
  - Listings by city: `https://kenmorgan.ca/listings/?city=<City>#mls-search`
  - Specific MLS® listing: `https://kenmorgan.ca/listings/?listing=<MLS>`
  - Seller Strategy: `https://kenmorgan.ca/sellers/`
  - Buyer Strategy: `https://kenmorgan.ca/buyers/`
  - Financing Toolkit: `https://kenmorgan.ca/tools/home-financing-toolkit/`
  - Guides: `https://kenmorgan.ca/guides/`
  - Testimonials: `https://kenmorgan.ca/testimonials/`
  - **Mandatory First Step — RECO Info Guide:** `https://www.reco.on.ca/consumers/things-you-need-to-know/reco-information-guide/`

## Exact Bi-Directional Cross-Links (Learned from Maverick Ledger OS)
Always embed these live search links so **every Google app jumps straight to the others**:
- **Contact Search (put in Calendar & Notes):**
  `https://contacts.google.com/search/<URL_ENCODED_FULL_NAME>`
- **Calendar Events Search (put in `.vcf` NOTE):**
  `https://calendar.google.com/calendar/u/0/r/search?q=<URL_ENCODED_EMAIL_OR_NAME>`
- **Gmail Thread Search (put in Calendar & `.vcf` NOTE):**
  `https://mail.google.com/mail/u/0/#search/<URL_ENCODED_EMAIL_OR_NAME>`
- **Drive Deal Folder (put in Sheet col K, Calendar & `.vcf` NOTE):**
  `https://drive.google.com/drive/folders/<FOLDER_ID>`

## Mandatory 6-Step Execution Order (Every Single Brain Dump)
1. **Parse Everything Cleanly:** Extract full name, nickname, phone, email, address/city, marital/life context, pets/family/work/hobbies, sell/buy timeline & criteria, referrals mentioned, and **every exact follow-up date/day count** (resolve relative dates against the current local date!).
2. **Google Drive Deal Room (`gdrive`):** Create (or reuse) `KM Real Estate Clients / <Year> / <Last, First — Address>` with all **5 Ontario subfolders**:
   - `01. RECO Guide & FINTRAC`
   - `02. Offers & Agreements`
   - `03. Inspections & Status Cert`
   - `04. Marketing, Photos & Video`
   - `05. Lawyer & Closing Docs`
3. **Importable Contact Card (`.vcf`):** Generate a clean vCard 3.0 with Name, Cell, Email, Home Address, and a structured `NOTE` containing:
   - Full personal/life story & real estate criteria
   - Any referrals to ask about
   - Bi-directional links (**Calendar Events Search**, **Gmail Search**, **Drive Deal Folder**)
   - Upload the `.vcf` directly into the client's Drive deal folder.
4. **Google Sheets CRM Row (`gsheets`):** Insert at **row 2** of `Leads!A:L` (right under the header so the newest lead is always at the top, preserving data formatting & dropdown validations):
   `Date | Source | Name | Email | Phone | Property / Area | Status | Subject | Next Follow-Up | Notes (all details!) | Drive Folder URL | Action Plan`
5. **Branded HTML Gmail Draft (`gmail`):** Create draft in `kenmorgan3001` → Drafts (`NEVER auto-send!`), using:
   - Warm, personal recall of what they shared
   - Navy `#002A5C` & Lime `#A4C214` recap box & CTA button back to `kenmorgan.ca`
   - RECO Information Guide link when appropriate
   - Ken's handwritten signature (`ken-signature.png`), `ken-morgan-logo.png`, `casora-primary-blue.png`, Direct `905-630-1225`, Office `905-332-4111`, `sales@kenmorgan.ca`
6. **Google Calendar Follow-Ups (`gcalendar`):** Check every target date for conflicts first (`readonly events`). Create **every requested event** (custom day counts like Day 7 / Day 45 / Day 52, or specific dates/times) with:
   - Phone, email, full personal/life notes, referral reminders
   - Bi-directional links (**Google Contacts Search**, **Drive Deal Folder**, **Gmail Search**, **CRM Sheet**)

## Rescheduling & Edits
When Ken asks to move, update, or cancel a follow-up in plain English:
- Search Calendar with `gcalendar readonly search` → update the exact event (`gcalendar mutate update`).
- Update the corresponding row's `Next Follow-Up` and `Notes` in `KM Real Estate CRM`.

## Hard Rules
- Never mention **Canada Post**.
- Never auto-send emails — always create Drafts.
- Always keep real client data **off** public GitHub Pages.
- Escape `$` safely in PowerShell (use JSON batch files or single-quoted strings).
