# Ken Morgan Real Estate — Brand Style Guide

This guide defines the shared luxury editorial design DNA derived from the **18-1750 Creek Way Drive** showcase page. Every page on `kenmorgan.ca` should share this identity while featuring its own bespoke layout and hero.

---

## 1. Color Palette

| Token | CSS Variable | Hex | Tailwind Class | Usage |
| :--- | :--- | :--- | :--- | :--- |
| CASORA Deep Navy | `--color-brand-navy` | `#002A5C` | `brand-navy` | Primary brand color, headings, dark feature panels, CTAs |
| Dark Navy | `--color-brand-navy-deep` | `#001E42` | `brand-navyDeep` | Action bars, deep gradients, hero/video overlays |
| Obsidian | `--color-brand-obsidian` | `#050505` | `brand-obsidian` | Global dark footer, full-screen video modal backdrop |
| CASORA Bright Lime | `--color-brand-lime` | `#A4C214` | `brand-lime` | Signature accent, eyebrow labels, icons, hover states, footer top border |
| Lime Hover | `--color-brand-lime-hover` | `#B5D41B` | `brand-limeHover` | Hover/active state for bright lime accents |
| Warm Stone | `--color-brand-stone` | `#FAFAF9` | `bg-stone-50` / `brand-stone` | Soft alternating section background, page canvas |
| Pure White | `--color-white` | `#FFFFFF` | `bg-white` | Primary light content sections, cards, sticky header |
| Slate Body | `--color-text-body` | `#1E293B` | `text-slate-800` | Primary dark text |
| Muted Stone | `--color-text-muted` | `#78716C` | `text-stone-500` | Secondary paragraphs, descriptions, editorial copy |

---

## 2. Typography

Load Google Fonts on every page:

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Playfair+Display:ital,wght@0,300;0,400;0,500;0,600;0,700;1,300;1,400&display=swap" rel="stylesheet">
```

- **Serif (`Playfair Display`, `font-serif`)**
  - Used for page titles, section headings, large property stats, prices, and editorial pull-quotes.
  - Prefer light weight (`font-light`) with generous breathing room.
  - Use subtle italic accents (`<i class="font-serif text-brand-lime/90">...</i>`) on a key word or phrase inside hero titles.
- **Sans-Serif (`Inter`, `font-sans`)**
  - Used for body copy (`font-light`, `leading-relaxed`) and UI controls.
  - Eyebrow labels & buttons: uppercase, `text-xs`, `font-semibold`, wide tracking (`tracking-[0.2em]` to `tracking-[0.3em]`).

---

## 3. Signature Visual Motifs

- **Ambient Radial Glows (`.ambient-glow`, `.ambient-glow-white`)**: Soft blurred radial lime and white glows drifting subtly on dark navy or obsidian backgrounds. Always wrap the parent container in `relative overflow-hidden` and place content in `relative z-10`.
- **Editorial Hairline Dividers (`.editorial-line`, `.editorial-line-light`)**: Centered fading 1px horizontal rules separating headings from body copy or stats.
- **Scroll Reveals (`.reveal-element`)**: Elements gently glide up and settle into scale on scroll via `IntersectionObserver` in `assets/js/site.js` (respects `prefers-reduced-motion: reduce`). Hero content visible on load should include `is-visible` right away.
- **Sharp Architectural Corners**: Favor clean `rounded-none` or crisp hairline borders (`border border-stone-200`) on luxury buttons, modals, and cards rather than overly rounded pill shapes.
- **Icons**: Use Lucide (`https://unpkg.com/lucide@latest`) with subtle lime highlights (`text-brand-lime`).

---

## 4. Page Uniqueness Guidelines

Keep the **brand DNA consistent**, while making **every page feel purpose-built**:

- **Main Site Pages** (`Home`, `Listings`, `Sellers`, `Buyers`, `Tools`, `Testimonials`, `About`, `Contact`):
  - Share the full top navigation bar, brand palette, typography, and dark obsidian footer.
  - Each page gets its own unique hero composition, section rhythm, and visual focal point.
- **Property & Past Sales Microsites** (`past-sales/burlington-corner-townhome/` and future featured listing microsites):
  - Use a focused, distraction-free header (Ken Morgan logo, subtle return link to `kenmorgan.ca`, and CASORA logo) so the property remains the star.
  - For past sales, label the badge **Sold Showcase** (or **Featured Past Sale**) and direct inquiry CTAs to the **Contact** page (*"Sell With This Level of Marketing"*).

---

## 5. Site Map & Navigation Rules

### Visible in Main Navigation (Unified Flagship Header on Every Page)
Every page shares the same sticky white flagship header (`h-20 md:h-24`) featuring the larger **Ken Morgan logo** on the left, 9 clean same-tab navigation links in the center, and the **Casora Realty Inc. logo** + **Contact** button on the right:

