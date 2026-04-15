#!/usr/bin/env python3
"""
app.py — Main Application GUI
Builds the Tkinter window and orchestrates the full editing pipeline:
  1. Video selection
  2. Silence detection + removal   (background thread)
  3. Whisper transcription          (background thread)
  4. Subtitle editing               (interactive)
  5. Final render with burned subs  (background thread)
"""

import queue
import threading
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk
from tkinter.scrolledtext import ScrolledText

from transcriber import Transcriber
from video_processor import VideoProcessor


class VideoEditorApp:
    """Root application class — owns the window and all state."""

    # ── Construction ──────────────────────────────────────────────────────────

    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title("Hebrew Video Editor")
        self.root.geometry("960x780")
        self.root.minsize(820, 640)

        # ── Application state ─────────────────────────────────────────────────
        self.video_path: str | None = None          # original video chosen by user
        self.processed_video_path: str | None = None  # silence-removed video
        self.srt_path: str | None = None            # working SRT file

        self.is_processing = False                  # guard against parallel runs

        # Thread-safe message queue → status bar updates
        self._msg_queue: queue.Queue[str] = queue.Queue()

        # ── Processing back-ends ──────────────────────────────────────────────
        self.transcriber = Transcriber()
        self.video_processor = VideoProcessor()

        # ── UI ────────────────────────────────────────────────────────────────
        self._setup_styles()
        self._build_ui()

        # Poll the message queue every 100 ms
        self._drain_message_queue()

    # ── Styles ────────────────────────────────────────────────────────────────

    def _setup_styles(self) -> None:
        style = ttk.Style()
        # 'clam' renders identically across macOS versions
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass

        style.configure("TButton",      padding=6,  font=("Helvetica", 12))
        style.configure("TLabel",                   font=("Helvetica", 12))
        style.configure("Header.TLabel",            font=("Helvetica", 13, "bold"))
        style.configure("Hint.TLabel",              font=("Helvetica", 10), foreground="#888888")
        style.configure("Status.TLabel",            font=("Helvetica", 11), foreground="#444444")
        style.configure("TLabelframe.Label",        font=("Helvetica", 12, "bold"))

    # ── UI Construction ───────────────────────────────────────────────────────

    def _build_ui(self) -> None:
        """Assemble every panel of the main window."""
        root = self.root
        root.columnconfigure(0, weight=1)
        root.rowconfigure(0, weight=1)

        outer = ttk.Frame(root, padding="12")
        outer.grid(row=0, column=0, sticky="nsew")
        outer.columnconfigure(0, weight=1)
        outer.rowconfigure(3, weight=1)   # subtitle editor gets extra vertical space

        self._build_file_panel(outer, row=0)
        self._build_settings_panel(outer, row=1)
        self._build_buttons_panel(outer, row=2)
        self._build_subtitle_panel(outer, row=3)
        self._build_status_panel(outer, row=4)

    # ── Panel: File Selection ─────────────────────────────────────────────────

    def _build_file_panel(self, parent: ttk.Frame, row: int) -> None:
        frame = ttk.LabelFrame(parent, text="Video File", padding="10")
        frame.grid(row=row, column=0, sticky="ew", pady=(0, 8))
        frame.columnconfigure(1, weight=1)

        ttk.Button(frame, text="  Select Video…  ",
                   command=self.select_video).grid(row=0, column=0, padx=(0, 12))

        self._file_label_var = tk.StringVar(value="No file selected.")
        ttk.Label(frame, textvariable=self._file_label_var,
                  style="Status.TLabel").grid(row=0, column=1, sticky="w")

    # ── Panel: Settings ───────────────────────────────────────────────────────

    def _build_settings_panel(self, parent: ttk.Frame, row: int) -> None:
        frame = ttk.LabelFrame(parent, text="Settings", padding="10")
        frame.grid(row=row, column=0, sticky="ew", pady=(0, 8))

        def labeled_spin(col_label: int, label: str,
                         var: tk.Variable, from_: float, to: float,
                         inc: float = 1, width: int = 6) -> None:
            ttk.Label(frame, text=label).grid(row=0, column=col_label, sticky="w",
                                              padx=(0 if col_label == 0 else 16, 4))
            ttk.Spinbox(frame, from_=from_, to=to, increment=inc,
                        textvariable=var, width=width).grid(row=0, column=col_label + 1)

        # Silence threshold  (dB, negative)
        self.silence_threshold = tk.IntVar(value=-40)
        labeled_spin(0, "Silence threshold (dB):",
                     self.silence_threshold, -60, -20, 1, 5)

        # Minimum silence duration
        self.min_silence_dur = tk.DoubleVar(value=1.0)
        labeled_spin(2, "Min silence length (s):",
                     self.min_silence_dur, 0.5, 10.0, 0.5, 5)

        # Subtitle font size
        self.font_size = tk.IntVar(value=24)
        labeled_spin(4, "Subtitle font size:",
                     self.font_size, 14, 60, 2, 4)

        # Whisper model
        ttk.Label(frame, text="Whisper model:").grid(
            row=0, column=6, sticky="w", padx=(16, 4))
        self.model_size = tk.StringVar(value="base")
        ttk.Combobox(frame, textvariable=self.model_size,
                     values=["tiny", "base", "small", "medium"],
                     width=7, state="readonly").grid(row=0, column=7)

    # ── Panel: Action Buttons ─────────────────────────────────────────────────

    def _build_buttons_panel(self, parent: ttk.Frame, row: int) -> None:
        frame = ttk.Frame(parent)
        frame.grid(row=row, column=0, sticky="w", pady=(0, 8))

        self._btn_process = ttk.Button(
            frame, text="  Process Video  ",
            command=self.start_processing)
        self._btn_process.grid(row=0, column=0, padx=(0, 8))

        self._btn_render = ttk.Button(
            frame, text="  Render Final Video  ",
            command=self.render_final, state="disabled")
        self._btn_render.grid(row=0, column=1, padx=(0, 8))

        self._btn_save_srt = ttk.Button(
            frame, text="  Save SRT  ",
            command=self.save_srt, state="disabled")
        self._btn_save_srt.grid(row=0, column=2)

    # ── Panel: Subtitle Editor ────────────────────────────────────────────────

    def _build_subtitle_panel(self, parent: ttk.Frame, row: int) -> None:
        frame = ttk.LabelFrame(
            parent,
            text="Subtitle Editor  —  edit any subtitle text before rendering",
            padding="10")
        frame.grid(row=row, column=0, sticky="nsew", pady=(0, 8))
        frame.columnconfigure(0, weight=1)
        frame.rowconfigure(0, weight=1)

        self._subtitle_text = ScrolledText(
            frame,
            font=("Menlo", 12),   # monospace makes SRT structure clear
            wrap=tk.WORD,
            height=14,
            bg="#f8f8f8",
            relief="solid",
            borderwidth=1,
            state="disabled",
        )
        self._subtitle_text.grid(row=0, column=0, sticky="nsew")

        ttk.Label(
            frame,
            text=(
                "Tip: Hebrew text may appear left-to-right here — "
                "it will render correctly (right-to-left) in the exported video."
            ),
            style="Hint.TLabel",
        ).grid(row=1, column=0, sticky="w", pady=(6, 0))

    # ── Panel: Status Bar ─────────────────────────────────────────────────────

    def _build_status_panel(self, parent: ttk.Frame, row: int) -> None:
        frame = ttk.Frame(parent)
        frame.grid(row=row, column=0, sticky="ew")
        frame.columnconfigure(0, weight=1)

        self._status_var = tk.StringVar(value="Ready.  Select a video file to begin.")
        ttk.Label(frame, textvariable=self._status_var,
                  style="Status.TLabel").grid(row=0, column=0, sticky="w", pady=(0, 4))

        self._progress = ttk.Progressbar(frame, mode="indeterminate")
        self._progress.grid(row=1, column=0, sticky="ew")

    # ── Event Handlers ────────────────────────────────────────────────────────

    def select_video(self) -> None:
        """Open a native file dialog and store the chosen path."""
        path = filedialog.askopenfilename(
            title="Select a video file",
            filetypes=[
                ("Video files", "*.mp4 *.mov *.avi *.mkv *.m4v *.webm"),
                ("All files", "*.*"),
            ],
        )
        if not path:
            return
        self.video_path = path
        self._file_label_var.set(f"Selected: {Path(path).name}")
        self._set_status(f"Video selected: {Path(path).name}")

    def start_processing(self) -> None:
        """
        Validate state and launch the processing pipeline in a daemon thread
        so the UI stays responsive.
        """
        if not self.video_path:
            messagebox.showwarning("No video", "Please select a video file first.")
            return
        if self.is_processing:
            messagebox.showinfo("Busy", "Already processing — please wait.")
            return

        self._lock_ui()
        thread = threading.Thread(target=self._pipeline_process, daemon=True)
        thread.start()

    def render_final(self) -> None:
        """Save the edited SRT then burn subtitles into the processed video."""
        if not self.processed_video_path or not self.srt_path:
            messagebox.showwarning("Not ready", "Process a video first.")
            return
        if self.is_processing:
            messagebox.showinfo("Busy", "Already processing — please wait.")
            return

        # Flush the text-editor content to disk before rendering
        content = self._subtitle_text.get("1.0", tk.END).strip()
        if not content:
            messagebox.showwarning("Empty subtitles",
                                   "The subtitle editor is empty. "
                                   "Transcribe the video first.")
            return

        try:
            with open(self.srt_path, "w", encoding="utf-8") as fh:
                fh.write(content)
        except OSError as exc:
            messagebox.showerror("File error", f"Cannot save SRT:\n{exc}")
            return

        self._lock_ui()
        thread = threading.Thread(target=self._pipeline_render, daemon=True)
        thread.start()

    def save_srt(self) -> None:
        """Write the current editor content back to the SRT file on disk."""
        if not self.srt_path:
            messagebox.showwarning("No SRT", "No subtitle file loaded yet.")
            return
        content = self._subtitle_text.get("1.0", tk.END).strip()
        try:
            with open(self.srt_path, "w", encoding="utf-8") as fh:
                fh.write(content)
            messagebox.showinfo("Saved", f"SRT saved:\n{self.srt_path}")
        except OSError as exc:
            messagebox.showerror("File error", str(exc))

    def on_close(self) -> None:
        """Confirm quit if a background job is running."""
        if self.is_processing:
            if not messagebox.askyesno("Quit?",
                                       "Processing is still running.\n"
                                       "Quit anyway?"):
                return
        self.root.destroy()

    # ── Background Pipeline: Process ──────────────────────────────────────────

    def _pipeline_process(self) -> None:
        """
        Background thread:
          1. Detect silence with FFmpeg
          2. Remove silent segments with FFmpeg → processed video
          3. Transcribe processed video with Whisper → SRT
          4. Populate subtitle editor
        """
        try:
            vp = Path(self.video_path)
            out_dir = vp.parent
            stem = vp.stem

            # ── Step 1: Silence detection ─────────────────────────────────────
            self._queue_status("Detecting silent segments…")
            silent_segs = self.video_processor.detect_silence(
                self.video_path,
                threshold_db=self.silence_threshold.get(),
                min_duration=self.min_silence_dur.get(),
            )
            n = len(silent_segs)
            self._queue_status(
                f"Found {n} silent segment{'s' if n != 1 else ''}. "
                "Removing silence…"
            )

            # ── Step 2: Remove silence ────────────────────────────────────────
            processed_path = str(out_dir / f"{stem}_processed.mp4")
            self.video_processor.remove_silence(
                self.video_path, silent_segs, processed_path
            )
            self.processed_video_path = processed_path

            # ── Step 3: Transcription ─────────────────────────────────────────
            self._queue_status(
                "Transcribing with Whisper  "
                "(first run downloads the model — may take a few minutes)…"
            )
            result = self.transcriber.transcribe(
                processed_path,
                model_size=self.model_size.get(),
                language="he",
            )

            # ── Step 4: Save SRT ──────────────────────────────────────────────
            srt_path = str(out_dir / f"{stem}.srt")
            srt_content = self.transcriber.to_srt(result, srt_path)
            self.srt_path = srt_path

            nsubs = len(result.get("segments", []))
            self._queue_status(
                f"Done!  {nsubs} subtitle segment{'s' if nsubs != 1 else ''} generated.  "
                "Edit subtitles below, then click 'Render Final Video'."
            )

            # Update the subtitle editor on the main thread
            self.root.after(0, lambda: self._load_editor(srt_content))

        except Exception as exc:  # noqa: BLE001
            msg = str(exc)
            self._queue_status(f"Error: {msg}")
            self.root.after(0, lambda: messagebox.showerror("Processing error", msg))
        finally:
            self.root.after(0, self._unlock_ui_after_process)

    # ── Background Pipeline: Render ───────────────────────────────────────────

    def _pipeline_render(self) -> None:
        """
        Background thread:
          Burn the (edited) SRT subtitles into the processed video with FFmpeg.
        """
        try:
            original = Path(self.video_path)
            output_path = str(original.parent / f"{original.stem}_edited.mp4")

            self._queue_status("Rendering final video with burned-in subtitles…")

            self.video_processor.burn_subtitles(
                video_path=self.processed_video_path,
                srt_path=self.srt_path,
                output_path=output_path,
                font_size=self.font_size.get(),
            )

            self._queue_status(f"Render complete!  Saved → {output_path}")
            self.root.after(
                0,
                lambda: messagebox.showinfo(
                    "Done!",
                    f"Your edited video is ready:\n\n{output_path}",
                ),
            )

        except Exception as exc:  # noqa: BLE001
            msg = str(exc)
            self._queue_status(f"Render error: {msg}")
            self.root.after(0, lambda: messagebox.showerror("Render error", msg))
        finally:
            self.root.after(0, self._unlock_ui_after_render)

    # ── UI Helpers ────────────────────────────────────────────────────────────

    def _load_editor(self, srt_content: str) -> None:
        """Populate the subtitle text widget (main thread only)."""
        self._subtitle_text.config(state="normal")
        self._subtitle_text.delete("1.0", tk.END)
        self._subtitle_text.insert("1.0", srt_content.strip())

    def _lock_ui(self) -> None:
        """Disable interactive controls and start the spinner."""
        self.is_processing = True
        self._btn_process.config(state="disabled")
        self._btn_render.config(state="disabled")
        self._btn_save_srt.config(state="disabled")
        self._progress.start(10)

    def _unlock_ui_after_process(self) -> None:
        """Re-enable controls after the processing pipeline finishes."""
        self.is_processing = False
        self._progress.stop()
        self._btn_process.config(state="normal")
        if self.srt_path and self.processed_video_path:
            self._btn_render.config(state="normal")
            self._btn_save_srt.config(state="normal")

    def _unlock_ui_after_render(self) -> None:
        """Re-enable controls after the render pipeline finishes."""
        self.is_processing = False
        self._progress.stop()
        self._btn_process.config(state="normal")
        self._btn_render.config(state="normal")
        self._btn_save_srt.config(state="normal")

    def _set_status(self, message: str) -> None:
        """Update the status bar (main thread only)."""
        self._status_var.set(message)

    def _queue_status(self, message: str) -> None:
        """Thread-safe status update — posts a message to the queue."""
        self._msg_queue.put(message)

    def _drain_message_queue(self) -> None:
        """
        Drain every pending message from the queue and display the latest one.
        Rescheduled every 100 ms so it runs for the lifetime of the app.
        """
        latest = None
        try:
            while True:
                latest = self._msg_queue.get_nowait()
        except queue.Empty:
            pass
        if latest is not None:
            self._status_var.set(latest)
        self.root.after(100, self._drain_message_queue)
