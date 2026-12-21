# Ken Morgan Real Estate Website (`kenmorgan.ca`)

This is the clean production repository for **Ken Morgan Real Estate** (CASORA Brokerage, Burlington, Ontario), hosted for free on GitHub Pages.

---

## Folder Map

```text
KenMorganWebsite/
├── .nojekyll                      # Tells GitHub Pages to serve files directly as-is
├── README.md                      # This guide
├── STYLE_GUIDE.md                 # Brand design system & page rules
├── index.html                     # Homepage (coming next)
├── assets/
│   ├── css/
│   │   └── brand.css              # Shared palette, animations, dividers, gallery styles
│   ├── js/
│   │   ├── tailwind-config.js     # Shared Tailwind fonts & brand colors
│   │   └── site.js                # Icons, scroll reveals, mobile menu, scroll-to-top, year
│   └── images/
│       ├── logos/                 # Local copies of Ken Morgan & CASORA logos
│       └── shared/                # Shared photos (headshots, Burlington imagery, banners)
├── listings/                      # Main Nav: Active & featured listings + alert form
├── sellers/                       # Main Nav: Seller strategy + prep checklist
│   └── sample-valuation-report/   # Anonymized 10-slide sample valuation presentation
├── buyers/                        # Main Nav: Buyer roadmap, closing costs & school boards
├── communities/                   # Main Nav: 16 Southern Ontario community pop-ups
├── tools/                         # Main Nav: Quick mortgage/LTT estimator + hub
│   ├── home-financing-toolkit/    # 4-tab toolkit + printable branded PDF report
│   └── investment-simulator/      # Multi-year Rent vs. Buy & wealth sandbox
├── guides/                        # Main Nav: 6 deep-dive real estate guides
├── testimonials/                  # Main Nav: Client reviews & submission form
├── about/                         # Main Nav: About Ken Morgan & Casora Realty Inc.
├── contact/                       # Main Nav: Web3Forms contact & office map
└── past-sales/                    # Background / Hidden from main menu until 3–4 showcases exist
    └── 18-1750-creek-way/
        └── images/                # First showcase property microsite assets
```

> **Note on `past-sales/`:** Pages inside `past-sales/` are live at their direct URLs (and can be linked from `/sellers/` or shared directly with listing prospects), but remain omitted from the main navigation bar until you have a handful of showcases ready.

---

## Everyday Workflow (Antigravity + GitHub Desktop)

1. **Edit in Antigravity:** Build or update pages right inside this folder (`C:\Users\ME 2025\Documents\GitHub\KenMorganWebsite`).
2. **Preview Locally:** Double-click any `index.html` file (or open it in your browser) to check the layout and links.
3. **Publish with GitHub Desktop:**
   - Open **GitHub Desktop**.
   - Review the changed files.
   - Enter a short **Summary** (for example: `Set up website foundation`).
   - Click **Commit to main**, then click **Push origin**.
   - GitHub Pages updates automatically within about 60 seconds.

---

## Relative Path Rule

Always use **relative paths** for internal links and assets rather than root-leading `/assets/...` paths:

- From root (`index.html`): `assets/css/brand.css`, `assets/images/logos/ken-morgan-logo.png`, `contact/`
- From a 1st-level page (`sellers/index.html`): `../assets/css/brand.css`, `../contact/`
- From a 2nd-level page (`past-sales/18-1750-creek-way/index.html`): `../../assets/css/brand.css`, `../../contact/`

This ensures every page works identically when opened locally on your computer, on GitHub's preview URL (`https://kenmorganrealestate.github.io/KenMorganWebsite/`), and on the live domain (`https://kenmorgan.ca/`).

---

## Domain & HTTPS (`CNAME` — Phase 5)

Do **not** add a `CNAME` file until Phase 5, when you are ready to switch `kenmorgan.ca` over from Incom:

1. Build and test the full site on GitHub's preview URL (`https://kenmorganrealestate.github.io/KenMorganWebsite/`).
2. Add the `CNAME` file containing `kenmorgan.ca` (via GitHub Pages settings).
3. At your domain registrar (formerly iPowerWeb), update **only** the website DNS records (`A` records for the apex domain and `CNAME` record for `www`) — **leave your Google Workspace `MX` records untouched** so `sales@kenmorgan.ca` email keeps working uninterrupted.
4. Once DNS propagates, enable **Enforce HTTPS** in GitHub Pages settings.
