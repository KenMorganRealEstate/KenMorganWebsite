# Ken Morgan Real Estate Website (`https://kenmorgan.ca`)

Production repository for **Ken Morgan Real Estate** (Casora Realty Inc., Burlington, Ontario), hosted at \$0 on GitHub Pages with automated twice-daily CREA DDF&reg; MLS&reg; listing sync.

---

## Folder Map

```text
KenMorganWebsite/
├── .nojekyll                      # Serves static files directly without Jekyll processing
├── .gitignore                     # Keeps .env and local caches out of Git
├── .env.example                   # Template for optional local CREA DDF® testing
├── CNAME                          # Custom domain binding (kenmorgan.ca)
├── 404.html                       # Branded fallback catching legacy InCom URLs
├── robots.txt                     # Search engine crawl directives
├── sitemap.xml                    # Canonical https://kenmorgan.ca URL sitemap
├── README.md                      # This guide
├── STYLE_GUIDE.md                 # Brand design system & page rules
├── index.html                     # Flagship Homepage
├── .github/workflows/
│   └── sync-ddf.yml               # Twice-daily GitHub Actions CREA DDF® sync
├── scripts/
│   └── sync_ddf.py                # OAuth2 + OData sync script (11 Ontario markets)
├── assets/
│   ├── css/
│   │   └── brand.css              # Shared palette, animations, dividers, gallery styles
│   ├── data/
│   │   └── listings.json          # Auto-updated active MLS® inventory (JSON)
│   ├── js/
│   │   ├── tailwind-config.js     # Shared Tailwind fonts & brand colors
│   │   ├── site.js                # Icons, scroll reveals, mobile menu, scroll-to-top, year
│   │   └── listings.js            # Grid, Interactive Map, Detail View & Mortgage Calculator
│   └── images/
│       ├── logos/                 # Ken Morgan, CASORA & Powered by REALTOR.ca® badges
│       ├── communities/           # 16 Southern Ontario community photographs
│       └── shared/                # Shared photos (headshots, staging sliders, banners)
├── listings/                      # Main Nav: Live MLS® search, map & Private Area Alerts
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
├── terms/                         # CREA DDF® Terms of Use, Trademarks & Privacy Policy
└── past-sales/                    # Background Sold Showcases (omitted from top nav)
    └── burlington-corner-townhome/         # 18-1750 Creek Way Drive interactive showcase
```

---

## Automated CREA DDF&reg; Sync (GitHub Actions)

- Workflow: `.github/workflows/sync-ddf.yml` runs automatically every 12 hours (`17 11,23 * * *`) and supports manual runs via **Actions &rarr; Sync CREA DDF Listings &rarr; Run workflow**.
- Credentials (`CREA_CLIENT_ID` and `CREA_CLIENT_SECRET`) are stored strictly in **GitHub Repository Settings &rarr; Secrets and variables &rarr; Actions** and never committed to the repository.

---

## Custom Domain DNS Reference (`kenmorgan.ca`)

Keep your **Google Workspace `MX` and email `TXT` records untouched** so `sales@kenmorgan.ca` continues uninterrupted. Only update web routing records at your registrar:

| Type | Host / Name | Points To |
| :--- | :--- | :--- |
| `A` | `@` | `185.199.108.153` |
| `A` | `@` | `185.199.109.153` |
| `A` | `@` | `185.199.110.153` |
| `A` | `@` | `185.199.111.153` |
| `CNAME` | `www` | `kenmorganrealestate.github.io` |

Once DNS propagates, enable **Enforce HTTPS** in **Settings &rarr; Pages**.

---

## Everyday Workflow (Antigravity + GitHub Desktop)

1. Open **GitHub Desktop** and click **Pull origin** first (to pull any `listings.json` updates committed by GitHub Actions).
2. Edit files in `C:\Users\ME 2025\Documents\GitHub\KenMorganWebsite`.
3. Commit to `main` and click **Push origin**. GitHub Pages deploys within ~60 seconds.
