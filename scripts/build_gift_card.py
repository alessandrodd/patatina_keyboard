#!/usr/bin/env python3
"""Generate printable A6 PDF, A4 home-print PDF (with crop marks), and 300 DPI PNG Christmas QR gift card."""

from __future__ import annotations

from pathlib import Path
import cv2
import numpy as np
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "gift-card"
URL = "https://alessandrodd.github.io/patatina_keyboard/"


def build_qr_svg(url: str) -> str:
    params = cv2.QRCodeEncoder_Params()
    params.correction_level = cv2.QRCODE_ENCODER_CORRECT_LEVEL_Q
    encoder = cv2.QRCodeEncoder_create(params)
    matrix = encoder.encode(url)
    size = matrix.shape[0]
    quiet = 4
    total = size + quiet * 2

    # Build crisp vector SVG rects (using slightly overlapping 1.01 width to avoid hairline cracks in PDF viewers)
    rects = []
    for y in range(size):
        row = matrix[y]
        x = 0
        while x < size:
            if row[x] == 0:
                start = x
                while x < size and row[x] == 0:
                    x += 1
                run = x - start
                rects.append(
                    f'<rect x="{start + quiet}" y="{y + quiet}" width="{run + 0.02:.2f}" height="1.02" rx="0.12" />'
                )
            else:
                x += 1

    return (
        f'<svg class="qr-svg" viewBox="0 0 {total} {total}" xmlns="http://www.w3.org/2000/svg" '
        f'role="img" aria-label="QR code for {url}">'
        f'<rect width="{total}" height="{total}" fill="#FFFFFF" />'
        f'<g fill="#261C21">{"".join(rects)}</g>'
        f"</svg>"
    )


