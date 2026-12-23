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

  // Supports ISO YYYY-MM-DD, DD.MM.YYYY, DD/MM/YYYY, DD-MM-YY (+ OCR space after separator)
  const DATE_PATTERNS = [
    /(?<!\d)(\d{4})[./\-](\d{2})[./\-](\d{2})(?!\d)/g,
    /(?<!\d)(\d{2})\s*[./\-]\s*(\d{2})\s*[./\-]\s*(\d{4})(?!\d)/g,
    /(?<!\d)(\d{2})\s*[./\-]\s*(\d{2})\s*[./\-]\s*(\d{2})(?!\d)/g,
  ];

  // Word boundaries exclude "Zwischensumme" / "SUBTOTAL"; supports thousands separators and 1-2 decimals (e.g. "Total 16.5")
  const TOTAL_PATTERNS = [
    /\b(?:GESAMT|SUMME|BETRAG|TOTAL|Endbetrag)\s*:?\s*(?:€|EUR|CHF|Fr\.?|USD|\$)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{1,2}|\d+[.,]\d{1,2})/i,
    /\b(?:zu\s+zahlen|Bar)\s*:?\s*(?:€|EUR|CHF|Fr\.?|USD|\$)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{1,2}|\d+[.,]\d{1,2})/i,
  ];

  function extractDate(text) {
    if (!text) return null;
    for (let pIdx = 0; pIdx < DATE_PATTERNS.length; pIdx++) {
      const pat = DATE_PATTERNS[pIdx];
      pat.lastIndex = 0;
      let m;
      while ((m = pat.exec(text)) !== null) {
        let day, month, year;
        if (pIdx === 0) {
          year = m[1];
          month = m[2];
          day = m[3];
        } else {
          day = m[1];
          month = m[2];
          year = m[3];
          if (year.length === 2) year = "20" + year;
        }
        const y = Number(year);
        const mo = Number(month);
        const d = Number(day);
        const dt = new Date(y, mo - 1, d);
        if (dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d) {
          return `${year}-${month}-${day}`;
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

  function _normalizeAmount(raw) {
    const cleaned = raw.trim();
    const lastDot = cleaned.lastIndexOf(".");
    const lastComma = cleaned.lastIndexOf(",");
    if (lastDot !== -1 && lastComma !== -1) {
      if (lastComma > lastDot) {
        return cleaned.replaceAll(".", "").replace(",", ".");
      }
      return cleaned.replaceAll(",", "");
    }
    return cleaned.replace(",", ".");
  }

  function extractTotal(text) {
    if (!text) return null;
    for (const pat of TOTAL_PATTERNS) {
      const m = text.match(pat);
      if (m) return _normalizeAmount(m[1]);
    }
    return null;
  }

  function extractCurrency(text, fallback = "EUR") {
    if (!text) return fallback;
    if (/(?:\$|USD)\s*\d|\d\s*(?:\$|USD)/i.test(text)) return "USD";
    if (/(?:CHF|Fr\.?)\s*\d|\d\s*(?:CHF|Fr\.?)/i.test(text)) return "CHF";
    if (/(?:£|GBP)\s*\d|\d\s*(?:£|GBP)/i.test(text)) return "GBP";
    if (/(?:€|EUR)\s*\d|\d\s*(?:€|EUR)/i.test(text)) return "EUR";
    return fallback;
  }

  function sanitizeFilename(name) {
    return name.replace(/[<>:"/\\|?*]/g, "_");
  }

  function _formatTotalForLocale(total, locale) {
    const num = Number(total);
    if (!Number.isFinite(num) || !locale) return total;
    try {
      const parts = new Intl.NumberFormat(locale, {
        minimumFractionDigits: total.includes(".") && total.split(".")[1].length === 1 ? 1 : 2,
        maximumFractionDigits: 2,
        useGrouping: false,
      }).formatToParts(num);
      return parts.map((p) => p.value).join("");
    } catch {
      return total;
    }
  }

  function generateFilename(date, vendor, total, pattern, index, todayStr, currency = "EUR", locale = null) {
    const datePart = date || todayStr;
    const vendorPart = vendor.slice(0, 20).replace(/\s+/g, "_");
    const totalPart = total
      ? `${_formatTotalForLocale(total, locale)}${currency}`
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
    extractCurrency,
    sanitizeFilename,
    generateFilename,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.ReceiptParser = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
