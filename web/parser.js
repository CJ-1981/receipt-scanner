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
    /\b(?:GRAND\s+TOTAL|TOTAL\s+PAYABLE|TOTAL\s+INCL\.?\s*GST|AMOUNT\s+DUE|TOTAL\s+SALES|GESAMT|SUMME|BETRAG|TOTAL|Endbetrag)\s*:?\s*(?:€|EUR|CHF|Fr\.?|USD|\$|GBP|£|RM|MYR)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{1,2}|\d+[.,]\d{1,2})/gi,
    /\b(?:zu\s+zahlen|Bar)\s*:?\s*(?:€|EUR|CHF|Fr\.?|USD|\$|GBP|£|RM|MYR)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{1,2}|\d+[.,]\d{1,2})/gi,
  ];

  const MONTH_MAP = {
    jan: "01", january: "01", januar: "01",
    feb: "02", february: "02", februar: "02",
    mar: "03", march: "03", märz: "03", maerz: "03", mrz: "03",
    apr: "04", april: "04",
    may: "05", mai: "05",
    jun: "06", june: "06", juni: "06",
    jul: "07", july: "07", juli: "07",
    aug: "08", august: "08",
    sep: "09", sept: "09", september: "09",
    oct: "10", october: "10", okt: "10", oktober: "10",
    nov: "11", november: "11",
    dec: "12", december: "12", dez: "12", dezember: "12",
  };
  const _MONTH_ALT = Object.keys(MONTH_MAP).sort((a, b) => b.length - a.length).join("|");
  const MONTH_DAY_YEAR_RE = new RegExp(`\\b(${_MONTH_ALT})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, "i");
  const DAY_MONTH_YEAR_RE = new RegExp(`\\b(\\d{1,2})\\.?\\s+(${_MONTH_ALT})\\.?\\s+(\\d{4})\\b`, "i");

  function extractDate(text) {
    if (!text) return null;
    const maxYear = new Date().getFullYear() + 1;
    const isValidYear = (y) => y >= 1990 && y <= maxYear;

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
        let y = Number(year);
        if (!isValidYear(y)) continue;
        let mo = Number(month);
        let d = Number(day);
        let dt = new Date(y, mo - 1, d);
        if (dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d) {
          return `${year}-${month}-${day}`;
        }
        // Fallback for US MM/DD/YYYY when first part is a valid month and second part > 12
        if (pIdx > 0 && d <= 12 && mo > 12) {
          const dtUs = new Date(y, d - 1, mo);
          if (dtUs.getFullYear() === y && dtUs.getMonth() === d - 1 && dtUs.getDate() === mo) {
            return `${year}-${day}-${month}`;
          }
        }
      }
    }

    // Named-month dates: "October 27, 2023" / "27. Oktober 2023"
    const mdy = text.match(MONTH_DAY_YEAR_RE);
    if (mdy && isValidYear(Number(mdy[3]))) {
      const month = MONTH_MAP[mdy[1].toLowerCase()];
      const day = mdy[2].padStart(2, "0");
      return `${mdy[3]}-${month}-${day}`;
    }
    const dmy = text.match(DAY_MONTH_YEAR_RE);
    if (dmy && isValidYear(Number(dmy[3]))) {
      const day = dmy[1].padStart(2, "0");
      const month = MONTH_MAP[dmy[2].toLowerCase()];
      return `${dmy[3]}-${month}-${day}`;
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
      pat.lastIndex = 0;
      let m;
      while ((m = pat.exec(text)) !== null) {
        const val = _normalizeAmount(m[1]);
        if (Number(val) > 0) return val;
      }
    }
    return null;
  }

  function extractCurrency(text, fallback = "EUR") {
    if (!text) return fallback;
    if (/(?:\$|USD)\s*\d|\d\s*(?:\$|USD)/i.test(text)) return "USD";
    if (/(?:CHF|Fr\.?)\s*\d|\d\s*(?:CHF|Fr\.?)/i.test(text)) return "CHF";
    if (/(?:£|GBP)\s*\d|\d\s*(?:£|GBP)/i.test(text)) return "GBP";
    if (/(?:\bRM|\bMYR)\s*\d|\d\s*(?:\bRM|\bMYR)/i.test(text)) return "RM";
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
