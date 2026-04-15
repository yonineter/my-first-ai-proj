#!/usr/bin/env python3
"""
transcriber.py — Whisper Speech-to-Text
Loads an OpenAI Whisper model locally (no API key required) and
transcribes audio/video to Hebrew text with SRT-formatted timestamps.

Key design choices:
  - Lazy model loading: the model is only downloaded/loaded on first call.
  - Model reuse: if the same size is requested again the loaded model is reused.
  - Segment-level SRT: each Whisper segment becomes one subtitle entry.
    For finer granularity you can switch to word_timestamps=True and chunk
    the word list into lines — but segment-level is robust and fast.
"""

from __future__ import annotations

import os
from typing import Any


class Transcriber:
    """Wraps OpenAI Whisper for Hebrew speech-to-text."""

    def __init__(self) -> None:
        self._model: Any | None = None
        self._loaded_size: str | None = None

    # ── Public API ────────────────────────────────────────────────────────────

    def transcribe(
        self,
        media_path: str,
        model_size: str = "base",
        language: str = "he",
    ) -> dict:
        """
        Transcribe the audio track of *media_path* using Whisper.

        Parameters
        ----------
        media_path:  Path to a video or audio file that FFmpeg can read.
        model_size:  Whisper model variant — 'tiny', 'base', 'small', 'medium'.
                     Larger = more accurate but slower and more RAM.
        language:    BCP-47 language code.  'he' = Hebrew.

        Returns
        -------
        The raw Whisper result dict:
          {
            "text":     full transcript as a single string,
            "segments": [{"id", "start", "end", "text", ...}, ...],
            "language": detected/forced language,
          }
        """
        self._ensure_model(model_size)

        result = self._model.transcribe(
            media_path,
            language=language,
            task="transcribe",
            verbose=False,
            # fp16=False prevents a noisy PyTorch warning on CPU-only machines
            fp16=self._fp16_available(),
        )
        return result

    def to_srt(self, result: dict, output_path: str) -> str:
        """
        Convert a Whisper result dict to SRT format, write it to *output_path*,
        and return the SRT string.

        The SRT file is UTF-8 encoded (no BOM) so FFmpeg's libass can read it.
        """
        segments = result.get("segments", [])
        srt_content = self._build_srt(segments)

        os.makedirs(os.path.dirname(output_path) if os.path.dirname(output_path) else ".",
                    exist_ok=True)
        with open(output_path, "w", encoding="utf-8") as fh:
            fh.write(srt_content)

        return srt_content

    # ── Internal helpers ──────────────────────────────────────────────────────

    def _ensure_model(self, model_size: str) -> None:
        """Load the Whisper model if it is not already loaded."""
        if self._model is not None and self._loaded_size == model_size:
            return  # already loaded

        try:
            import whisper  # type: ignore[import]
        except ImportError as exc:
            raise ImportError(
                "openai-whisper is not installed.\n"
                "Run:  pip install openai-whisper"
            ) from exc

        # load_model downloads the weights on first call (~145 MB for 'base')
        self._model = whisper.load_model(model_size)
        self._loaded_size = model_size

    @staticmethod
    def _fp16_available() -> bool:
        """Return True only when a CUDA GPU is available (fp16 is a no-op on CPU)."""
        try:
            import torch  # type: ignore[import]
            return torch.cuda.is_available()
        except ImportError:
            return False

    @staticmethod
    def _build_srt(segments: list[dict]) -> str:
        """
        Convert a list of Whisper segment dicts into a valid SRT string.

        SRT format:
            <index>
            HH:MM:SS,mmm --> HH:MM:SS,mmm
            <text>
            <blank line>
        """
        blocks: list[str] = []
        counter = 1

        for seg in segments:
            text = seg.get("text", "").strip()
            if not text:
                continue  # skip empty segments (can happen at start/end of file)

            start_ts = Transcriber._fmt_ts(seg["start"])
            end_ts   = Transcriber._fmt_ts(seg["end"])

            # Guard: end must be strictly after start
            if seg["end"] <= seg["start"]:
                end_adjusted = seg["start"] + 0.5
                end_ts = Transcriber._fmt_ts(end_adjusted)

            blocks.append(f"{counter}\n{start_ts} --> {end_ts}\n{text}\n")
            counter += 1

        return "\n".join(blocks)

    @staticmethod
    def _fmt_ts(seconds: float) -> str:
        """
        Convert a float number of seconds to SRT timestamp format.

        Examples:
            0.0   → "00:00:00,000"
            93.75 → "00:01:33,750"
        """
        if seconds < 0:
            seconds = 0.0

        total_ms  = round(seconds * 1000)
        ms        = total_ms % 1000
        total_sec = total_ms // 1000
        secs      = total_sec % 60
        total_min = total_sec // 60
        mins      = total_min % 60
        hours     = total_min // 60

        return f"{hours:02d}:{mins:02d}:{secs:02d},{ms:03d}"
