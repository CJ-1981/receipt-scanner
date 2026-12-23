(function (root) {
  "use strict";

  // Ported from config.py (+ common German banks)
  const KNOWN_VENDORS = [
    "edeka", "rewe", "aldi", "lidl", "kaufland", "netto", "penny",
    "dm", "rossmann", "mueller", "tedox", "bauhaus", "hornbach",
    "ikea", "amazon", "thalia", "mcdonalds", "burger king",
    "shell", "aral", "esso", "tankstelle", "apotheke",
    "saturn", "mediamarkt", "zara", "h&m", "c&a", "decathlon",
    "starbucks", "subway", "kfc", "obst", "backerei", "backhaus",
    "metzger", "fritz-kola", "hol ab", "lieferando", "uber eats",
    "commerzbank", "sparkasse", "volksbank", "deutsche bank", "postbank",
  ].sort((a, b) => b.length - a.length);

  // Ported from pipeline.py (+ allow OCR whitespace around separators like "30.07. 2007")
  const DATE_PATTERNS = [
    /(\d{2})\s*[./\-]\s*(\d{2})\s*[./\-]\s*(\d{4})/g,
    /(\d{2})\s*[./\-]\s*(\d{2})\s*[./\-]\s*(\d{2})/g,
  ];

  // Supports optional ":", "€", "EUR", and extra whitespace (e.g. "Summe:   EUR   30,50")
  const TOTAL_PATTERNS = [
    /(?:GESAMT|SUMME|BETRAG|TOTAL|Endbetrag)\s*:?\s*(?:€|EUR)?\s*(\d+[,.]\d{2})/i,
    /(?:zu\s+zahlen|Bar)\s*:?\s*(?:€|EUR)?\s*(\d+[,.]\d{2})/i,
  ];

  function extractDate(text) {
    if (!text) return null;
    for (const pat of DATE_PATTERNS) {
      pat.lastIndex = 0;
      let m;
      while ((m = pat.exec(text)) !== null) {
        const day = Number(m[1]);
        const month = Number(m[2]);
        let year = m[3];
        if (year.length === 2) year = "20" + year;
        const y = Number(year);
        const dt = new Date(y, month - 1, day);
        if (
          dt.getFullYear() === y &&
          dt.getMonth() === month - 1 &&
          dt.getDate() === day
        ) {
          return `${year}-${m[2]}-${m[1]}`;
        }
      }
    }
    return null;
  }

  function _cleanVendorLine(line) {
    let cleaned = line
      .replace(/[^a-zA-ZäöüßÄÖÜ0-9\s&.\-]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    // Strip short noisy OCR prefixes like "aa Einzahlungsquittung"
    cleaned = cleaned.replace(/^(?:[a-z]{1,2}\s+)+(?=[A-ZÄÖÜ])/, "").trim();
    return cleaned;
  }

  function extractVendor(text) {
    if (!text) return "Receipt";
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const lower = text.toLowerCase();

    for (const vendor of KNOWN_VENDORS) {
      if (lower.includes(vendor)) {
        for (const line of lines.slice(0, 5)) {
          if (line.toLowerCase().includes(vendor)) {
            const cleaned = _cleanVendorLine(line);
            if (cleaned) return cleaned.slice(0, 30);
          }
        }
        return vendor.charAt(0).toUpperCase() + vendor.slice(1);
      }
    }

    for (const line of lines) {
      const cleaned = _cleanVendorLine(line);
      if (cleaned.length >= 3) return cleaned.slice(0, 30);
    }
    return "Receipt";
  }

  function extractTotal(text) {
    if (!text) return null;
    for (const pat of TOTAL_PATTERNS) {
      const m = text.match(pat);
      if (m) return m[1].replace(",", ".");
    }
    return null;
  }

  function sanitizeFilename(name) {
    return name.replace(/[<>:"/\\|?*]/g, "_");
  }

  function generateFilename(date, vendor, total, pattern, index, todayStr) {
    const datePart = date || todayStr;
    const vendorPart = vendor.slice(0, 20).replace(/\s+/g, "_");
    const totalPart = total
      ? `${total}EUR`
      : `Re${String(index).padStart(3, "0")}`;
    const name = pattern
      .replaceAll("{date}", datePart)
      .replaceAll("{vendor}", vendorPart)
      .replaceAll("{total}", totalPart);
    return sanitizeFilename(name) + ".pdf";
  }

  const api = {
    KNOWN_VENDORS,
    extractDate,
    extractVendor,
    extractTotal,
    sanitizeFilename,
    generateFilename,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.ReceiptParser = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
