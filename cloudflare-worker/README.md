# All-of-Canada Live MLS&reg; Map Worker (Free Tier)

This Cloudflare Worker securely keeps your **CREA DDF&reg;** credentials off the public web and answers live bounding-box & city searches anywhere in Canada directly for `https://kenmorgan.ca/listings/`.

## 2-Minute Setup (Zero Terminal Needed)

1. In your **Cloudflare Dashboard**, go to **Workers & Pages** &rarr; **Create** &rarr; **Create Worker**.
2. Name it `kenmorgan-ddf-canada` and click **Deploy**.
3. Click **Edit code**, replace the sample code with the full contents of `worker.js`, and click **Deploy**.
4. Go back to the Worker's **Settings** &rarr; **Variables and Secrets** &rarr; **Add** and add two **encrypted Secrets** (type: **Secret**, NOT Plaintext):
   - `CREA_CLIENT_ID` &rarr; your CREA DDF&reg; Username
   - `CREA_CLIENT_SECRET` &rarr; your CREA DDF&reg; Password
5. Copy your Worker URL (looks like `https://kenmorgan-ddf-canada.<your-subdomain>.workers.dev`) and test `<url>/health` in a browser — it should show `{"ok":true,"service":"kenmorgan-ddf-canada","configured":true}`.
6. Paste that Worker URL into chat so Antigravity can wire the **"Explore All of Canada"** live map mode directly into `listings/index.html` and `assets/js/listings.js`!

> **Note:** Your domain DNS for `kenmorgan.ca` stays untouched at Network Solutions — we only use the free `*.workers.dev` endpoint!
