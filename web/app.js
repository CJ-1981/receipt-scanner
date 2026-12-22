(() => {
  const STORAGE_KEY = "receipt_scanner_web_config_v1";

  // Ported from config.py
  const KNOWN_VENDORS = [
    "edeka", "rewe", "aldi", "lidl", "kaufland", "netto", "penny",
    "dm", "rossmann", "mueller", "tedox", "bauhaus", "hornbach",
    "ikea", "amazon", "thalia", "mcdonalds", "burger king",
    "shell", "aral", "esso", "tankstelle", "apotheke",
    "saturn", "mediamarkt", "zara", "h&m", "c&a", "decathlon",
    "starbucks", "subway", "kfc", "obst", "backerei", "backhaus",
    "metzger", "fritz-kola", "hol ab", "lieferando", "uber eats",
  ].sort((a, b) => b.length - a.length);

  // Ported from pipeline.py
  const DATE_PATTERNS = [
    /(\d{2})[./\-](\d{2})[./\-](\d{4})/g,
    /(\d{2})[./\-](\d{2})[./\-](\d{2})/g,
  ];

  const TOTAL_PATTERNS = [
    /(?:GESAMT|SUMME|BETRAG|TOTAL|Endbetrag)\s*[:€]?\s*(\d+[,.]\d{2})/i,
    /(?:zu\s+zahlen|Bar)\s*[:€]?\s*(\d+[,.]\d{2})/i,
  ];

  // DOM refs
  const dropZone = document.getElementById("dropZone");
  const fileInput = document.getElementById("fileInput");
  const fileList = document.getElementById("fileList");
  const fileCount = document.getElementById("fileCount");
  const clearBtn = document.getElementById("clearBtn");
  const startBtn = document.getElementById("startBtn");
  const pdfModeEl = document.getElementById("pdfMode");
  const colorModeEl = document.getElementById("colorMode");
  const ocrEngineEl = document.getElementById("ocrEngine");
  const dpiEl = document.getElementById("dpi");
  const dpiValueEl = document.getElementById("dpiValue");
  const jpegQualityEl = document.getElementById("jpegQuality");
  const qualityValueEl = document.getElementById("qualityValue");
  const filenamePatternEl = document.getElementById("filenamePattern");
  const progressWrap = document.getElementById("progressWrap");
  const progressBar = document.getElementById("progressBar");
  const statusText = document.getElementById("statusText");
  const resultsSection = document.getElementById("resultsSection");
  const resultsList = document.getElementById("resultsList");
  const downloadAllBtn = document.getElementById("downloadAllBtn");

  /** @type {File[]} */
  let queuedFiles = [];
  /** @type {{ filename: string, bytes: Uint8Array, error?: string }[]} */
  let generatedOutputs = [];
  let isProcessing = false;

  // ── Settings persistence ───────────────────────────────────────────

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      if (saved.pdfMode) pdfModeEl.value = saved.pdfMode;
      if (saved.colorMode) colorModeEl.value = saved.colorMode;
      if (saved.ocrEngine) ocrEngineEl.value = saved.ocrEngine;
      if (saved.dpi) dpiEl.value = String(saved.dpi);
      if (saved.jpegQuality) jpegQualityEl.value = String(saved.jpegQuality);
      if (saved.filenamePattern) filenamePatternEl.value = saved.filenamePattern;
    } catch {
      // ignore invalid storage
    }
    dpiValueEl.textContent = dpiEl.value;
    qualityValueEl.textContent = jpegQualityEl.value;
  }

  function saveSettings() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          pdfMode: pdfModeEl.value,
          colorMode: colorModeEl.value,
          ocrEngine: ocrEngineEl.value,
          dpi: Number(dpiEl.value),
          jpegQuality: Number(jpegQualityEl.value),
          filenamePattern: filenamePatternEl.value,
        })
      );
    } catch {
      // ignore quota/privacy errors
    }
  }

  function getConfig() {
    return {
      pdfMode: pdfModeEl.value,
      colorMode: colorModeEl.value,
      ocrEngine: ocrEngineEl.value,
      dpi: Number(dpiEl.value),
      jpegQuality: Number(jpegQualityEl.value),
      filenamePattern: filenamePatternEl.value.trim() || "{date}_{vendor}_{total}",
    };
  }

  // ── Extraction helpers (ported from pipeline.py) ───────────────────

  function extractDate(text) {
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

  function extractVendor(text) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const lower = text.toLowerCase();

    for (const vendor of KNOWN_VENDORS) {
      if (lower.includes(vendor)) {
        for (const line of lines.slice(0, 5)) {
          if (line.toLowerCase().includes(vendor)) {
            const cleaned = line
              .replace(/[^a-zA-ZäöüßÄÖÜ0-9\s&.\-]/g, "")
              .trim();
            if (cleaned) return cleaned.slice(0, 30);
          }
        }
        return vendor.charAt(0).toUpperCase() + vendor.slice(1);
      }
    }

    if (lines.length > 0) {
      const cleaned = lines[0]
        .replace(/[^a-zA-ZäöüßÄÖÜ0-9\s&.\-]/g, "")
        .trim();
      return cleaned ? cleaned.slice(0, 30) : "Receipt";
    }
    return "Receipt";
  }

  function extractTotal(text) {
    for (const pat of TOTAL_PATTERNS) {
      const m = text.match(pat);
      if (m) return m[1].replace(",", ".");
    }
    return null;
  }

  function sanitizeFilename(name) {
    return name.replace(/[<>:"/\\|?*]/g, "_");
  }

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function generateFilename(date, vendor, total, pattern, index) {
    const datePart = date || todayISO();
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

  // ── Image loading & compression ────────────────────────────────────

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Cannot read image: ${file.name}`));
      };
      img.src = url;
    });
  }

  async function compressImage(img, config) {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);

    if (config.colorMode === "grayscale" || config.colorMode === "black_and_white") {
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;
      for (let i = 0; i < data.length; i += 4) {
        const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        const val = config.colorMode === "black_and_white" ? (lum < 128 ? 0 : 255) : lum;
        data[i] = val;
        data[i + 1] = val;
        data[i + 2] = val;
      }
      ctx.putImageData(imageData, 0, 0);
    }

    const mime = config.colorMode === "black_and_white" ? "image/png" : "image/jpeg";
    const quality = config.colorMode === "black_and_white" ? undefined : config.jpegQuality / 100;

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      bytes,
      mime,
      width: canvas.width,
      height: canvas.height,
    };
  }

  // ── PDF generation (pdf-lib) ───────────────────────────────────────

  async function buildPdf(compressedItems, dpi) {
    const { PDFDocument } = window.PDFLib;
    const pdfDoc = await PDFDocument.create();
    const scale = 72 / Math.max(dpi, 72);

    for (const item of compressedItems) {
      const embedded =
        item.mime === "image/png"
          ? await pdfDoc.embedPng(item.bytes)
          : await pdfDoc.embedJpg(item.bytes);

      const pageW = item.width * scale;
      const pageH = item.height * scale;
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
    }

    return pdfDoc.save();
  }

  // ── Download helpers ───────────────────────────────────────────────

  function triggerDownload(bytes, filename, mime = "application/pdf") {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function formatBytes(n) {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  // ── UI rendering ───────────────────────────────────────────────────

  function renderQueue() {
    fileList.innerHTML = "";
    fileCount.textContent = `${queuedFiles.length} file${queuedFiles.length === 1 ? "" : "s"} selected`;
    clearBtn.disabled = queuedFiles.length === 0 || isProcessing;
    startBtn.disabled = queuedFiles.length === 0 || isProcessing;

    queuedFiles.forEach((file, idx) => {
      const li = document.createElement("li");
      li.className = "file-item";

      const meta = document.createElement("div");
      meta.className = "file-meta";
      meta.innerHTML = `<span class="file-name"></span><span class="file-sub">${formatBytes(file.size)}</span>`;
      meta.querySelector(".file-name").textContent = file.name;

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "btn btn-ghost btn-sm";
      rm.textContent = "Remove";
      rm.disabled = isProcessing;
      rm.addEventListener("click", () => {
        queuedFiles.splice(idx, 1);
        renderQueue();
      });

      li.append(meta, rm);
      fileList.appendChild(li);
    });
  }

  function renderResults() {
    resultsList.innerHTML = "";
    if (generatedOutputs.length === 0) {
      resultsSection.classList.add("hidden");
      return;
    }

    resultsSection.classList.remove("hidden");
    const valid = generatedOutputs.filter((o) => !o.error);
    downloadAllBtn.disabled = valid.length === 0;
    downloadAllBtn.textContent = valid.length > 1 ? "Download ZIP" : "Download PDF";

    for (const out of generatedOutputs) {
      const li = document.createElement("li");
      li.className = out.error ? "result-item error" : "result-item";

      if (out.error) {
        li.textContent = `${out.filename}: ${out.error}`;
      } else {
        const meta = document.createElement("div");
        meta.className = "file-meta";
        meta.innerHTML = `<span class="file-name"></span><span class="file-sub">${formatBytes(out.bytes.byteLength)}</span>`;
        meta.querySelector(".file-name").textContent = out.filename;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-secondary btn-sm";
        btn.textContent = "Download";
        btn.addEventListener("click", () => triggerDownload(out.bytes, out.filename));

        li.append(meta, btn);
      }

      resultsList.appendChild(li);
    }
  }

  function setProgress(pct, text) {
    progressWrap.classList.remove("hidden");
    progressBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    statusText.textContent = text;
  }

  function addFiles(fileListObj) {
    const incoming = Array.from(fileListObj).filter((f) => f.type.startsWith("image/"));
    if (incoming.length === 0) return;
    queuedFiles.push(...incoming);
    renderQueue();
  }

  // ── Main conversion flow ───────────────────────────────────────────

  async function runConversion() {
    if (isProcessing || queuedFiles.length === 0) return;
    isProcessing = true;
    generatedOutputs = [];
    renderResults();
    renderQueue();

    const config = getConfig();
    saveSettings();

    let worker = null;
    try {
      if (config.ocrEngine === "tesseract") {
        setProgress(5, "Initializing Tesseract.js (deu+eng)...");
        worker = await window.Tesseract.createWorker("deu+eng");
      }

      const total = queuedFiles.length;
      const combinedItems = [];

      for (let i = 0; i < total; i++) {
        const file = queuedFiles[i];
        const basePct = 10 + (i / total) * 80;
        setProgress(basePct, `Processing ${i + 1}/${total}: ${file.name}`);

        try {
          const img = await loadImageFromFile(file);
          let rawText = "";
          if (worker) {
            setProgress(basePct + 2, `Running OCR (${i + 1}/${total}): ${file.name}`);
            const result = await worker.recognize(file);
            rawText = result.data.text || "";
          }

          const date = rawText ? extractDate(rawText) : null;
          const vendor = rawText ? extractVendor(rawText) : "Receipt";
          const amount = rawText ? extractTotal(rawText) : null;
          const compressed = await compressImage(img, config);

          if (config.pdfMode === "combined") {
            combinedItems.push(compressed);
          } else {
            const filename = generateFilename(
              date,
              vendor,
              amount,
              config.filenamePattern,
              i + 1
            );
            const pdfBytes = await buildPdf([compressed], config.dpi);
            generatedOutputs.push({ filename, bytes: pdfBytes });
          }
        } catch (err) {
          generatedOutputs.push({
            filename: file.name,
            bytes: new Uint8Array(),
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (config.pdfMode === "combined" && combinedItems.length > 0) {
        setProgress(95, "Building combined PDF...");
        const pdfBytes = await buildPdf(combinedItems, config.dpi);
        generatedOutputs.push({
          filename: `receipts_${todayISO()}.pdf`,
          bytes: pdfBytes,
        });
      }

      setProgress(100, `Done — generated ${generatedOutputs.filter((o) => !o.error).length} PDF(s).`);
      renderResults();
    } catch (err) {
      setProgress(0, `Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (worker) {
        await worker.terminate();
      }
      isProcessing = false;
      renderQueue();
    }
  }

  // ── Event wiring ───────────────────────────────────────────────────

  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => {
    addFiles(fileInput.files);
    fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
    });
  });
  dropZone.addEventListener("drop", (e) => {
    if (e.dataTransfer?.files) addFiles(e.dataTransfer.files);
  });

  clearBtn.addEventListener("click", () => {
    queuedFiles = [];
    renderQueue();
  });

  [pdfModeEl, colorModeEl, ocrEngineEl, filenamePatternEl].forEach((el) => {
    el.addEventListener("change", saveSettings);
  });
  dpiEl.addEventListener("input", () => {
    dpiValueEl.textContent = dpiEl.value;
    saveSettings();
  });
  jpegQualityEl.addEventListener("input", () => {
    qualityValueEl.textContent = jpegQualityEl.value;
    saveSettings();
  });

  startBtn.addEventListener("click", runConversion);

  downloadAllBtn.addEventListener("click", async () => {
    const valid = generatedOutputs.filter((o) => !o.error);
    if (valid.length === 0) return;
    if (valid.length === 1) {
      triggerDownload(valid[0].bytes, valid[0].filename);
      return;
    }
    const zip = new window.JSZip();
    const seen = new Map();
    for (const item of valid) {
      let name = item.filename;
      if (seen.has(name)) {
        const count = seen.get(name) + 1;
        seen.set(name, count);
        name = name.replace(/\.pdf$/i, `_${count}.pdf`);
      } else {
        seen.set(name, 1);
      }
      zip.file(name, item.bytes);
    }
    const zipBytes = await zip.generateAsync({ type: "uint8array" });
    triggerDownload(zipBytes, `receipts_${todayISO()}.zip`, "application/zip");
  });

  loadSettings();
  renderQueue();
})();
