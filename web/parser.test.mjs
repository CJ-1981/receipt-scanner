import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  extractDate,
  extractVendor,
  extractTotal,
  sanitizeFilename,
  generateFilename,
} = require("./parser.js");

describe("extractDate", () => {
  it("parses DD.MM.YYYY", () => {
    assert.equal(extractDate("Datum: 13.12.2026 16:38"), "2026-12-13");
  });

  it("parses DD/MM/YYYY", () => {
    assert.equal(extractDate("13/12/2026 16:39 Uhr"), "2026-12-13");
  });

  it("parses DD.MM.YYYY with OCR space after dot", () => {
    assert.equal(extractDate("Rech.Nr. 4572 30.07. 2007/ 13:29: 17"), "2007-07-30");
  });

  it("parses ISO YYYY-MM-DD", () => {
    assert.equal(extractDate("Date: 2026-12-13"), "2026-12-13");
  });

  it("parses US MM/DD/YYYY when day > 12", () => {
    assert.equal(extractDate("11/15/2024, 2:34:18 PM"), "2024-11-15");
  });

  it("parses named month dates (English and German)", () => {
    assert.equal(extractDate("Transaction Date: October 27, 2023"), "2023-10-27");
    assert.equal(extractDate("Date: Oct 5, 2024"), "2024-10-05");
    assert.equal(extractDate("Datum: 27. Oktober 2023"), "2023-10-27");
  });

  it("parses DD-MM-YY", () => {
    assert.equal(extractDate("Date 05-08-24"), "2024-08-05");
  });

  it("skips invalid calendar dates and finds valid one", () => {
    assert.equal(extractDate("Ref 31.02.2026 / Date 28.02.2026"), "2026-02-28");
  });

  it("rejects impossible OCR years like 2618 or 2918", () => {
    assert.equal(extractDate("Date: 14/03/2618"), null);
    assert.equal(extractDate("Date: 30/03/2918 / 30/03/2018"), "2018-03-30");
  });

  it("returns null when no valid date exists", () => {
    assert.equal(extractDate("No date here"), null);
    assert.equal(extractDate(""), null);
  });
});

describe("extractTotal", () => {
  it("handles Summe: EUR with extra whitespace (Commerzbank deposit)", () => {
    assert.equal(extractTotal("Summe:           EUR    30,50"), "30.50");
  });

  it("handles GESAMT with € symbol", () => {
    assert.equal(extractTotal("GESAMT € 42,37"), "42.37");
  });

  it("handles TOTAL with dot decimal", () => {
    assert.equal(extractTotal("Total: 19.99"), "19.99");
  });

  it("handles Endbetrag without separator", () => {
    assert.equal(extractTotal("Endbetrag 12,50"), "12.50");
  });

  it("handles zu zahlen and Bar", () => {
    assert.equal(extractTotal("zu zahlen: EUR 8,20"), "8.20");
    assert.equal(extractTotal("Bar 15,00"), "15.00");
  });

  it("ignores Zwischensumme and SUBTOTAL", () => {
    assert.equal(extractTotal("Zwischensumme: 10,00\nPfand: 0,25\nGESAMT: 10,25"), "10.25");
    assert.equal(extractTotal("SUBTOTAL: 10.00\nTAX: 1.00\nTOTAL: 11.00"), "11.00");
  });

  it("handles thousands separators", () => {
    assert.equal(extractTotal("GESAMT: 1.234,56"), "1234.56");
    assert.equal(extractTotal("TOTAL: 1,234.56"), "1234.56");
  });

  it("handles CHF and USD totals", () => {
    assert.equal(extractTotal("TOTAL CHF 24.50"), "24.50");
    assert.equal(extractTotal("TOTAL: $19.99"), "19.99");
  });

  it("handles 1-decimal total without currency (Total 16.5)", () => {
    assert.equal(extractTotal("Total 16.5\nCash 20.0\nChange 3.5"), "16.5");
  });

  it("handles SROIE labels (Grand Total, Total Payable, Total Incl. GST, RM) and skips 0.00", () => {
    assert.equal(extractTotal("Total: 0.00\nGrand Total RM 42.50"), "42.50");
    assert.equal(extractTotal("Total Incl. GST: RM 18.90"), "18.90");
    assert.equal(extractTotal("Total Payable: 25.00"), "25.00");
    assert.equal(extractTotal("Total: 0.00"), null);
  });

  it("returns null when no total keyword matches", () => {
    assert.equal(extractTotal("7 x EUR 2,00 = EUR 14,00"), null);
    assert.equal(extractTotal(""), null);
  });
});

describe("extractVendor", () => {
  it("recognizes Commerzbank deposit receipt", () => {
    const ocr = [
      "aa Einzahlungsquittung:",
      "Summe: EUR 30,50",
      "13/12/2026 16:39 Uhr",
      "Commerzbank AG",
      "Commerzbank 00210598",
    ].join("\n");
    assert.equal(extractVendor(ocr), "Commerzbank AG");
  });

  it("recognizes known retailer from header line", () => {
    assert.equal(extractVendor("EDEKA Center Musterstadt\n13.12.2026"), "EDEKA Center Musterstadt");
  });

  it("strips short lowercase OCR noise prefix on fallback line", () => {
    assert.equal(extractVendor("aa Einzahlungsquittung:\nSumme: 10,00"), "Einzahlungsquittung");
  });

  it("skips very short noise-only lines on fallback", () => {
    assert.equal(extractVendor("..\na\nMy Local Shop\n10,00"), "My Local Shop");
  });

  it("returns Receipt on empty text", () => {
    assert.equal(extractVendor(""), "Receipt");
  });
});

describe("sanitizeFilename & generateFilename", () => {
  it("replaces illegal filename characters", () => {
    assert.equal(sanitizeFilename('a<b>c:d"e/f\\g|h?i*j'), "a_b_c_d_e_f_g_h_i_j");
  });

  it("builds filename from full extracted metadata", () => {
    assert.equal(
      generateFilename("2026-12-13", "Commerzbank", "30.50", "{date}_{vendor}_{total}", 1, "2026-12-23"),
      "2026-12-13_Commerzbank_30.50EUR.pdf"
    );
  });

  it("builds filename with USD currency when specified", () => {
    assert.equal(
      generateFilename("2019-02-11", "East Repair Inc.", "154.06", "{date}_{vendor}_{total}", 1, "2026-12-23", "USD"),
      "2019-02-11_East_Repair_Inc._154.06USD.pdf"
    );
  });

  it("uses fallback date and index when missing", () => {
    assert.equal(
      generateFilename(null, "My Shop", null, "{date}_{vendor}_{total}", 7, "2026-12-23"),
      "2026-12-23_My_Shop_Re007.pdf"
    );
  });
});
