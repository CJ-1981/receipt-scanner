"""Qt6 GUI — drag-and-drop receipt scanning with configuration panel."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from PySide6.QtCore import QMimeData, QSize, Qt, QThread, Signal
from PySide6.QtGui import QAction, QKeySequence, QPixmap
from PySide6.QtWidgets import (
    QAbstractItemView,
    QApplication,
    QButtonGroup,
    QComboBox,
    QFileDialog,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMessageBox,
    QProgressBar,
    QPushButton,
    QRadioButton,
    QSlider,
    QSplitter,
    QSpinBox,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from config import (
    DEFAULT_OUTPUT_DIR,
    ColorMode,
    OCREngine,
    PDFMode,
    ProcessingConfig,
)
from pipeline import (
    ReceiptResult,
    collect_images,
    images_to_pdf,
    process_single,
    sanitize_filename,
)

IMAGE_FILTERS = (
    "Images (*.jpg *.jpeg *.png *.tiff *.tif *.bmp *.webp);;All (*)"
)


# ── Drag-and-drop zone ─────────────────────────────────────────────

class DropArea(QLabel):
    """Accepts dropped files and folders."""

    files_dropped = Signal(list)

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setAcceptDrops(True)
        self.setAlignment(Qt.AlignCenter)
        self.setMinimumHeight(120)
        self.setText(
            "📷  Drag & drop receipt images or folders here\n\n"
            "or use the buttons below"
        )
        self.setStyleSheet(
            """
            DropArea {
                border: 3px dashed #aaa;
                border-radius: 10px;
                padding: 20px;
                font-size: 14px;
                color: #666;
                background: #fafafa;
            }
            DropArea:hover {
                border-color: #4a90d9;
                background: #eef4fb;
            }
            """
        )

    def dragEnterEvent(self, event):
        if event.mimeData().hasUrls():
            event.acceptProposedAction()

    def dropEvent(self, event):
        paths = [Path(u.toLocalFile()) for u in event.mimeData().urls()]
        if paths:
            self.files_dropped.emit(paths)


# ── Background worker thread ────────────────────────────────────────

class ProcessingWorker(QThread):
    """Runs the pipeline in a background thread so the UI stays responsive."""

    progress = Signal(int, int, str)   # done, total, status message
    log = Signal(str)                   # single log line
    results_ready = Signal(list)         # list[ReceiptResult]
    done = Signal()

    def __init__(self, paths: list[Path], config: ProcessingConfig,
                 parent=None):
        super().__init__(parent)
        self._paths = paths
        self._config = config
        self._cancel = False

    def cancel(self):
        self._cancel = True

    def run(self):
        results: list[ReceiptResult] = []
        total = len(self._paths)
        for i, path in enumerate(self._paths):
            if self._cancel:
                self.log.emit("⚠ Cancelled by user.")
                break
            self.progress.emit(i, total, f"Processing {path.name}…")
            result = process_single(path, self._config, i + 1)
            results.append(result)
            if result.error:
                self.log.emit(f"⚠ {path.name}: {result.error}")
            else:
                self.log.emit(
                    f"✓ {path.name} → {result.filename}  "
                    f"date={result.date or '?'}  "
                    f"vendor={result.vendor}  "
                    f"total={result.total or '?'}"
                )
        self.progress.emit(len(results), total, "Done.")
        self.results_ready.emit(results)
        self.done.emit()


# ── Main window ─────────────────────────────────────────────────────

class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.config = ProcessingConfig.load()
        self._image_paths: list[Path] = []
        self._worker: ProcessingWorker | None = None
        self._results: list[ReceiptResult] = []
        self._build_ui()
        self._restore_ui_from_config()

    # ── UI construction ────────────────────────────────────────────

    def _build_ui(self):
        self.setWindowTitle("Receipt Scanner → PDF")
        self.resize(1100, 720)

        central = QWidget()
        self.setCentralWidget(central)
        root = QHBoxLayout(central)
        root.setContentsMargins(8, 8, 8, 8)

        splitter = QSplitter(Qt.Horizontal)
        root.addWidget(splitter)

        # ---- Left: input -------------------------------------------------
        left = QWidget()
        left_lay = QVBoxLayout(left)
        left_lay.setContentsMargins(0, 0, 0, 0)

        self.drop_area = DropArea()
        self.drop_area.files_dropped.connect(self._on_dropped)
        left_lay.addWidget(self.drop_area)

        btn_row = QHBoxLayout()
        self.btn_add_files = QPushButton("Add Files")
        self.btn_add_folder = QPushButton("Add Folder")
        self.btn_clear = QPushButton("Clear")
        self.btn_add_files.clicked.connect(self._pick_files)
        self.btn_add_folder.clicked.connect(self._pick_folder)
        self.btn_clear.clicked.connect(self._clear_list)
        btn_row.addWidget(self.btn_add_files)
        btn_row.addWidget(self.btn_add_folder)
        btn_row.addWidget(self.btn_clear)
        left_lay.addLayout(btn_row)

        self.file_list = QListWidget()
        self.file_list.setIconSize(QSize(48, 48))
        self.file_list.setSelectionMode(
            QAbstractItemView.ExtendedSelection
        )

        # Delete / Backspace removes selected items
        remove_action = QAction("Remove selected", self.file_list)
        remove_action.setShortcut("Delete")
        remove_action.triggered.connect(self._remove_selected)
        self.file_list.addAction(remove_action)

        left_lay.addWidget(self.file_list, 1)

        self.lbl_count = QLabel("0 image(s)")
        left_lay.addWidget(self.lbl_count)
        splitter.addWidget(left)

        # ---- Right: config + actions + results ----------------------------
        right = QWidget()
        right_lay = QVBoxLayout(right)
        right_lay.setContentsMargins(10, 0, 0, 0)

        # -- Configuration group --
        cfg_box = QGroupBox("Configuration")
        form = QFormLayout()

        # PDF mode
        pdf_row = QHBoxLayout()
        self.rb_individual = QRadioButton("Individual PDF per receipt")
        self.rb_combined = QRadioButton("Combined PDF (all in one)")
        self.pdf_bg = QButtonGroup(self)
        self.pdf_bg.addButton(self.rb_individual)
        self.pdf_bg.addButton(self.rb_combined)
        pdf_row.addWidget(self.rb_individual)
        pdf_row.addWidget(self.rb_combined)
        form.addRow("PDF mode:", pdf_row)

        # Color mode
        self.combo_color = QComboBox()
        for mode in ColorMode:
            self.combo_color.addItem(
                mode.value.replace("_", " ").title(), mode
            )
        form.addRow("Color mode:", self.combo_color)

        # OCR engine
        self.combo_ocr = QComboBox()
        for eng in OCREngine:
            self.combo_ocr.addItem(eng.value.replace("_", " ").title(), eng)
        self.combo_ocr.currentIndexChanged.connect(self._toggle_api_key)
        form.addRow("OCR engine:", self.combo_ocr)

        # Google API key (conditionally visible)
        self.api_key_edit = QLineEdit()
        self.api_key_edit.setEchoMode(QLineEdit.Password)
        self.api_key_edit.setPlaceholderText("Google Vision API key")
        self.api_key_widget = QWidget()
        ak_lay = QHBoxLayout(self.api_key_widget)
        ak_lay.setContentsMargins(0, 0, 0, 0)
        ak_lay.addWidget(self.api_key_edit)
        form.addRow("API key:", self.api_key_widget)

        # DPI
        self.spin_dpi = QSpinBox()
        self.spin_dpi.setRange(72, 600)
        self.spin_dpi.setSingleStep(25)
        form.addRow("DPI:", self.spin_dpi)

        # JPEG quality
        qual_row = QHBoxLayout()
        self.slider_quality = QSlider(Qt.Horizontal)
        self.slider_quality.setRange(10, 100)
        self.lbl_quality_val = QLabel("50")
        self.lbl_quality_val.setFixedWidth(30)
        self.slider_quality.valueChanged.connect(
            lambda v: self.lbl_quality_val.setText(str(v))
        )
        qual_row.addWidget(self.slider_quality, 1)
        qual_row.addWidget(self.lbl_quality_val)
        form.addRow("JPEG quality:", qual_row)

        # Filename pattern
        self.edit_pattern = QLineEdit()
        form.addRow("Filename:", self.edit_pattern)
        hint = QLabel("Placeholders: {date}  {vendor}  {total}")
        hint.setStyleSheet("color:#888; font-size:11px;")
        form.addRow("", hint)

        # Output directory
        out_row = QHBoxLayout()
        self.edit_output = QLineEdit()
        self.btn_browse_out = QPushButton("Browse…")
        self.btn_browse_out.clicked.connect(self._pick_output)
        out_row.addWidget(self.edit_output, 1)
        out_row.addWidget(self.btn_browse_out)
        form.addRow("Output dir:", out_row)

        cfg_box.setLayout(form)
        right_lay.addWidget(cfg_box)

        # -- Start / Cancel --
        act_row = QHBoxLayout()
        self.btn_start = QPushButton("▶  Start Conversion")
        self.btn_start.setObjectName("startBtn")
        self.btn_cancel = QPushButton("Cancel")
        self.btn_cancel.setEnabled(False)
        self.btn_cancel.clicked.connect(self._cancel_conversion)
        self.btn_start.clicked.connect(self._start_conversion)
        act_row.addWidget(self.btn_start)
        act_row.addWidget(self.btn_cancel)
        right_lay.addLayout(act_row)

        self.setStyleSheet(
            """
            #startBtn {
                font-size: 14px; font-weight: bold; padding: 10px;
                background: #4a90d9; color: white;
                border-radius: 5px; border: none;
            }
            #startBtn:hover { background: #357abd; }
            #startBtn:disabled { background: #ccc; color: #666; }
            """
        )

        # -- Progress --
        self.progress_bar = QProgressBar()
        right_lay.addWidget(self.progress_bar)

        # -- Log --
        right_lay.addWidget(QLabel("Log:"))
        self.log_edit = QTextEdit()
        self.log_edit.setReadOnly(True)
        self.log_edit.setMaximumHeight(160)
        right_lay.addWidget(self.log_edit)

        # -- Results --
        right_lay.addWidget(QLabel("Results:"))
        self.result_list = QListWidget()
        right_lay.addWidget(self.result_list, 1)

        splitter.addWidget(right)
        splitter.setSizes([400, 560])

    # ── Config ↔ UI sync ───────────────────────────────────────────

    def _toggle_api_key(self):
        visible = self.combo_ocr.currentData() == OCREngine.GOOGLE_VISION
        self.api_key_widget.setVisible(visible)

    def _restore_ui_from_config(self):
        """Push saved config values into the widgets."""
        c = self.config
        (self.rb_individual if c.pdf_mode == PDFMode.INDIVIDUAL
         else self.rb_combined).setChecked(True)
        self.combo_color.setCurrentIndex(list(ColorMode).index(c.color_mode))
        self.combo_ocr.setCurrentIndex(list(OCREngine).index(c.ocr_engine))
        self.api_key_edit.setText(c.google_api_key)
        self.spin_dpi.setValue(c.dpi)
        self.slider_quality.setValue(c.jpeg_quality)
        self.edit_pattern.setText(c.filename_pattern)
        self.edit_output.setText(str(c.output_dir))

    def _collect_config(self) -> ProcessingConfig:
        """Read widget values → config object (and persist)."""
        c = self.config
        c.pdf_mode = (
            PDFMode.INDIVIDUAL
            if self.rb_individual.isChecked()
            else PDFMode.COMBINED
        )
        c.color_mode = self.combo_color.currentData()
        c.ocr_engine = self.combo_ocr.currentData()
        c.google_api_key = self.api_key_edit.text().strip()
        c.dpi = self.spin_dpi.value()
        c.jpeg_quality = self.slider_quality.value()
        c.filename_pattern = self.edit_pattern.text().strip()
        c.output_dir = Path(self.edit_output.text().strip())
        c.save()
        return c

    # ── File management ──────────────────────────────────────────────

    def _on_dropped(self, paths: list[Path]):
        added = collect_images(paths)
        if not added:
            return
        self._image_paths = sorted(set(self._image_paths + added))
        self._refresh_file_list()

    def _pick_files(self):
        files, _ = QFileDialog.getOpenFileNames(
            self, "Select receipt images", "", IMAGE_FILTERS
        )
        if files:
            self._on_dropped([Path(f) for f in files])

    def _pick_folder(self):
        folder = QFileDialog.getExistingDirectory(
            self, "Select folder with receipt images"
        )
        if folder:
            self._on_dropped([Path(folder)])

    def _clear_list(self):
        self._image_paths.clear()
        self._refresh_file_list()

    def _remove_selected(self):
        for item in self.file_list.selectedItems():
            p: Path = item.data(Qt.UserRole)
            if p in self._image_paths:
                self._image_paths.remove(p)
        self._refresh_file_list()

    def _refresh_file_list(self):
        self.file_list.clear()
        for p in self._image_paths:
            item = QListWidgetItem(p.name)
            item.setData(Qt.UserRole, p)
            item.setToolTip(str(p))
            try:
                pm = QPixmap(str(p))
                if not pm.isNull():
                    item.setIcon(
                        pm.scaled(
                            48, 48,
                            Qt.KeepAspectRatio,
                            Qt.SmoothTransformation,
                        )
                    )
            except Exception:
                pass
            self.file_list.addItem(item)
        self.lbl_count.setText(f"{len(self._image_paths)} image(s)")

    def _pick_output(self):
        d = QFileDialog.getExistingDirectory(
            self, "Select output directory",
            str(self.config.output_dir),
        )
        if d:
            self.edit_output.setText(d)

    # ── Processing ───────────────────────────────────────────────────

    def _start_conversion(self):
        if not self._image_paths:
            QMessageBox.information(
                self, "No images", "Add receipt images first."
            )
            return

        config = self._collect_config()

        if (
            config.ocr_engine == OCREngine.GOOGLE_VISION
            and not config.google_api_key
        ):
            QMessageBox.warning(
                self,
                "Missing API key",
                "Google Vision requires an API key.\n"
                "Enter one or switch to Tesseract.",
            )
            return

        self.btn_start.setEnabled(False)
        self.btn_cancel.setEnabled(True)
        self.log_edit.clear()
        self.result_list.clear()
        self.progress_bar.setValue(0)

        self.log_edit.append(
            f"Processing {len(self._image_paths)} receipt(s)…\n"
            f"  PDF mode : {config.pdf_mode.value}\n"
            f"  Color    : {config.color_mode.value}\n"
            f"  OCR      : {config.ocr_engine.value}\n"
            f"  DPI      : {config.dpi}   Quality : {config.jpeg_quality}\n"
            f"{'─' * 50}"
        )

        self._worker = ProcessingWorker(self._image_paths, config)
        self._worker.progress.connect(self._on_progress)
        self._worker.log.connect(lambda m: self.log_edit.append(m))
        self._worker.results_ready.connect(self._on_results)
        self._worker.done.connect(self._on_done)
        self._worker.start()

    def _cancel_conversion(self):
        if self._worker:
            self._worker.cancel()

    def _on_progress(self, done: int, total: int, msg: str):
        self.progress_bar.setMaximum(total)
        self.progress_bar.setValue(done)
        self.statusBar().showMessage(msg)

    def _on_results(self, results: list[ReceiptResult]):
        self._results = results
        config = self._collect_config()
        config.output_dir.mkdir(parents=True, exist_ok=True)

        if config.pdf_mode == PDFMode.COMBINED:
            self._save_combined(config, results)
        else:
            self._save_individual(config, results)

    def _save_combined(self, config: ProcessingConfig,
                       results: list[ReceiptResult]):
        data_list = [
            (r.compressed_image, r.width, r.height)
            for r in results
            if r.success
        ]
        if not data_list:
            self.log_edit.append("⚠ No successful receipts to combine.")
            return

        pdf_bytes = images_to_pdf(data_list)
        stamp = datetime.now().strftime("%Y%m%d_%H%M")
        fname = sanitize_filename(f"receipts_{stamp}.pdf")
        out = config.output_dir / fname
        out.write_bytes(pdf_bytes)
        size_kb = len(pdf_bytes) / 1024

        self.result_list.addItem(f"📄 {fname}  ({size_kb:.0f} KB)")
        self.log_edit.append(f"\n✅ Saved: {out}")

    def _save_individual(self, config: ProcessingConfig,
                         results: list[ReceiptResult]):
        saved = 0
        for r in results:
            if not r.success or not r.compressed_image:
                self.result_list.addItem(
                    f"⚠ {r.source_path.name}: FAILED — {r.error}"
                )
                continue

            pdf_bytes = images_to_pdf(
                [(r.compressed_image, r.width, r.height)]
            )
            out = config.output_dir / r.filename

            # Avoid overwriting existing files
            counter = 1
            stem = out.stem
            while out.exists():
                out = config.output_dir / f"{stem}_{counter}{out.suffix}"
                counter += 1

            out.write_bytes(pdf_bytes)
            size_kb = len(pdf_bytes) / 1024
            self.result_list.addItem(
                f"📄 {out.name}  ({size_kb:.0f} KB)"
            )
            saved += 1

        self.log_edit.append(
            f"\n✅ {saved}/{len(results)} receipts "
            f"saved to {config.output_dir}"
        )

    def _on_done(self):
        self.btn_start.setEnabled(True)
        self.btn_cancel.setEnabled(False)
        self.statusBar().showMessage(
            f"Done — {len(self._results)} receipt(s) processed"
        )