def build_card_html(qr_svg: str, mode: str) -> str:
    """mode = 'a6' (exact 105x148mm bleedless postcard) or 'a4' (A4 sheet with A6 card + crop marks)."""
    is_a4 = mode == "a4"
    page_css = "@page { size: A4 portrait; margin: 0; }" if is_a4 else "@page { size: 105mm 148mm; margin: 0; }"
    body_class = "is-a4" if is_a4 else "is-a6"

    return f"""<!doctype html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <title>Buon Natale, Patatina — Gift Card</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    href="https://fonts.googleapis.com/css2?family=Fredoka:wght@600;700&family=JetBrains+Mono:wght@600&family=Nunito:wght@600;700;800&display=swap"
    rel="stylesheet"
  />
  <style>
    {page_css}
    *, *::before, *::after {{ box-sizing: border-box; }}
    html, body {{
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      font-family: "Nunito", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }}
    body.is-a6 {{
      width: 105mm;
      height: 148mm;
      overflow: hidden;
    }}
    body.is-a4 {{
      width: 210mm;
      height: 297mm;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10mm;
    }}
    .print-helper {{
      display: none;
    }}
    body.is-a4 .print-helper {{
      display: block;
      font-size: 9pt;
      color: #8c7b82;
      font-weight: 600;
      text-align: center;
    }}
    .crop-stage {{
      position: relative;
      width: 105mm;
      height: 148mm;
    }}
    .crop-mark {{
      display: none;
    }}
    body.is-a4 .crop-mark {{
      display: block;
      position: absolute;
      pointer-events: none;
    }}
    /* Subtle cut marks 2mm outside the A6 card corners */
    .cm-tl-h {{ top: 0; left: -9mm; width: 6mm; height: 0.25mm; background: #b8a8af; }}
    .cm-tl-v {{ top: -9mm; left: 0; width: 0.25mm; height: 6mm; background: #b8a8af; }}
    .cm-tr-h {{ top: 0; right: -9mm; width: 6mm; height: 0.25mm; background: #b8a8af; }}
    .cm-tr-v {{ top: -9mm; right: 0; width: 0.25mm; height: 6mm; background: #b8a8af; }}
    .cm-bl-h {{ bottom: 0; left: -9mm; width: 6mm; height: 0.25mm; background: #b8a8af; }}
    .cm-bl-v {{ bottom: -9mm; left: 0; width: 0.25mm; height: 6mm; background: #b8a8af; }}
    .cm-br-h {{ bottom: 0; right: -9mm; width: 6mm; height: 0.25mm; background: #b8a8af; }}
    .cm-br-v {{ bottom: -9mm; right: 0; width: 0.25mm; height: 6mm; background: #b8a8af; }}

    .card {{
      width: 105mm;
      height: 148mm;
      background: linear-gradient(155deg, #fde3e9 0%, #fff4ea 52%, #e3f3eb 100%);
      padding: 6.5mm;
      position: relative;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }}
    .card::before {{
      content: "";
      position: absolute;
      inset: 0;
      background-image: radial-gradient(rgba(196, 70, 89, 0.11) 0.45mm, transparent 0.45mm);
      background-size: 5.5mm 5.5mm;
      pointer-events: none;
    }}
    .inner-sheet {{
      position: relative;
      z-index: 1;
      flex: 1;
      background: rgba(255, 255, 255, 0.92);
      border: 0.45mm solid #efd9d3;
      border-radius: 6.5mm;
      padding: 6mm 6.5mm 5.5mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      box-shadow: 0 2mm 8mm rgba(80, 44, 56, 0.07);
    }}
    .mascots {{
      width: 68mm;
      height: auto;
      margin-bottom: 2.5mm;
    }}
    h1 {{
      margin: 0 0 2.5mm;
      font-family: "Fredoka", "Nunito", sans-serif;
      font-size: 19pt;
      font-weight: 700;
      line-height: 1.15;
      color: #2b6852;
      letter-spacing: -0.01em;
    }}
    .message {{
      margin: 0 0 3.5mm;
      font-size: 9.2pt;
      line-height: 1.46;
      font-weight: 600;
      color: #4b3940;
      max-width: 78mm;
    }}
    .qr-box {{
      background: #ffffff;
      border: 0.45mm solid #ecd8d4;
      border-radius: 5mm;
      padding: 2.8mm 2.8mm 2.6mm;
      box-shadow: 0 1.5mm 5mm rgba(64, 38, 48, 0.06);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1.6mm;
    }}
    .qr-svg {{
      width: 45mm;
      height: 45mm;
      display: block;
    }}
    .qr-url {{
      font-family: "JetBrains Mono", monospace;
      font-size: 6.7pt;
      font-weight: 600;
      color: #6d5860;
      letter-spacing: -0.01em;
    }}
    .footer-row {{
      margin-top: auto;
      padding-top: 3mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1.8mm;
    }}
    .mini-keys {{
      display: flex;
      align-items: center;
      gap: 1.6mm;
    }}
    .mini-key {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 6.4mm;
      height: 5.8mm;
      padding: 0 1.6mm;
      border-radius: 1.5mm;
      background: #fbf2ec;
      border: 0.35mm solid #e5cec6;
      box-shadow: 0 0.7mm 0 #dec2b8;
      font-family: "JetBrains Mono", monospace;
      font-size: 6pt;
      font-weight: 600;
      color: #5c4850;
    }}
    .mini-key.is-accent {{
      background: #f8dce2;
      border-color: #eab8c3;
      box-shadow: 0 0.7mm 0 #e0a3b1;
      color: #a9324b;
    }}
    .footer-note {{
      font-size: 8.2pt;
      font-weight: 700;
      color: #7c5e68;
    }}
  </style>
</head>
<body class="{body_class}">
  <div class="print-helper">Print at 100% scale (no fit-to-page) on A4 paper or cardstock, then cut along the corner marks (A6 · 105 × 148 mm).</div>
  <div class="crop-stage">
    <span class="crop-mark cm-tl-h"></span><span class="crop-mark cm-tl-v"></span>
    <span class="crop-mark cm-tr-h"></span><span class="crop-mark cm-tr-v"></span>
    <span class="crop-mark cm-bl-h"></span><span class="crop-mark cm-bl-v"></span>
    <span class="crop-mark cm-br-h"></span><span class="crop-mark cm-br-v"></span>

    <div class="card">
      <div class="inner-sheet">
        <!-- Cute flat stylized Black Kitty (huge emerald eyes) + Heart + Dachshund + Calico Kitty -->
        <svg class="mascots" viewBox="0 0 284 74" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <ellipse cx="42" cy="64" rx="22" ry="3.5" fill="#E3C7C2" opacity="0.45" />
          <ellipse cx="155" cy="64" rx="48" ry="3.8" fill="#E3C7C2" opacity="0.45" />
          <ellipse cx="246" cy="64" rx="21" ry="3.5" fill="#E3C7C2" opacity="0.45" />

          <!-- Black Kitty with huge emerald green eyes -->
          <g transform="translate(8, 5)">
            <path d="M50 52 Q62 46 59 32" fill="none" stroke="#221F28" stroke-width="5.5" stroke-linecap="round" />
            <ellipse cx="32" cy="46" rx="18" ry="13" fill="#221F28" />
            <path d="M14 28 L17 8 L30 20 Z" fill="#221F28" />
            <path d="M50 28 L47 8 L34 20 Z" fill="#221F28" />
            <path d="M17.5 24 L19 13 L26.5 19.5 Z" fill="#F5A7B8" />
            <path d="M46.5 24 L45 13 L37.5 19.5 Z" fill="#F5A7B8" />
            <ellipse cx="32" cy="30" rx="19" ry="15.5" fill="#221F28" />
            <circle cx="24" cy="29.5" r="6.8" fill="#4ADE80" />
            <circle cx="40" cy="29.5" r="6.8" fill="#4ADE80" />
            <circle cx="24.5" cy="29.5" r="3.8" fill="#141218" />
            <circle cx="39.5" cy="29.5" r="3.8" fill="#141218" />
            <circle cx="22.4" cy="27.2" r="1.9" fill="#FFFFFF" />
            <circle cx="37.4" cy="27.2" r="1.9" fill="#FFFFFF" />
            <polygon points="32,37 29.8,34.6 34.2,34.6" fill="#F7A1B5" />
            <path d="M29.2 38 Q32 40.2 34.8 38" fill="none" stroke="#F7A1B5" stroke-width="1.5" stroke-linecap="round" />
          </g>

          <!-- Floating little heart -->
          <path d="M84 26 C84 22.5 88.5 21 90.5 24 C92.5 21 97 22.5 97 26 C97 31 90.5 35 90.5 35 C90.5 35 84 31 84 26 Z" fill="#E86A7D" />

          <!-- Dachshund (Bassotto) -->
          <g transform="translate(96, 7)">
            <path d="M16 40 Q7 33 9 23" fill="none" stroke="#7A4428" stroke-width="5.5" stroke-linecap="round" />
            <rect x="23" y="46" width="9" height="13" rx="4.5" fill="#63351D" />
            <rect x="34" y="47" width="9" height="12" rx="4.5" fill="#C9885B" />
            <rect x="66" y="46" width="9" height="13" rx="4.5" fill="#63351D" />
            <rect x="77" y="47" width="9" height="12" rx="4.5" fill="#C9885B" />
            <rect x="14" y="32" width="74" height="20" rx="10" fill="#7A4428" />
            <ellipse cx="83" cy="44" rx="8" ry="7" fill="#C9885B" />
            <rect x="76" y="30" width="13" height="7" rx="3.5" fill="#D95D6F" />
            <circle cx="86" cy="38" r="2.8" fill="#F6C85F" />
            <circle cx="89" cy="25" r="12" fill="#7A4428" />
            <ellipse cx="102.5" cy="28" rx="9.5" ry="6.8" fill="#7A4428" />
            <ellipse cx="102.5" cy="30" rx="6.8" ry="4.3" fill="#C9885B" />
            <ellipse cx="110.5" cy="26.5" rx="3.3" ry="2.6" fill="#231D20" />
            <circle cx="109.4" cy="25.5" r="0.9" fill="#FFFFFF" opacity="0.85" />
            <path d="M81 22 Q75 35 82 41 Q88 42 89 32 Q89 24 84 21 Z" fill="#5D311A" />
            <ellipse cx="95" cy="19.2" rx="2.5" ry="1.2" fill="#C9885B" />
            <circle cx="95" cy="23.5" r="3.4" fill="#231D20" />
            <circle cx="94" cy="22.4" r="1.2" fill="#FFFFFF" />
            <ellipse cx="100" cy="29" rx="2.4" ry="1.4" fill="#F5A6B4" opacity="0.7" />
          </g>

          <!-- Cream & Peach Calico Kitty -->
          <g transform="translate(220, 14)">
            <path d="M40 42 Q50 38 48 26" fill="none" stroke="#F0A57B" stroke-width="5" stroke-linecap="round" />
            <ellipse cx="26" cy="36" rx="16" ry="12" fill="#FDE9D2" />
            <ellipse cx="34" cy="33" rx="7" ry="6" fill="#F0A57B" />
            <path d="M11 22 L13 6 L24 16 Z" fill="#F0A57B" />
            <path d="M41 22 L39 6 L28 16 Z" fill="#FDE9D2" />
            <path d="M13.5 19 L14.8 10.5 L21 16 Z" fill="#F9B8C4" />
            <path d="M38.5 19 L37.2 10.5 L31 16 Z" fill="#F9B8C4" />
            <ellipse cx="26" cy="24" rx="16.5" ry="13.5" fill="#FDE9D2" />
            <path d="M12 19 Q17 11 25 11 Q23 19 15 22 Z" fill="#F0A57B" />
            <circle cx="19.5" cy="23.5" r="5.3" fill="#60A5FA" />
            <circle cx="32.5" cy="23.5" r="5.3" fill="#60A5FA" />
            <circle cx="19.8" cy="23.5" r="2.9" fill="#1E1B24" />
            <circle cx="32.2" cy="23.5" r="2.9" fill="#1E1B24" />
            <circle cx="18.2" cy="21.8" r="1.5" fill="#FFFFFF" />
            <circle cx="30.8" cy="21.8" r="1.5" fill="#FFFFFF" />
            <ellipse cx="13.5" cy="28" rx="2.6" ry="1.5" fill="#F7A8B8" opacity="0.7" />
            <ellipse cx="38.5" cy="28" rx="2.6" ry="1.5" fill="#F7A8B8" opacity="0.7" />
            <polygon points="26,29.3 24.2,27.3 27.8,27.3" fill="#EC8B9E" />
            <ellipse cx="20" cy="46" rx="4.5" ry="3" fill="#FFFFFF" />
            <ellipse cx="32" cy="46" rx="4.5" ry="3" fill="#FFFFFF" />
          </g>
        </svg>

        <h1>Buon Natale, Patatina</h1>
        <p class="message">
          Inquadra il QR qui sotto per scegliere i pezzi della tua tastiera meccanica.
          Quando hai deciso, mandami la lista su WhatsApp e poi la montiamo insieme.
        </p>

        <div class="qr-box">
          {qr_svg}
          <span class="qr-url">alessandrodd.github.io/patatina_keyboard</span>
        </div>

        <div class="footer-row">
          <div class="mini-keys" aria-hidden="true">
            <span class="mini-key">ESC</span>
            <span class="mini-key">C</span>
            <span class="mini-key">L</span>
            <span class="mini-key">I</span>
            <span class="mini-key">C</span>
            <span class="mini-key">K</span>
            <span class="mini-key is-accent">♥</span>
          </div>
          <div class="footer-note">Prenditi tutto il tempo che vuoi</div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>
"""


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    qr_svg = build_qr_svg(URL)

    a6_html = build_card_html(qr_svg, "a6")
    a4_html = build_card_html(qr_svg, "a4")

    a6_pdf = OUT_DIR / "christmas-gift-card-A6.pdf"
    a4_pdf = OUT_DIR / "christmas-gift-card-A4-print.pdf"
    png_path = OUT_DIR / "christmas-gift-card.png"

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # 1. Exact A6 vector PDF + 300 DPI PNG (105mm x 148mm @ 96dpi CSS = 397x559px; scale 3.125 ≈ 300dpi)
        ctx = browser.new_context(viewport={"width": 397, "height": 559}, device_scale_factor=3.125)
        page = ctx.new_page()
        page.set_content(a6_html, wait_until="networkidle")
        page.evaluate("document.fonts && document.fonts.ready")
        page.screenshot(path=str(png_path), full_page=False)
        page.pdf(path=str(a6_pdf), width="105mm", height="148mm", print_background=True, margin={"top": "0", "right": "0", "bottom": "0", "left": "0"})
        ctx.close()

        # 2. A4 home-print vector PDF (centered A6 with corner cut marks)
        ctx2 = browser.new_context(viewport={"width": 794, "height": 1123})
        page2 = ctx2.new_page()
        page2.set_content(a4_html, wait_until="networkidle")
        page2.evaluate("document.fonts && document.fonts.ready")
        page2.pdf(path=str(a4_pdf), format="A4", print_background=True, margin={"top": "0", "right": "0", "bottom": "0", "left": "0"})
        ctx2.close()

        browser.close()

    # 3. Verify the rendered PNG QR code ACTUALLY scans cleanly to the exact URL!
    img = cv2.imread(str(png_path))
    assert img is not None, "Failed to read rendered PNG"
    det = cv2.QRCodeDetector()
    decoded, points, _ = det.detectAndDecode(img)
    assert decoded == URL, f"QR verification failed! Got {decoded!r}, expected {URL!r}"

    print(f"Generated & verified QR gift card ({img.shape[1]}x{img.shape[0]}px):")
    print(f"  - {a6_pdf} ({a6_pdf.stat().st_size // 1024} KB)")
    print(f"  - {a4_pdf} ({a4_pdf.stat().st_size // 1024} KB)")
    print(f"  - {png_path} ({png_path.stat().st_size // 1024} KB)")
    print(f"  - QR decoded verbatim: {decoded}")


if __name__ == "__main__":
    main()
