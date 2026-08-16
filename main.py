#!/usr/bin/env python3
"""Receipt Scanner → PDF — Qt6 GUI application."""

import sys
from pathlib import Path

# Ensure sibling modules are importable regardless of cwd
sys.path.insert(0, Path(__file__).resolve().parent)

from PySide6.QtWidgets import QApplication

from config import ProcessingConfig
from ui_main import MainWindow


def main():
    app = QApplication(sys.argv)
    app.setApplicationName("Receipt Scanner")
    app.setQuitOnLastWindowClosed(True)
    window = MainWindow()
    window.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
