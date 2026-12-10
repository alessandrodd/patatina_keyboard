# Build Your Dream Keyboard — Christmas Gift Workshop 🎄⌨️

A static GitHub Pages web app where she can design her own custom mechanical keyboard from real, in-stock European & German keyboard shops — complete with a live interactive 2D keyboard preview (ISO-DE & ANSI), Web Audio switch sound preview, real product color palettes, hidden prices (with a configurable budget cap), and a one-click pre-filled WhatsApp export.

## Features

- **Real EU & Germany Catalog (1,000+ in-stock parts across 14 active shops):** KEYGEM (DE), MonacoKeys (DE), Keychron Germany (DE), CandyKeys (DE), Oblotzky Industries (DE), Nyfter (DE), Keyoo Keyboards (DE), Akko EU, MonsGeek EU, Eloquent Clicks (ES), Coffeekeys (IT), Delta Key Co (FR), splitkb.com (NL), and 42.keebs (CZ).
- **Zero Prices Shown (Gift Mode):** Budget caps are applied during catalog enrichment (`scraper/config.py`), and all prices are completely stripped from `data/catalog.json`. Direct shop links are included in the WhatsApp message she sends you so ordering is effortless.
- **True ISO-DE & ANSI Support:** Live 2D preview renders the authentic L-shaped ISO Enter key, split Left Shift + `<>|`, and German QWERTZ legends (`Ä Ö Ü ß`) vs ANSI horizontal Enter and QWERTY legends, and auto-filters compatible boards and keycaps.
- **Full Customizer:** Barebone & DIY kits, sandwich-mount & frosted translucent/acrylic cases, high-profile aluminum boards, switches (Linear / Tactile / Silent / Clicky), keycap sets (including cute cat, bear, pastel, botanical, and cozy themes), single artisan Esc keycaps, plus deskmats, coiled cables, wrist rests, and stabilizers.
- **Interactive Typing & Switch Sound Engine:** Click keys on the preview or type in the test bar to hear synthesized creamy, thocky, clacky, tactile, silent, or clicky switch acoustics.
- **Pre-Filled WhatsApp Export:** Tapping **"I'm Done"** opens a summary modal with a **"Send My Build on WhatsApp"** button (`https://wa.me/?text=...`) that lets her choose any contact and send her complete build with variants and shop links.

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

1. Adjust `BUDGET_CAPS_EUR` in `scraper/config.py`.
2. Re-run the scraper & enricher:

```bash
python3 scraper/scrape_eu_stores.py
python3 scraper/enrich_catalog.py --extract-colors
python3 scripts/verify_catalog.py          # prices, layouts, add-on/foreign variants, legend contrast
node scripts/check_geometry.mjs            # key overlaps / row alignment for all 6 form factors x ISO-DE & ANSI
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
