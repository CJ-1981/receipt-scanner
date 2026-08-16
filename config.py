"""Application configuration — enums, defaults, persistence."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path

try:
    import yaml

    _HAS_YAML = True
except ImportError:
    _HAS_YAML = False


# ── Enums ───────────────────────────────────────────────────────────

class ColorMode(Enum):
    COLOR = "color"
    GRAYSCALE = "grayscale"
    BLACK_AND_WHITE = "black_and_white"


class PDFMode(Enum):
    INDIVIDUAL = "individual"
    COMBINED = "combined"


class OCREngine(Enum):
    NONE = "none"
    TESSERACT = "tesseract"
    GOOGLE_VISION = "google_vision"


# ── Known German retailers for vendor matching ──────────────────────

KNOWN_VENDORS = {
    "edeka", "rewe", "aldi", "lidl", "kaufland", "netto", "penny",
    "dm", "rossmann", "mueller", "tedox", "bauhaus", "hornbach",
    "ikea", "amazon", "thalia", "mcdonalds", "burger king",
    "shell", "aral", "esso", "tankstelle", "apotheke",
    "saturn", "mediamarkt", "zara", "h&m", "c&a", "decathlon",
    "starbucks", "subway", "kfc", "obst", "backerei", "backhaus",
    "metzger", "fritz-kola", "hol ab", "lieferando", "uber eats",
}


# ── Paths ───────────────────────────────────────────────────────────

_PROJECT_ROOT = Path(__file__).resolve().parent
DEFAULT_OUTPUT_DIR = _PROJECT_ROOT / "output"
CONFIG_FILE = _PROJECT_ROOT / "receipt_scanner_config.json"


# ── Config dataclass ────────────────────────────────────────────────

@dataclass
class ProcessingConfig:
    color_mode: ColorMode = ColorMode.GRAYSCALE
    pdf_mode: PDFMode = PDFMode.INDIVIDUAL
    ocr_engine: OCREngine = OCREngine.TESSERACT
    dpi: int = 200
    jpeg_quality: int = 50
    filename_pattern: str = "{date}_{vendor}_{total}"
    google_api_key: str = ""
    output_dir: Path = field(default_factory=lambda: DEFAULT_OUTPUT_DIR)

    # -- serialization --

    def to_dict(self) -> dict:
        return {
            "color_mode": self.color_mode.value,
            "pdf_mode": self.pdf_mode.value,
            "ocr_engine": self.ocr_engine.value,
            "dpi": self.dpi,
            "jpeg_quality": self.jpeg_quality,
            "filename_pattern": self.filename_pattern,
            "google_api_key": self.google_api_key,
            "output_dir": str(self.output_dir),
        }

    def save(self):
        data = self.to_dict()
        if _HAS_YAML:
            CONFIG_FILE.write_text(yaml.dump(data, default_flow_style=False))
        else:
            CONFIG_FILE.write_text(json.dumps(data, indent=2))

    @classmethod
    def from_dict(cls, data: dict) -> ProcessingConfig:
        return cls(
            color_mode=ColorMode(data.get("color_mode", "grayscale")),
            pdf_mode=PDFMode(data.get("pdf_mode", "individual")),
            ocr_engine=OCREngine(data.get("ocr_engine", "tesseract")),
            dpi=data.get("dpi", 200),
            jpeg_quality=data.get("jpeg_quality", 50),
            filename_pattern=data.get(
                "filename_pattern", "{date}_{vendor}_{total}"
            ),
            google_api_key=data.get("google_api_key", ""),
            output_dir=Path(data.get("output_dir", str(DEFAULT_OUTPUT_DIR))),
        )

    @classmethod
    def load(cls) -> ProcessingConfig:
        if CONFIG_FILE.exists():
            try:
                text = CONFIG_FILE.read_text()
                if _HAS_YAML and CONFIG_FILE.suffix in {".yaml", ".yml"}:
                    data = yaml.safe_load(text)
                else:
                    data = json.loads(text)
                if isinstance(data, dict):
                    return cls.from_dict(data)
            except Exception:
                pass
        return cls()
