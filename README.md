# Receipt Scanner → PDF

Convert receipt photos into compact, named PDFs for your Finanzamt records — either in your **browser (zero install, 100% private)** or as a **Qt6 desktop app**.

## Live Web App (`v1.2.0`)

**https://cj-1981.github.io/receipt-scanner/**

- **100% client-side** — OCR runs in-browser via Tesseract.js (`deu+eng`); receipts never leave your device
- **Format support** — JPG, PNG, WEBP, **HEIC / HEIF** (native on Safari/iOS, lazy `heic2any` fallback on Chrome/Firefox), BMP, TIFF
- **Interactive Crop & Rotate** — drag corners to resize, drag inside to move, draw a new box, **Auto Crop** (enabled by default), `-15°..+15°` fine angle slider, `↺ 90°` / `↻ 90°` buttons
- **Multi-file Gallery Review** — thumbnail strip with `← Prev` / `Next →` navigation
- **Compact 2-Column Settings** — quality segmented control (`Low` default / `Medium` / `Best`), Color / Grayscale / **Black & White** (default), and collapsible **Advanced** section for Target DPI / JPEG quality sliders
- **Currency & Locale Settings** — **Default currency** (`EUR`, `USD`, `CHF`, `GBP`) and **Decimal format** (`Auto` browser locale, `Comma`, `Dot`) dropdowns
- **Inline Rename, Remove & Auto-Scroll** — edit generated PDF filenames or remove individual PDFs before downloading; auto-scrolls to results when done
- **Day / Night Theme** — respects OS preference with manual toggle persisted in `localStorage`
- **Smart Naming** — `PSM 3 → PSM 6` OCR fallback, German/EU/US date & total parsing (`EUR`, `€`, `CHF`, `USD`, `£`, 1–2 decimals, thousands separators, ignores `Zwischensumme`/`SUBTOTAL`)
- **Abort Conversion** — cancel mid-batch while keeping already generated PDFs
- **OS-Aware Keyboard Shortcuts** — inline badges (`⌘↵` on Apple / `Ctrl+↵` elsewhere); `O` Open, `C` Crop, `⌘/Ctrl+Enter` Convert · In Crop modal: `←/→` Prev/Next, `[/]` ±90°, `A` Auto Crop, `R` Reset, `Enter` Apply, `Esc` Close
- **iOS PWA Support** — add to Home Screen from Safari with PNG app icons (`180×180`, `512×512`) and standalone mode

### Screenshots

| Desktop App (Qt6) | Web App (`v1.2.0`) |
|---|---|
| ![Receipt Scanner Desktop UI](docs/screenshot.png) | ![Receipt Scanner Web UI](docs/web-screenshot.png) |

---

## Desktop App (Qt6)

## Features

- **Drag & drop** — drop individual images or entire folders
- **OCR text extraction** — recognizes date, vendor name, and total amount from receipt text
- **Smart filename generation** — e.g. `2024-08-15_Edeka_42.37EUR.pdf`
- **PDF output modes** — one PDF per receipt or all combined into one
- **Compression controls** — DPI, JPEG quality, color/grayscale/black & white
- **Two OCR engines** — Tesseract (local, free) or Google Cloud Vision (higher accuracy)
- **Settings persistence** — all preferences saved between sessions
- **Background processing** — UI stays responsive during conversion

## Screenshot

![Receipt Scanner UI](docs/screenshot.png)

## Requirements

- Python 3.10+
- Tesseract OCR (optional, for local OCR): `brew install tesseract tesseract-lang`
- Google Cloud Vision API key (optional, for cloud OCR)

## Setup

```bash
cd receipt-scanner

# Create virtual environment and install dependencies
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### Tesseract (optional — for free local OCR)

```bash
# macOS
brew install tesseract tesseract-lang

# Ubuntu/Debian
sudo apt install tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng
```

## Usage

```bash
cd receipt-scanner
source .venv/bin/activate
python main.py
```

1. **Add receipt images** — drag & drop onto the left panel, or click *Add Files* / *Add Folder*
2. **Configure settings** on the right panel
3. Click **▶ Start Conversion**
4. PDFs appear in the output directory

### Configuration Options

| Setting | Values | Default |
|---|---|---|
| PDF mode | Individual / Combined | Individual |
| Color mode | Color / Grayscale / Black & White | Grayscale |
| OCR engine | None / Tesseract / Google Vision | Tesseract |
| DPI | 72–600 | 200 |
| JPEG quality | 10–100 (higher = less compression) | 50 |
| Filename pattern | `{date}`, `{vendor}`, `{total}` placeholders | `{date}_{vendor}_{total}` |

### Filename Placeholders

- `{date}` — extracted receipt date (`YYYY-MM-DD`), or today's date
- `{vendor}` — recognized shop name (e.g. `Edeka`, `REWE`)
- `{total}` — extracted total amount + `EUR`

If extraction fails, fallback values are used so you always get a valid filename.

### Known Vendors

The app recognizes 40+ German retailers including Edeka, REWE, Aldi, Lidl, dm, Rossmann, IKEA, Amazon, Shell, Aral, McDonald's, Starbucks, Saturn, and more. You can extend the list in `config.py`.

## Project Structure

```
receipt-scanner/
  .venv/                  Virtual environment
  input/                  Default drop location for receipt photos
  output/                 Generated PDFs land here
  config.py               Enums, vendor list, config persistence
  pipeline.py             OCR, text extraction, image compression, PDF generation
  ui_main.py              Qt6 GUI — drop zone, config panel, progress
  main.py                 Entry point
  requirements.txt        Python dependencies
  receipt_scanner_config.json  Auto-generated settings (after first run)
```

## License

MIT
