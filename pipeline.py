"""Core processing pipeline: OCR, data extraction, PDF generation."""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Optional

import cv2
import img2pdf
import numpy as np
from PIL import Image

from config import KNOWN_VENDORS, ColorMode, OCREngine, ProcessingConfig

SUPPORTED_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".tiff", ".tif", ".bmp", ".webp",
}

# ── Result container ──────────────────────────────────────────────

@dataclass
class ReceiptResult:
    source_path: Path
    compressed_image: bytes   # JPEG / PNG bytes ready for img2pdf
    width: int
    height: int
    filename: str              # proposed PDF filename
    date: Optional[str]
    vendor: str
    total: Optional[str]
    raw_text: str
    error: Optional[str] = None

    @property
    def success(self) -> bool:
        return self.error is None


# ── File collection ──────────────────────────────────────────────────

def collect_images(paths: list[Path]) -> list[Path]:
    """Gather image files from a mix of files and directories."""
    images: list[Path] = []
    for p in paths:
        if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS:
            images.append(p)
        elif p.is_dir():
            images.extend(
                sorted(
                    f
                    for f in p.iterdir()
                    if f.is_file() and f.suffix.lower() in SUPPORTED_EXTENSIONS
                )
            )
    return sorted(set(images))


# ── Image preprocessing ────────────────────────────────────────────

def deskew(image: np.ndarray) -> np.ndarray:
    """Rotate image so text lines are horizontal."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    thresh = cv2.threshold(
        gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU
    )[1]
    coords = np.column_stack(np.where(thresh > 0))
    if len(coords) < 100:
        return image
    angle = cv2.minAreaRect(coords)[-1]
    if angle < -45:
        angle = -(90 + angle)
    else:
        angle = -angle
    if abs(angle) < 0.5:
        return image
    h, w = image.shape[:2]
    center = (w // 2, h // 2)
    M = cv2.getRotationMatrix2D(center, angle, 1.0)
    return cv2.warpAffine(
        image, M, (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REPLICATE,
    )


def _preprocess_for_ocr(image: np.ndarray) -> np.ndarray:
    """Denoise + adaptive threshold for better OCR."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    gray = cv2.fastNlMeansDenoising(gray, h=10)
    return cv2.adaptiveThreshold(
        gray, 255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY, 31, 10,
    )


# ── OCR backends ────────────────────────────────────────────────────

def _ocr_tesseract(image: np.ndarray) -> str:
    import pytesseract

    processed = _preprocess_for_ocr(image)
    return pytesseract.image_to_string(
        processed, lang="deu+eng", config="--psm 6"
    )


def _ocr_google_vision(image: np.ndarray, api_key: str) -> str:
    import base64
    import requests

    _, encoded = cv2.imencode(".jpg", image)
    content = base64.b64encode(encoded.tobytes()).decode()
    resp = requests.post(
        f"https://vision.googleapis.com/v1/images:annotate?key={api_key}",
        json={
            "requests": [
                {
                    "image": {"content": content},
                    "features": [{"type": "TEXT_DETECTION"}],
                }
            ]
        },
        timeout=30,
    )
    resp.raise_for_status()
    annotations = resp.json()["responses"][0].get("textAnnotations", [])
    return annotations[0]["description"] if annotations else ""


def run_ocr(image: np.ndarray, config: ProcessingConfig) -> str:
    """Dispatch to the selected OCR engine."""
    if config.ocr_engine == OCREngine.TESSERACT:
        return _ocr_tesseract(image)
    if (
        config.ocr_engine == OCREngine.GOOGLE_VISION
        and config.google_api_key
    ):
        return _ocr_google_vision(image, config.google_api_key)
    return ""


# ── Information extraction ──────────────────────────────────────────

_DATE_PATTERNS = [
    r"(\d{2})[./\-](\d{2})[./\-](\d{4})",
    r"(\d{2})[./\-](\d{2})[./\-](\d{2})",
]

_TOTAL_PATTERNS = [
    r"(?:GESAMT|SUMME|BETRAG|TOTAL|Endbetrag)\s*[:€]?\s*(\d+[,\.]\d{2})",
    r"(?:zu\s+zahlen|Bar)\s*[:€]?\s*(\d+[,\.]\d{2})",
]


def extract_date(text: str) -> Optional[str]:
    for pat in _DATE_PATTERNS:
        for m in re.finditer(pat, text):
            day, month, year = m.groups()
            if len(year) == 2:
                year = "20" + year
            try:
                datetime.strptime(f"{day}.{month}.{year}", "%d.%m.%Y")
                return f"{year}-{month}-{day}"
            except ValueError:
                continue
    return None


