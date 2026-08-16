# Receipt Scanner → PDF

A Qt6 desktop app that converts receipt photos into compact, named PDFs for your Finanzamt records. Drop images in, configure your preferences, and get neatly organized receipts — extracted metadata like date, vendor, and total are used to generate filenames automatically.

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

```
┌──────────────────────────────────────────────────────────────┐
│  Receipt Scanner → PDF                                       │
├──────────────────┬───────────────────────────────────────────┤
│  📷 Drop zone    │  Configuration                           │
│  [Add Files]      │  PDF mode:  (·) Individual  ( ) Combined│
│  [Add Folder]      │  Color mode: [Grayscale         ▾]    │
│  [Clear]           │  OCR engine: [Tesseract          ▾]    │
│                   │  API key:   [•••••••••••••]              │
│  🖼️ receipt1.jpg │  DPI:       [200    ]                   │
│  🖼️ receipt2.jpg │  Quality:   ────●──── 50                │
│  🖼️ receipt3.png │  Filename:  [{date}_{vendor}_{total}  ] │
│                   │  Output:    [./output/        ] [Browse] │
│  3 image(s)       │                                          │
│                   │  [▶ Start Conversion]  [Cancel]           │
│                   │  [===============>           ] 60%       │
│                   │  Log: ✓ receipt1.jpg → 2024-08-15...      │
│                   │  Results:                                 │
│                   │  📄 2024-08-15_Edeka_42.37EUR.pdf (128KB)│
└──────────────────┴───────────────────────────────────────────┘
```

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
