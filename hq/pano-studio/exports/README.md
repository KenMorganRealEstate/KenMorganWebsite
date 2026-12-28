# Private Export Staging Folder (`hq/pano-studio/exports/`)

Drop your exported client-facing `index.html` tours inside subfolders here while you preview and polish them — **so they never overwrite the studio's own `hq/pano-studio/index.html`!**

### Folder Structure Example
```
hq/pano-studio/exports/
  sample-waterdown-tour/
    index.html       <-- exported from Studio (Mini-Map forced OFF!)
    room-01.jpg      <-- your 360° images next to index.html
    room-02.jpg
```

### Privacy & Publishing
- Everything inside `hq/` is excluded from `sitemap.xml` and `scripts/build_search_index.py`.
- When a tour is finished and approved for a live listing, simply **copy** its `<tour-name>/` folder out of `hq/pano-studio/exports/` to the listing microsite (e.g., `past-sales/<listing>/tour/`).