def extract_vendor(text: str) -> str:
    lines = [l.strip() for l in text.strip().splitlines() if l.strip()]
    lower = text.lower()

    # Try known vendor names first (longest match first)
    for vendor in sorted(KNOWN_VENDORS, key=len, reverse=True):
        if vendor in lower:
            for line in lines[:5]:
                if vendor in line.lower():
                    cleaned = re.sub(
                        r"[^a-zA-ZäöüßÄÖÜ0-9\s&.\-]", "", line
                    ).strip()
                    if cleaned:
                        return cleaned[:30]
            return vendor.title()

    # Fallback: first line of text is usually the shop name
    if lines:
        cleaned = re.sub(
            r"[^a-zA-ZäöüßÄÖÜ0-9\s&.\-]", "", lines[0]
        ).strip()
        return cleaned[:30] if cleaned else "Receipt"
    return "Receipt"


def extract_total(text: str) -> Optional[str]:
    for pat in _TOTAL_PATTERNS:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            return m.group(1).replace(",", ".")
    return None


# ── Filename generation ─────────────────────────────────────────────

def sanitize_filename(name: str) -> str:
    """Replace characters illegal in filenames."""
    return re.sub(r'[<>:"/\\|?*]', "_", name)


def generate_filename(
    date: Optional[str],
    vendor: str,
    total: Optional[str],
    pattern: str,
    index: int,
) -> str:
    date_part = date or datetime.now().strftime("%Y-%m-%d")
    vendor_part = re.sub(r"\s+", "_", vendor[:20])
    total_part = f"{total}EUR" if total else f"Re{index:03d}"
    name = (
        pattern.replace("{date}", date_part)
        .replace("{vendor}", vendor_part)
        .replace("{total}", total_part)
    )
    return sanitize_filename(name) + ".pdf"


# ── Image compression ─────────────────────────────────────────────

def compress_image(
    image: np.ndarray, config: ProcessingConfig
) -> tuple[bytes, int, int]:
    """
    Apply color-mode conversion and JPEG/PNG compression.
    Returns (compressed_bytes, width, height).
    """
    pil_img = Image.fromarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))

    if config.color_mode == ColorMode.GRAYSCALE:
        pil_img = pil_img.convert("L")
    elif config.color_mode == ColorMode.BLACK_AND_WHITE:
        pil_img = pil_img.convert("L").point(
            lambda x: 0 if x < 128 else 255, "1"
        )

    buf = io.BytesIO()
    if config.color_mode == ColorMode.BLACK_AND_WHITE:
        pil_img.save(buf, format="PNG", dpi=(config.dpi, config.dpi))
    else:
        pil_img.save(
            buf,
            format="JPEG",
            quality=config.jpeg_quality,
            dpi=(config.dpi, config.dpi),
        )
    return buf.getvalue(), pil_img.width, pil_img.height


# ── PDF generation ─────────────────────────────────────────────────

def images_to_pdf(
    data_list: list[tuple[bytes, int, int]],
) -> bytes:
    """Build a single PDF (single or multi-page) from compressed images."""
    layouts: list = []
    images: list[bytes] = []
    for data, w, h in data_list:
        images.append(data)
        layouts.append(img2pdf.get_layout(w, h, imagesize=(w, h)))
    return img2pdf.convert(images, layout_fun=layouts)


# ── Single-receipt processing ────────────────────────────────────────

def process_single(
    image_path: Path, config: ProcessingConfig, index: int
) -> ReceiptResult:
    """Full pipeline for one image → ReceiptResult."""
    try:
        raw = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
        if raw is None:
            return ReceiptResult(
                source_path=image_path,
                compressed_image=b"",
                width=0, height=0,
                filename="",
                date=None, vendor="Error", total=None,
                raw_text="",
                error=f"Cannot read image: {image_path}",
            )

        straight = deskew(raw)
        raw_text = run_ocr(straight, config)

        date = extract_date(raw_text) if raw_text else None
        vendor = extract_vendor(raw_text) if raw_text else "Receipt"
        total = extract_total(raw_text) if raw_text else None

        compressed, w, h = compress_image(straight, config)
        filename = generate_filename(
            date, vendor, total, config.filename_pattern, index
        )

        return ReceiptResult(
            source_path=image_path,
            compressed_image=compressed,
            width=w, height=h,
            filename=filename,
            date=date, vendor=vendor, total=total,
            raw_text=raw_text,
        )

    except Exception as exc:
        return ReceiptResult(
            source_path=image_path,
            compressed_image=b"",
            width=0, height=0,
            filename="",
            date=None, vendor="Error", total=None,
            raw_text="",
            error=str(exc),
        )
