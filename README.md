# Build Your Dream Keyboard — Christmas Gift Workshop 🎄⌨️

A static GitHub Pages workshop for putting together a mechanical keyboard gift. Controls are in English. The personal greeting and WhatsApp message are in Italian.

## Features

- The catalog includes EU, German and Italian shops and YUNZII. Availability comes from a saved snapshot. Check the shop for current stock, quantities and shipping.
- ANSI US QWERTY is the default. ISO-IT uses Italian legends, AltGr, a short left Shift and an L-shaped Enter. A generic ISO keycap set may fit physically without providing Italian legends.
- Choose a board, switches, keycaps and optional extras. The preview approximates six board sizes, colours and switch sounds. Check the exact switch family, hot-swap support and key sizes before ordering.
- Category caps in `scraper/config.py` filter individual items. The workshop does not calculate or enforce a combined total. The public catalog omits prices.
- **I'm Done** prepares an Italian message for any WhatsApp contact with shop links and selected options. **Copy Text** keeps the full message for long builds. **Copy Build Link** shares the parts and layout without the personal note.

## Local Preview

```bash
cd /home/ubuntu/repos/christmas_keyboard
python3 -m http.server 4175
```

Then open `http://localhost:4175`.

## Personalize the Gift

Edit [`config.json`](config.json):
- `recipientName`: optionally add her name to the welcome greeting.
- `welcomeTitle` / `welcomeMessage`: customize the Christmas note shown when she opens the page.
- `whatsappPhone`: leave empty (`""`) so WhatsApp lets her pick any contact, or enter digits with country code (e.g. `"491701234567"`) to open directly to your chat.

## Refresh EU/DE Catalog or Adjust Budget Caps

For an offline refresh with an existing local cache, run `python3 scraper/enrich_catalog.py` followed by `python3 scripts/verify_catalog.py`.

1. Adjust `BUDGET_CAPS_EUR` in `scraper/config.py` if needed.
2. Re-run the scraper & enricher:

```bash
python3 scraper/scrape_eu_stores.py
python3 scraper/enrich_catalog.py --extract-colors
python3 scripts/verify_catalog.py          # prices, layouts, add-on/foreign variants, legend contrast
node scripts/check_geometry.mjs            # key overlaps / row alignment for all 6 form factors x ISO-IT & ANSI
```

## Deploy to GitHub Pages

This repo publishes directly from the root folder (`.nojekyll` is included, no build step required):

```bash
git init
git add .
git commit -m "Initial custom mechanical keyboard Christmas gift app"
# Create a GitHub repo and push:
git remote add origin git@github.com:<your-user>/<repo-name>.git
git push -u origin main
```

Then in GitHub: **Settings → Pages → Deploy from a branch → `main` / `/ (root)`**.
