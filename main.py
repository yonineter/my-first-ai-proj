#!/usr/bin/env python3
"""
main.py — Hebrew Video Editor
Entry point for the macOS desktop application.

Run with:
    python main.py
"""

import sys
import os

# ── Python version guard ──────────────────────────────────────────────────────
if sys.version_info < (3, 10):
    print("Error: Python 3.10 or higher is required.")
    sys.exit(1)

# ── Dependency check (friendly error before Tkinter window opens) ─────────────
def check_dependencies() -> list[str]:
    """Return a list of missing pip packages."""
    missing = []
    try:
        import whisper  # noqa: F401
    except ImportError:
        missing.append("openai-whisper")
    try:
        import torch  # noqa: F401
    except ImportError:
        missing.append("torch")
    try:
        import numpy  # noqa: F401
    except ImportError:
        missing.append("numpy")
    return missing


def check_ffmpeg() -> bool:
    """Return True if ffmpeg is on PATH."""
    import shutil
    return shutil.which("ffmpeg") is not None


def main() -> None:
    missing = check_dependencies()
    if missing:
        print("=" * 60)
        print("Missing Python dependencies. Please run:")
        print(f"  pip install {' '.join(missing)}")
        print("=" * 60)
        sys.exit(1)

    if not check_ffmpeg():
        print("=" * 60)
        print("FFmpeg not found on PATH. Install it with:")
        print("  brew install ffmpeg")
        print("Then restart your terminal and run the app again.")
        print("=" * 60)
        sys.exit(1)

    # All clear — launch the GUI
    import tkinter as tk
    from app import VideoEditorApp

    root = tk.Tk()
    app = VideoEditorApp(root)          # noqa: F841
    root.protocol("WM_DELETE_WINDOW", app.on_close)
    root.mainloop()


if __name__ == "__main__":
    main()
