(() => {
  const STORAGE_KEY = "receipt_scanner_web_config_v1";

  const {
    extractDate,
    extractVendor,
    extractTotal,
    extractCurrency,
    generateFilename: buildFilename,
  } = window.ReceiptParser;

  // DOM refs
  const dropZone = document.getElementById("dropZone");
  const fileInput = document.getElementById("fileInput");
  const fileList = document.getElementById("fileList");
  const fileCount = document.getElementById("fileCount");
  const clearBtn = document.getElementById("clearBtn");
  const startBtn = document.getElementById("startBtn");
  const abortBtn = document.getElementById("abortBtn");
  const pdfModeEl = document.getElementById("pdfMode");
  const colorModeEl = document.getElementById("colorMode");
  const ocrEngineEl = document.getElementById("ocrEngine");
  const dpiEl = document.getElementById("dpi");
  const dpiValueEl = document.getElementById("dpiValue");
  const jpegQualityEl = document.getElementById("jpegQuality");
  const qualityValueEl = document.getElementById("qualityValue");
  const presetChips = Array.from(document.querySelectorAll(".chip[data-dpi][data-quality]"));
  const autoCropDefaultEl = document.getElementById("autoCropDefault");
  const defaultCurrencyEl = document.getElementById("defaultCurrency");
  const decimalFormatEl = document.getElementById("decimalFormat");
  const filenamePatternEl = document.getElementById("filenamePattern");
  const progressWrap = document.getElementById("progressWrap");
  const progressBar = document.getElementById("progressBar");
  const statusText = document.getElementById("statusText");
  const resultsSection = document.getElementById("resultsSection");
  const resultsList = document.getElementById("resultsList");
  const clearResultsBtn = document.getElementById("clearResultsBtn");
  const downloadAllBtn = document.getElementById("downloadAllBtn");
  const cropModal = document.getElementById("cropModal");
  const cropCounter = document.getElementById("cropCounter");
  const cropGallery = document.getElementById("cropGallery");
  const cropStage = document.getElementById("cropStage");
  const cropPreviewImg = document.getElementById("cropPreviewImg");
  const cropOverlay = document.getElementById("cropOverlay");
  const cropAngleEl = document.getElementById("cropAngle");
  const cropAngleVal = document.getElementById("cropAngleVal");
  const cropRotLeftBtn = document.getElementById("cropRotLeftBtn");
  const cropRotRightBtn = document.getElementById("cropRotRightBtn");
  const cropPrevBtn = document.getElementById("cropPrevBtn");
  const cropNextBtn = document.getElementById("cropNextBtn");
  const cropCloseBtn = document.getElementById("cropCloseBtn");
  const cropAutoBtn = document.getElementById("cropAutoBtn");
  const cropResetBtn = document.getElementById("cropResetBtn");
  const cropApplyBtn = document.getElementById("cropApplyBtn");
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const themeIcon = document.getElementById("themeIcon");
  const themeLabel = document.getElementById("themeLabel");
  const THEME_KEY = "receipt_scanner_theme_v1";

  /** @type {File[]} */
  let queuedFiles = [];
  /** @type {WeakMap<File, { top: number, bottom: number, left: number, right: number, angle: number }>} */
  const cropMap = new WeakMap();
  let activeCropIndex = -1;
  let activeCropUrl = null;
  let galleryUrls = [];
  let currentCrop = { top: 0, bottom: 0, left: 0, right: 0, angle: 0 };
  let dragState = null;
  /** @type {{ filename: string, bytes: Uint8Array, error?: string }[]} */
  let generatedOutputs = [];
  let isProcessing = false;
  let abortRequested = false;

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
      if (saved.defaultCurrency) defaultCurrencyEl.value = saved.defaultCurrency;
      if (saved.decimalFormat) decimalFormatEl.value = saved.decimalFormat;
      if (typeof saved.autoCropDefault === "boolean") autoCropDefaultEl.checked = saved.autoCropDefault;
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
          defaultCurrency: defaultCurrencyEl.value,
          decimalFormat: decimalFormatEl.value,
          autoCropDefault: autoCropDefaultEl.checked,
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
      defaultCurrency: defaultCurrencyEl.value || "EUR",
      decimalFormat: decimalFormatEl.value || "auto",
      autoCropDefault: autoCropDefaultEl.checked,
    };
  }

  function getDecimalLocale() {
    const fmt = decimalFormatEl.value;
    if (fmt === "comma") return "de-DE";
    if (fmt === "dot") return "en-US";
    return navigator.language || undefined;
  }

  // ── Filename helper ────────────────────────────────────────────────

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function generateFilename(date, vendor, total, pattern, index, currency = "EUR") {
    return buildFilename(date, vendor, total, pattern, index, todayISO(), currency, getDecimalLocale());
  }

  // ── Image loading & compression ────────────────────────────────────

  function _isHeicFile(file) {
    const t = (file.type || "").toLowerCase();
    const n = (file.name || "").toLowerCase();
    return t === "image/heic" || t === "image/heif" || n.endsWith(".heic") || n.endsWith(".heif");
  }

  let _heicLoader = null;
  function _ensureHeic2Any() {
    if (window.heic2any) return Promise.resolve(window.heic2any);
    if (_heicLoader) return _heicLoader;
    _heicLoader = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js";
      s.onload = () => resolve(window.heic2any);
      s.onerror = () => reject(new Error("Could not load HEIC decoder."));
      document.head.appendChild(s);
    });
    return _heicLoader;
  }

  async function _normalizeImageFile(file) {
    if (!_isHeicFile(file)) return file;
    // Try native decode first (Safari/iOS); fall back to heic2any on Chrome/Firefox
    try {
      await _loadImageRaw(file);
      return file;
    } catch {
      const heic2any = await _ensureHeic2Any();
      const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.9 });
      const blob = Array.isArray(out) ? out[0] : out;
      const newName = file.name.replace(/\.(heic|heif)$/i, ".jpg");
      return new File([blob], newName, { type: "image/jpeg" });
    }
  }

  function _loadImageRaw(file) {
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

  function loadImageFromFile(file) {
    return _loadImageRaw(file);
  }

  const MAX_CANVAS_DIM = 2400;

  function _fitDimensions(w, h, maxDim = MAX_CANVAS_DIM) {
    if (w <= maxDim && h <= maxDim) return { width: w, height: h };
    const ratio = Math.min(maxDim / w, maxDim / h);
    return { width: Math.round(w * ratio), height: Math.round(h * ratio) };
  }

  function _getSourceRect(img, crop) {
    const t = (crop?.top || 0) / 100;
    const b = (crop?.bottom || 0) / 100;
    const l = (crop?.left || 0) / 100;
    const r = (crop?.right || 0) / 100;
    const sx = Math.round(img.naturalWidth * l);
    const sy = Math.round(img.naturalHeight * t);
    const sw = Math.max(1, Math.round(img.naturalWidth * (1 - l - r)));
    const sh = Math.max(1, Math.round(img.naturalHeight * (1 - t - b)));
    return { sx, sy, sw, sh };
  }

  function applyAutoFlatten(canvas) {
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext("2d");

    // Estimate uneven background illumination on a small blurred canvas
    const bgCanvas = document.createElement("canvas");
    const bw = Math.max(16, Math.round(w / 16));
    const bh = Math.max(16, Math.round(h / 16));
    bgCanvas.width = bw;
    bgCanvas.height = bh;
    const bgCtx = bgCanvas.getContext("2d");
    bgCtx.filter = "blur(6px)";
    bgCtx.drawImage(canvas, 0, 0, bw, bh);

    // Upscale smooth background map back to full size
    const bgFull = document.createElement("canvas");
    bgFull.width = w;
    bgFull.height = h;
    const bgFullCtx = bgFull.getContext("2d");
    bgFullCtx.drawImage(bgCanvas, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const bgData = bgFullCtx.getImageData(0, 0, w, h).data;
    const d = imgData.data;

    for (let i = 0; i < d.length; i += 4) {
      const lumBg = Math.max(40, 0.299 * bgData[i] + 0.587 * bgData[i + 1] + 0.114 * bgData[i + 2]);
      const scale = 235 / lumBg;
      d[i] = Math.min(255, Math.round(d[i] * scale));
      d[i + 1] = Math.min(255, Math.round(d[i + 1] * scale));
      d[i + 2] = Math.min(255, Math.round(d[i + 2] * scale));
    }
    ctx.putImageData(imgData, 0, 0);
    bgCanvas.width = 0; bgCanvas.height = 0;
    bgFull.width = 0; bgFull.height = 0;
  }

  function _drawCroppedRotated(img, crop, maxDim = MAX_CANVAS_DIM, bgFill = "#ffffff") {
    const angleDeg = crop?.angle || 0;

    // First draw rotated full image if angle != 0, then crop
    let srcCanvas = img;
    let srcW = img.naturalWidth;
    let srcH = img.naturalHeight;
    let tempRot = null;

    if (angleDeg !== 0) {
      const rad = (angleDeg * Math.PI) / 180;
      const cos = Math.abs(Math.cos(rad));
      const sin = Math.abs(Math.sin(rad));
      const rw = Math.round(img.naturalWidth * cos + img.naturalHeight * sin);
      const rh = Math.round(img.naturalWidth * sin + img.naturalHeight * cos);
      const fitRot = _fitDimensions(rw, rh, maxDim);
      tempRot = document.createElement("canvas");
      tempRot.width = fitRot.width;
      tempRot.height = fitRot.height;
      const rCtx = tempRot.getContext("2d");
      rCtx.fillStyle = bgFill;
      rCtx.fillRect(0, 0, fitRot.width, fitRot.height);
      rCtx.translate(fitRot.width / 2, fitRot.height / 2);
      rCtx.rotate(rad);
      const scaleX = fitRot.width / rw;
      rCtx.drawImage(img, (-img.naturalWidth * scaleX) / 2, (-img.naturalHeight * scaleX) / 2, img.naturalWidth * scaleX, img.naturalHeight * scaleX);
      srcCanvas = tempRot;
      srcW = fitRot.width;
      srcH = fitRot.height;
    }

    const t = (crop?.top || 0) / 100;
    const b = (crop?.bottom || 0) / 100;
    const l = (crop?.left || 0) / 100;
    const r = (crop?.right || 0) / 100;
    const cx = Math.round(srcW * l);
    const cy = Math.round(srcH * t);
    const cw = Math.max(1, Math.round(srcW * (1 - l - r)));
    const ch = Math.max(1, Math.round(srcH * (1 - t - b)));
    const { width, height } = _fitDimensions(cw, ch, maxDim);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, width, height);

    if (tempRot) {
      tempRot.width = 0;
      tempRot.height = 0;
    }
    return canvas;
  }

  async function compressImage(img, config, crop) {
    const canvas = _drawCroppedRotated(img, crop, MAX_CANVAS_DIM);
    const { width, height } = canvas;
    const ctx = canvas.getContext("2d");

    if (config.colorMode === "grayscale" || config.colorMode === "black_and_white") {
      const imageData = ctx.getImageData(0, 0, width, height);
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
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error("Canvas export failed (try a smaller image).");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { bytes, mime, width, height };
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
    const fmt = (val, digits) =>
      val.toLocaleString(getDecimalLocale(), {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${fmt(n / 1024, 1)} KB`;
    return `${fmt(n / (1024 * 1024), 2)} MB`;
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

      const crop = cropMap.get(file);
      const isCropped = crop && (crop.top || crop.bottom || crop.left || crop.right);

      const meta = document.createElement("div");
      meta.className = "file-meta";
      meta.innerHTML = `<span class="file-name"></span><span class="file-sub">${formatBytes(file.size)}${isCropped ? " · Cropped" : ""}</span>`;
      meta.querySelector(".file-name").textContent = file.name;

      const actions = document.createElement("div");
      actions.className = "file-actions";

      const cropBtn = document.createElement("button");
      cropBtn.type = "button";
      cropBtn.className = "btn btn-secondary btn-sm";
      cropBtn.textContent = "Crop";
      cropBtn.disabled = isProcessing;
      cropBtn.addEventListener("click", () => openCropModal(idx));

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "btn btn-ghost btn-sm";
      rm.textContent = "Remove";
      rm.disabled = isProcessing;
      rm.addEventListener("click", () => {
        queuedFiles.splice(idx, 1);
        renderQueue();
      });

      actions.append(cropBtn, rm);
      li.append(meta, actions);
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

    generatedOutputs.forEach((out, idx) => {
      const li = document.createElement("li");
      li.className = out.error ? "result-item error" : "result-item";

      if (out.error) {
        li.textContent = `${out.filename}: ${out.error}`;
      } else {
        const meta = document.createElement("div");
        meta.className = "file-meta";

        const input = document.createElement("input");
        input.type = "text";
        input.className = "result-name-input";
        input.value = out.filename;
        input.setAttribute("aria-label", "Rename PDF filename");
        input.addEventListener("change", () => {
          let next = input.value.trim().replace(/[<>:"/\\|?*]/g, "_");
          if (!next) next = out.filename;
          if (!/\.pdf$/i.test(next)) next += ".pdf";
          out.filename = next;
          input.value = next;
        });

        const sub = document.createElement("span");
        sub.className = "file-sub";
        sub.textContent = formatBytes(out.bytes.byteLength);
        meta.append(input, sub);

        const actions = document.createElement("div");
        actions.className = "file-actions";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-secondary btn-sm";
        btn.textContent = "Download";
        btn.addEventListener("click", () => triggerDownload(out.bytes, out.filename));

        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "btn btn-ghost btn-sm";
        rm.textContent = "Remove";
        rm.addEventListener("click", () => {
          generatedOutputs.splice(idx, 1);
          renderResults();
        });

        actions.append(btn, rm);
        li.append(meta, actions);
      }

      resultsList.appendChild(li);
    });
  }

  function setProgress(pct, text, showTrack = true) {
    const clamped = Math.round(Math.max(0, Math.min(100, pct)));
    progressWrap.classList.remove("hidden");
    progressBar.style.width = `${clamped}%`;
    const track = progressBar.parentElement;
    if (track) {
      track.classList.toggle("hidden", !showTrack);
      track.setAttribute("aria-valuenow", String(clamped));
    }
    statusText.textContent = text;
  }

  const IMAGE_EXT_RE = /\.(jpe?g|png|webp|bmp|tiff?|heic|heif)$/i;

  async function addFiles(fileListObj) {
    const raw = Array.from(fileListObj).filter(
      (f) => f.type.startsWith("image/") || IMAGE_EXT_RE.test(f.name)
    );
    if (raw.length === 0) return;

    const incoming = [];
    for (const f of raw) {
      if (_isHeicFile(f)) {
        setProgress(0, `Converting HEIC: ${f.name}...`);
        try {
          incoming.push(await _normalizeImageFile(f));
        } catch (err) {
          setProgress(0, `HEIC error (${f.name}): ${err instanceof Error ? err.message : String(err)}`);
        }
      } else {
        incoming.push(f);
      }
    }
    if (incoming.length === 0) return;

    queuedFiles.push(...incoming);
    renderQueue();

    if (autoCropDefaultEl.checked) {
      for (const file of incoming) {
        try {
          const img = await loadImageFromFile(file);
          const bounds = detectReceiptBounds(img, 0);
          cropMap.set(file, { ...bounds, angle: 0 });
        } catch {
          // ignore unreadable image
        }
      }
      renderQueue();
    }
  }

  function buildOcrCanvas(img, crop) {
    const canvas = _drawCroppedRotated(img, crop, MAX_CANVAS_DIM);
    const { width, height } = canvas;
    const ctx = canvas.getContext("2d");
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    for (let i = 0; i < data.length; i += 4) {
      const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      // Gentle contrast stretch to sharpen faint thermal ink
      const v = Math.max(0, Math.min(255, Math.round((lum - 128) * 1.2 + 128)));
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }

  // ── Main conversion flow ───────────────────────────────────────────

  async function runConversion() {
    if (isProcessing || queuedFiles.length === 0) return;
    isProcessing = true;
    abortRequested = false;
    abortBtn.classList.remove("hidden");
    abortBtn.disabled = false;
    abortBtn.textContent = "Abort Conversion";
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
        if (abortRequested) break;
        const file = queuedFiles[i];
        const basePct = 10 + (i / total) * 80;
        setProgress(basePct, `Processing ${i + 1}/${total}: ${file.name}`);

        try {
          const img = await loadImageFromFile(file);
          const crop = cropMap.get(file);
          let date = null;
          let vendor = "Receipt";
          let amount = null;
          let currency = config.defaultCurrency;

          if (worker) {
            setProgress(basePct + 2, `Running OCR (${i + 1}/${total}): ${file.name}`);
            const ocrCanvas = buildOcrCanvas(img, crop);

            // Pass 1: default auto-segmentation (PSM 3)
            if (window.Tesseract.PSM?.AUTO != null) {
              await worker.setParameters({ tessedit_pageseg_mode: window.Tesseract.PSM.AUTO });
            }
            const firstText = (await worker.recognize(ocrCanvas)).data.text || "";
            date = extractDate(firstText);
            vendor = extractVendor(firstText);
            amount = extractTotal(firstText);
            currency = extractCurrency(firstText, config.defaultCurrency);

            // Pass 2: fallback to SINGLE_BLOCK (PSM 6) if date or total is missing
            if ((!date || !amount) && window.Tesseract.PSM?.SINGLE_BLOCK != null) {
              setProgress(basePct + 5, `Retrying OCR layout (${i + 1}/${total}): ${file.name}`);
              await worker.setParameters({ tessedit_pageseg_mode: window.Tesseract.PSM.SINGLE_BLOCK });
              const secondText = (await worker.recognize(ocrCanvas)).data.text || "";
              if (!date) date = extractDate(secondText);
              if (!amount) {
                amount = extractTotal(secondText);
                currency = extractCurrency(secondText, config.defaultCurrency);
              }
              if (vendor === "Receipt") vendor = extractVendor(secondText);
            }
          }

          const compressed = await compressImage(img, config, crop);

          if (config.pdfMode === "combined") {
            combinedItems.push(compressed);
          } else {
            const filename = generateFilename(
              date,
              vendor,
              amount,
              config.filenamePattern,
              i + 1,
              currency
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

      if (abortRequested) {
        setProgress(0, `Conversion aborted (${generatedOutputs.filter((o) => !o.error).length} PDF(s) ready).`, false);
        renderResults();
      } else {
        if (config.pdfMode === "combined" && combinedItems.length > 0) {
          setProgress(95, "Building combined PDF...");
          const pdfBytes = await buildPdf(combinedItems, config.dpi);
          generatedOutputs.push({
            filename: `receipts_${todayISO()}.pdf`,
            bytes: pdfBytes,
          });
        }

        setProgress(100, `Done — generated ${generatedOutputs.filter((o) => !o.error).length} PDF(s).`, false);
        renderResults();
        if (generatedOutputs.length > 0) {
          const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
          resultsSection.scrollIntoView({
            behavior: reduced ? "auto" : "smooth",
            block: "start",
          });
        }
      }
    } catch (err) {
      setProgress(0, `Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (worker) {
        await worker.terminate();
      }
      isProcessing = false;
      abortRequested = false;
      abortBtn.classList.add("hidden");
      renderQueue();
    }
  }

  // ── Event wiring ───────────────────────────────────────────────────

  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || !cropModal.classList.contains("hidden")) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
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

  clearResultsBtn.addEventListener("click", () => {
    generatedOutputs = [];
    renderResults();
  });

  [pdfModeEl, colorModeEl, ocrEngineEl, filenamePatternEl, defaultCurrencyEl, decimalFormatEl, autoCropDefaultEl].forEach((el) => {
    el.addEventListener("change", saveSettings);
  });
  function syncPresetChips() {
    const dpi = Number(dpiEl.value);
    const quality = Number(jpegQualityEl.value);
    presetChips.forEach((chip) => {
      const match =
        dpi === Number(chip.dataset.dpi) &&
        quality === Number(chip.dataset.quality);
      chip.classList.toggle("active", match);
      chip.setAttribute("aria-pressed", String(match));
    });
  }

  presetChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      dpiEl.value = chip.dataset.dpi;
      jpegQualityEl.value = chip.dataset.quality;
      dpiValueEl.textContent = dpiEl.value;
      qualityValueEl.textContent = jpegQualityEl.value;
      syncPresetChips();
      saveSettings();
    });
  });

  dpiEl.addEventListener("input", () => {
    dpiValueEl.textContent = dpiEl.value;
    syncPresetChips();
    saveSettings();
  });
  jpegQualityEl.addEventListener("input", () => {
    qualityValueEl.textContent = jpegQualityEl.value;
    syncPresetChips();
    saveSettings();
  });

  startBtn.addEventListener("click", runConversion);
  abortBtn.addEventListener("click", () => {
    abortRequested = true;
    abortBtn.disabled = true;
    abortBtn.textContent = "Aborting...";
  });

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

  // ── Crop modal (drag handles / box draw) ───────────────────────────

  const MIN_CROP_PCT = 10;

  function _clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function _pointToImgPct(clientX, clientY) {
    const imgRect = cropPreviewImg.getBoundingClientRect();
    const x = _clamp(((clientX - imgRect.left) / imgRect.width) * 100, 0, 100);
    const y = _clamp(((clientY - imgRect.top) / imgRect.height) * 100, 0, 100);
    return { x, y };
  }

  function updateCropOverlay() {
    const imgRect = cropPreviewImg.getBoundingClientRect();
    const stageRect = cropStage.getBoundingClientRect();
    if (!imgRect.width || !imgRect.height) return;

    const { top, bottom, left, right } = currentCrop;
    const offsetX = imgRect.left - stageRect.left;
    const offsetY = imgRect.top - stageRect.top;
    cropOverlay.style.left = `${offsetX + (imgRect.width * left) / 100}px`;
    cropOverlay.style.top = `${offsetY + (imgRect.height * top) / 100}px`;
    cropOverlay.style.width = `${(imgRect.width * (100 - left - right)) / 100}px`;
    cropOverlay.style.height = `${(imgRect.height * (100 - top - bottom)) / 100}px`;
  }

  function renderCropGallery() {
    galleryUrls.forEach((u) => URL.revokeObjectURL(u));
    galleryUrls = [];
    cropGallery.innerHTML = "";

    if (queuedFiles.length <= 1) {
      cropGallery.classList.add("hidden");
      return;
    }

    cropGallery.classList.remove("hidden");
    queuedFiles.forEach((file, idx) => {
      const url = URL.createObjectURL(file);
      galleryUrls.push(url);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = idx === activeCropIndex ? "crop-thumb active" : "crop-thumb";
      btn.title = file.name;
      const im = document.createElement("img");
      im.src = url;
      im.alt = file.name;
      btn.appendChild(im);
      btn.addEventListener("click", () => {
        saveActiveCrop();
        openCropModal(idx);
      });
      cropGallery.appendChild(btn);
    });
  }

  function saveActiveCrop() {
    const file = queuedFiles[activeCropIndex];
    if (!file) return;
    // Always sync from the angle slider if user moved it without firing input yet
    const angle = Number(currentCrop.angle) || 0;
    cropMap.set(file, {
      top: Math.round(currentCrop.top),
      bottom: Math.round(currentCrop.bottom),
      left: Math.round(currentCrop.left),
      right: Math.round(currentCrop.right),
      angle,
    });
  }

  function syncCropToolbar() {
    const angle = Number(currentCrop.angle) || 0;
    cropAngleEl.value = String(_clamp(angle, -15, 15));
    cropAngleVal.textContent = `${angle}°`;
    cropPreviewImg.style.transform = angle ? `rotate(${angle}deg)` : "";
    const file = queuedFiles[activeCropIndex];
    cropCounter.textContent =
      queuedFiles.length > 0 && file
        ? `${activeCropIndex + 1} / ${queuedFiles.length} · ${file.name}`
        : "";
    cropPrevBtn.disabled = activeCropIndex <= 0;
    cropNextBtn.disabled = activeCropIndex >= queuedFiles.length - 1;
  }

  function openCropModal(idx) {
    const file = queuedFiles[idx];
    if (!file) return;
    activeCropIndex = idx;
    if (activeCropUrl) URL.revokeObjectURL(activeCropUrl);
    activeCropUrl = URL.createObjectURL(file);

    const existing = cropMap.get(file);
    currentCrop = existing
      ? { top: existing.top, bottom: existing.bottom, left: existing.left, right: existing.right, angle: existing.angle || 0 }
      : { top: 0, bottom: 0, left: 0, right: 0, angle: 0 };

    syncCropToolbar();
    renderCropGallery();
    cropPreviewImg.onload = () => updateCropOverlay();
    cropPreviewImg.src = activeCropUrl;
    cropModal.classList.remove("hidden");
    cropApplyBtn.focus();
  }

  function closeCropModal() {
    cropModal.classList.add("hidden");
    activeCropIndex = -1;
    dragState = null;
    cropPreviewImg.style.transform = "";
    if (activeCropUrl) {
      URL.revokeObjectURL(activeCropUrl);
      activeCropUrl = null;
    }
    galleryUrls.forEach((u) => URL.revokeObjectURL(u));
    galleryUrls = [];
  }

  cropStage.addEventListener("pointerdown", (e) => {
    if (!cropPreviewImg.naturalWidth) return;
    const handle = e.target.dataset?.handle || null;
    const pt = _pointToImgPct(e.clientX, e.clientY);

    let mode = "draw";
    if (handle) mode = handle;
    else if (e.target === cropOverlay) mode = "move";

    e.preventDefault();
    cropStage.setPointerCapture(e.pointerId);
    dragState = {
      pointerId: e.pointerId,
      mode,
      startPt: pt,
      startCrop: { ...currentCrop },
    };
  });

  cropStage.addEventListener("pointermove", (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const pt = _pointToImgPct(e.clientX, e.clientY);
    const { mode, startPt, startCrop } = dragState;
    const dx = pt.x - startPt.x;
    const dy = pt.y - startPt.y;

    if (mode === "move") {
      const boxW = 100 - startCrop.left - startCrop.right;
      const boxH = 100 - startCrop.top - startCrop.bottom;
      const newLeft = _clamp(startCrop.left + dx, 0, 100 - boxW);
      const newTop = _clamp(startCrop.top + dy, 0, 100 - boxH);
      currentCrop = {
        ...currentCrop,
        top: newTop,
        bottom: 100 - newTop - boxH,
        left: newLeft,
        right: 100 - newLeft - boxW,
      };
    } else if (mode === "draw") {
      const x1 = Math.min(startPt.x, pt.x);
      const x2 = Math.max(startPt.x, pt.x);
      const y1 = Math.min(startPt.y, pt.y);
      const y2 = Math.max(startPt.y, pt.y);
      if (x2 - x1 >= MIN_CROP_PCT && y2 - y1 >= MIN_CROP_PCT) {
        currentCrop = { ...currentCrop, top: y1, bottom: 100 - y2, left: x1, right: 100 - x2 };
      }
    } else {
      // Corner resize (nw, ne, sw, se)
      let { top, bottom, left, right } = startCrop;
      if (mode.includes("n")) top = _clamp(startCrop.top + dy, 0, 100 - bottom - MIN_CROP_PCT);
      if (mode.includes("s")) bottom = _clamp(startCrop.bottom - dy, 0, 100 - top - MIN_CROP_PCT);
      if (mode.includes("w")) left = _clamp(startCrop.left + dx, 0, 100 - right - MIN_CROP_PCT);
      if (mode.includes("e")) right = _clamp(startCrop.right - dx, 0, 100 - left - MIN_CROP_PCT);
      currentCrop = { ...currentCrop, top, bottom, left, right };
    }
    updateCropOverlay();
  });

  function endCropDrag(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    if (cropStage.hasPointerCapture(e.pointerId)) {
      cropStage.releasePointerCapture(e.pointerId);
    }
    dragState = null;
  }

  cropStage.addEventListener("pointerup", endCropDrag);
  cropStage.addEventListener("pointercancel", endCropDrag);

  window.addEventListener("resize", () => {
    if (!cropModal.classList.contains("hidden")) updateCropOverlay();
  });
  window.addEventListener("keydown", (e) => {
    const target = e.target;
    const isTyping =
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable);
    const mod = e.metaKey || e.ctrlKey;
    const modalOpen = !cropModal.classList.contains("hidden");

    if (modalOpen) {
      if (e.key === "Escape") {
        e.preventDefault();
        saveActiveCrop();
        closeCropModal();
        renderQueue();
      } else if (e.key === "Enter" && !isTyping) {
        e.preventDefault();
        cropApplyBtn.click();
      } else if (e.key === "ArrowLeft" && !isTyping && !cropPrevBtn.disabled) {
        e.preventDefault();
        cropPrevBtn.click();
      } else if (e.key === "ArrowRight" && !isTyping && !cropNextBtn.disabled) {
        e.preventDefault();
        cropNextBtn.click();
      } else if (e.key === "[" && !isTyping) {
        e.preventDefault();
        cropRotLeftBtn.click();
      } else if (e.key === "]" && !isTyping) {
        e.preventDefault();
        cropRotRightBtn.click();
      } else if ((e.key === "a" || e.key === "A") && !isTyping && !mod) {
        e.preventDefault();
        cropAutoBtn.click();
      } else if ((e.key === "r" || e.key === "R") && !isTyping && !mod) {
        e.preventDefault();
        cropResetBtn.click();
      }
      return;
    }

    // Global shortcuts (outside modal; avoid Cmd/Ctrl+O which conflicts with Safari Open File)
    if (mod && e.key === "Enter" && !startBtn.disabled) {
      e.preventDefault();
      startBtn.click();
    } else if (!mod && !isTyping && (e.key === "o" || e.key === "O")) {
      e.preventDefault();
      fileInput.click();
    } else if (!mod && !isTyping && (e.key === "c" || e.key === "C") && queuedFiles.length > 0) {
      e.preventDefault();
      openCropModal(0);
    }
  });
  function detectReceiptBounds(img, angleDeg = 0) {
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh) return { top: 0, bottom: 0, left: 0, right: 0 };

    // Use dark fill when rotating so empty rotation corners aren't mistaken for white paper
    const base = _drawCroppedRotated(
      img,
      { top: 0, bottom: 0, left: 0, right: 0, angle: angleDeg, flatten: false },
      360,
      "#000000"
    );
    const width = base.width;
    const height = base.height;
    const data = base.getContext("2d").getImageData(0, 0, width, height).data;
    base.width = 0;
    base.height = 0;

    // Sample outer 4% border to estimate background luminance
    const borderSamples = [];
    const bw = Math.max(1, Math.round(width * 0.04));
    const bh = Math.max(1, Math.round(height * 0.04));
    const lums = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        lums[y * width + x] = lum;
        if (x < bw || x >= width - bw || y < bh || y >= height - bh) {
          borderSamples.push(lum);
        }
      }
    }

    borderSamples.sort((a, b) => a - b);
    const bgLum = borderSamples[Math.floor(borderSamples.length / 2)] || 0;
    const darkBg = bgLum < 160;
    const rowCounts = new Uint32Array(height);
    const colCounts = new Uint32Array(width);

    const thresh = darkBg ? Math.max(bgLum + 35, 130) : 25;
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const lum = lums[rowOff + x];
        const isFg = darkBg ? lum > thresh : Math.abs(lum - bgLum) > thresh;
        if (isFg) {
          rowCounts[y]++;
          colCounts[x]++;
        }
      }
    }

    const rowMin = width * (darkBg ? 0.08 : 0.015);
    const colMin = height * (darkBg ? 0.08 : 0.015);
    let minY = 0, maxY = height - 1, minX = 0, maxX = width - 1;
    while (minY < height - 1 && rowCounts[minY] < rowMin) minY++;
    while (maxY > minY && rowCounts[maxY] < rowMin) maxY--;
    while (minX < width - 1 && colCounts[minX] < colMin) minX++;
    while (maxX > minX && colCounts[maxX] < colMin) maxX--;

    // Guard against degenerate detection (empty or tiny box)
    if (maxY - minY < height * 0.2 || maxX - minX < width * 0.2) {
      return { top: 0, bottom: 0, left: 0, right: 0 };
    }

    const clamp = (v) => Math.max(0, Math.min(45, Math.round(v)));
    const pad = 2; // 2% safety margin around detected receipt
    return {
      top: clamp((minY / height) * 100 - pad),
      bottom: clamp(((height - 1 - maxY) / height) * 100 - pad),
      left: clamp((minX / width) * 100 - pad),
      right: clamp(((width - 1 - maxX) / width) * 100 - pad),
    };
  }

  function _onAngleInput() {
    currentCrop.angle = Number(cropAngleEl.value);
    syncCropToolbar();
  }
  cropAngleEl.addEventListener("input", _onAngleInput);
  cropAngleEl.addEventListener("change", _onAngleInput);
  cropRotLeftBtn.addEventListener("click", () => {
    currentCrop.angle = ((currentCrop.angle || 0) - 90) % 360;
    syncCropToolbar();
  });
  function detectSkewAngle(img, crop) {
    // Use inner region (exclude outer 10% desk margin when uncropped)
    const hasCrop = crop && (crop.top || crop.bottom || crop.left || crop.right);
    const sampleCrop = hasCrop
      ? { ...crop, angle: 0, flatten: false }
      : { top: 10, bottom: 10, left: 10, right: 10, angle: 0, flatten: false };
    const base = _drawCroppedRotated(img, sampleCrop, 320, "#ffffff");
    const w = base.width;
    const h = base.height;
    const bCtx = base.getContext("2d");
    const d = bCtx.getImageData(0, 0, w, h).data;
    base.width = 0; base.height = 0;

    // Collect vertical-edge text pixels (horizontal strokes of sentences)
    const lums = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      lums[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    }
    const pts = [];
    for (let y = 2; y < h - 2; y += 2) {
      for (let x = 2; x < w - 2; x += 2) {
        const diff = Math.abs(lums[y * w + x] - lums[(y - 2) * w + x]);
        if (diff > 28) pts.push([x - w / 2, y - h / 2]);
      }
    }
    if (pts.length < 40) return 0;

    const bins = new Uint32Array(h + 60);
    function scoreAngle(deg) {
      const rad = (deg * Math.PI) / 180;
      const sin = Math.sin(rad);
      const cos = Math.cos(rad);
      bins.fill(0);
      for (let k = 0; k < pts.length; k++) {
        const ry = Math.round(pts[k][0] * sin + pts[k][1] * cos + h / 2 + 30);
        if (ry >= 0 && ry < bins.length) bins[ry]++;
      }
      let score = 0;
      for (let i = 0; i < bins.length; i++) {
        const c = bins[i];
        score += c * c;
      }
      return score;
    }

    // Coarse search (-12..12 step 0.5), then fine search (best±1 step 0.1)
    let bestAngle = 0;
    let bestScore = -1;
    for (let a = -12; a <= 12; a += 0.5) {
      const s = scoreAngle(a);
      if (s > bestScore) { bestScore = s; bestAngle = a; }
    }
    for (let a = bestAngle - 1; a <= bestAngle + 1; a += 0.1) {
      const s = scoreAngle(a);
      if (s > bestScore) { bestScore = s; bestAngle = a; }
    }
    return Math.round(bestAngle * 10) / 10;
  }

  cropRotRightBtn.addEventListener("click", () => {
    currentCrop.angle = ((currentCrop.angle || 0) + 90) % 360;
    syncCropToolbar();
  });
  cropPrevBtn.addEventListener("click", () => {
    if (activeCropIndex > 0) {
      saveActiveCrop();
      openCropModal(activeCropIndex - 1);
    }
  });
  cropNextBtn.addEventListener("click", () => {
    if (activeCropIndex < queuedFiles.length - 1) {
      saveActiveCrop();
      openCropModal(activeCropIndex + 1);
    }
  });
  cropCloseBtn.addEventListener("click", () => {
    saveActiveCrop();
    closeCropModal();
    renderQueue();
  });
  cropAutoBtn.addEventListener("click", () => {
    if (!cropPreviewImg.naturalWidth) return;
    const bounds = detectReceiptBounds(cropPreviewImg, Number(currentCrop.angle) || 0);
    currentCrop = { ...currentCrop, ...bounds };
    updateCropOverlay();
  });
  cropResetBtn.addEventListener("click", () => {
    currentCrop = { top: 0, bottom: 0, left: 0, right: 0, angle: 0 };
    syncCropToolbar();
    updateCropOverlay();
  });
  cropApplyBtn.addEventListener("click", () => {
    saveActiveCrop();
    closeCropModal();
    renderQueue();
  });

  // ── Theme toggle ───────────────────────────────────────────────────

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const isDark = theme === "dark";
    themeIcon.textContent = isDark ? "☀️" : "🌙";
    themeLabel.textContent = isDark ? "Light" : "Dark";
    themeToggleBtn.setAttribute(
      "aria-label",
      isDark ? "Switch to light theme" : "Switch to dark theme"
    );
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch {
      // ignore
    }
    const prefersDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved === "dark" || saved === "light" ? saved : prefersDark ? "dark" : "light");
  }

  themeToggleBtn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
  });

  function syncOsShortcuts() {
    const isApple = /(Mac|iPhone|iPad|iPod)/i.test(navigator.platform || navigator.userAgent || "");
    const mod = isApple ? "⌘" : "Ctrl+";
    document.querySelectorAll("[data-shortcut-mod]").forEach((el) => {
      const key = el.dataset.shortcutMod === "Enter" ? "↵" : el.dataset.shortcutMod;
      el.textContent = `${mod}${key}`;
    });
  }

  initTheme();
  syncOsShortcuts();
  loadSettings();
  syncPresetChips();
  renderQueue();
})();