1. **Home** — `index.html` (`kenmorgan.ca/`)
2. **Listings** — `listings/index.html` (`kenmorgan.ca/listings/`)
3. **Sellers** — `sellers/index.html` (`kenmorgan.ca/sellers/`) + `sellers/sample-valuation-report/`
4. **Buyers** — `buyers/index.html` (`kenmorgan.ca/buyers/`)
5. **Communities** — `communities/index.html` (`kenmorgan.ca/communities/`) — 16 Southern Ontario area pop-ups
6. **Tools** — `tools/index.html` (`kenmorgan.ca/tools/`) + `home-financing-toolkit/` + `investment-simulator/`
7. **Guides** — `guides/index.html` (`kenmorgan.ca/guides/`) — 6 real estate playbooks
8. **Testimonials** — `testimonials/index.html` (`kenmorgan.ca/testimonials/`)
9. **About** — `about/index.html` (`kenmorgan.ca/about/`)
10. **Contact** — `contact/index.html` (`kenmorgan.ca/contact/`)

### Live in Background (Hidden From Main Menu Until Ready)
- **Past Sales** — `past-sales/index.html` (`kenmorgan.ca/past-sales/`)
  - First showcase: `past-sales/burlington-corner-townhome/index.html` (`kenmorgan.ca/past-sales/burlington-corner-townhome/`)
  - Directly linkable from the **Sellers** page and shareable with prospective listing clients. Add to the main nav once 3–4 showcases are live.

---

## 6. Contact, Forms & Compliance Footer Details

- **Name:** Ken Morgan, REALTOR®
- **Tagline / Designation:** Your Tech-Forward Real Estate Partner
- **Experience:** 25 Years
- **Brokerage:** Casora Realty Inc. *(Independently Owned & Operated)*
- **Markets Served:** Burlington, Oakville, Waterdown, Hamilton & Ancaster
- **Direct / Mobile:** `905-630-1225` (`href="tel:9056301225"`)
- **Office Phone:** `905-332-4111` (`href="tel:9053324111"`)
- **Office Address:** `2465 Walkers Line, Burlington, Ontario, L7M 4K4`
- **Email:** `sales@kenmorgan.ca` (`href="mailto:sales@kenmorgan.ca"`)
- **Website:** `www.kenmorgan.ca`
- **Social Links:**
  - LinkedIn: `https://www.linkedin.com/in/kenmorganrealty/`
  - Instagram: `https://www.instagram.com/kenmorganrealtor/`
- **Forms:** Powered by **Web3Forms** (250 free submissions/month), configured to deliver inquiries directly to `sales@kenmorgan.ca`. Restrict allowed domains to `kenmorgan.ca` (and `kenmorganrealestate.github.io` during preview) in the Web3Forms dashboard.
- **Footer Compliance Line:**
  > `© [YEAR] Ken Morgan Real Estate. All rights reserved.`
  > `Casora Realty Inc., Independently Owned & Operated. Not intended to solicit buyers or sellers currently under contract with a brokerage. Details deemed reliable but not guaranteed.`

*(Use `data-current-year` on the year `<span>` so `assets/js/site.js` keeps it automatically updated.)*

---

## 7. Local Brand Assets (`assets/images/` & `assets/video/`)

Always reference local files using **relative paths** (never external GitHub raw links or root-leading `/assets/...` paths):

### Logos (`assets/images/logos/`)
- `assets/images/logos/ken-morgan-logo.png` — Primary Ken Morgan transparent logo
- `assets/images/logos/ken-morgan-mark.png` — Ken Morgan icon/mark only
- `assets/images/logos/ken-signature.png` — Ken Morgan signature graphic
- `assets/images/logos/casora-primary-blue.png` — CASORA primary logo (blue)
- `assets/images/logos/casora-primary-black.png` — CASORA primary logo (black)
- `assets/images/logos/casora-secondary-blue.png` — CASORA secondary logo (blue)
- `assets/images/logos/casora-icon-blue.png` — CASORA icon logo (blue)

### Shared Photography & Video (`assets/images/shared/` & `assets/video/`)
- `assets/images/shared/ken-morgan-suit-headshot.png` — Primary Homepage portrait (three-piece suit cutout PNG, 439×513; best placed on a light warm stone studio backdrop)
- `assets/images/shared/ken-morgan-headshot.png` — Secondary / About page portrait (high-res executive navy blazer portrait, 838×1148)
- `assets/images/shared/showcase-living-staged.jpg` — 18-1750 Creek Way staged living room
- `assets/images/shared/showcase-living-empty.jpg` — 18-1750 Creek Way empty living room
- `assets/images/shared/showcase-kitchen-staged.jpg` — 18-1750 Creek Way staged kitchen/dining
- `assets/images/shared/showcase-bedroom-staged.jpg` — 18-1750 Creek Way staged primary bedroom
- `assets/images/shared/showcase-bedroom-empty.jpg` — 18-1750 Creek Way empty primary bedroom
- `assets/images/shared/valuation-blueprint.png` — Architectural wireframe hero for Sellers page
- `assets/images/shared/market-intelligence-network.png` — Data network hero for Buyers page
- `assets/images/shared/roi-investment-matrix.png` — ROI glass bars hero for Client Tools page
- `assets/video/ambient-bg.mp4` — Ambient dark background video loop

### Standard Shared Script/CSS Includes

Adjust the `../` prefix based on page depth (root = `""`, 1st level = `"../"`, 2nd level = `"../../"`):

```html
<script src="https://cdn.tailwindcss.com"></script>
<script src="assets/js/tailwind-config.js"></script>
<link rel="stylesheet" href="assets/css/brand.css">
<script src="https://unpkg.com/lucide@latest" defer></script>
<script src="assets/js/site.js" defer></script>
```
