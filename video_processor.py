#!/usr/bin/env python3
"""
video_processor.py — Pure-FFmpeg Video Processing
All heavy lifting is delegated to FFmpeg subprocesses so there is no
dependency on MoviePy (which has frequent breaking API changes).

Three public operations:
  1. detect_silence()  — use FFmpeg's silencedetect filter → list of (start, end)
  2. remove_silence()  — use FFmpeg trim/concat filter → new video without gaps
  3. burn_subtitles()  — use FFmpeg subtitles filter → final video with captions

Hebrew rendering notes
─────────────────────
FFmpeg uses the libass subtitle renderer which supports Unicode BiDi through
the FriBidi library.  Homebrew's ffmpeg tap ships with FriBidi, so Hebrew text
renders right-to-left correctly in the output video as long as the SRT file
is UTF-8 encoded (which this app guarantees).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from typing import Sequence


# ── helpers ───────────────────────────────────────────────────────────────────


def _run(cmd: list[str], label: str = "FFmpeg") -> subprocess.CompletedProcess:
    """
    Run *cmd* and raise a RuntimeError with the last 2000 chars of stderr
    if the process exits with a non-zero code.
    """
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        tail = result.stderr[-2000:].strip()
        raise RuntimeError(f"{label} failed (exit {result.returncode}):\n{tail}")
    return result


def _ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def _ffprobe_available() -> bool:
    return shutil.which("ffprobe") is not None


# ── Main class ────────────────────────────────────────────────────────────────


class VideoProcessor:
    """FFmpeg-backed video processor."""

    def __init__(self) -> None:
        if not _ffmpeg_available():
            raise EnvironmentError(
                "ffmpeg not found on PATH.\n"
                "Install it with:  brew install ffmpeg\n"
                "Then restart your terminal."
            )

    # ── 1. Silence detection ──────────────────────────────────────────────────

    def detect_silence(
        self,
        video_path: str,
        threshold_db: int = -40,
        min_duration: float = 1.0,
    ) -> list[tuple[float, float]]:
        """
        Return a list of (start_sec, end_sec) pairs representing silent regions.

        Uses FFmpeg's ``silencedetect`` audio filter which scans the audio
        stream in a single pass — no temporary files needed.

        Parameters
        ----------
        threshold_db:  Loudness level in dB below which audio is 'silent'.
                       Typical range: -60 (very quiet) to -30 (noticeable hum).
        min_duration:  A silent stretch shorter than this (seconds) is ignored.
        """
        cmd = [
            "ffmpeg", "-i", video_path,
            # Route the audio through silencedetect, discard the video output
            "-af", f"silencedetect=noise={threshold_db}dB:d={min_duration}",
            "-f", "null", "-",
        ]

        # silencedetect writes to stderr, not stdout
        result = subprocess.run(cmd, capture_output=True, text=True)
        output = result.stderr

        starts = [float(x) for x in re.findall(r"silence_start:\s*([0-9.]+)", output)]
        ends   = [float(x) for x in re.findall(r"silence_end:\s*([0-9.]+)", output)]

        pairs: list[tuple[float, float]] = []

        for s, e in zip(starts, ends):
            pairs.append((s, e))

        # If the last silence extends to the very end of the file,
        # FFmpeg only emits silence_start but no matching silence_end.
        if len(starts) > len(ends):
            duration = self._video_duration(video_path)
            pairs.append((starts[-1], duration))

        return pairs

    # ── 2. Silence removal ────────────────────────────────────────────────────

    def remove_silence(
        self,
        video_path: str,
        silent_segs: list[tuple[float, float]],
        output_path: str,
    ) -> str:
        """
        Cut out every silent segment and concatenate the remainder.

        Strategy — FFmpeg ``filter_complex`` with trim/atrim + concat:
          • All processing happens in a single FFmpeg invocation.
          • No intermediate files required.
          • Video is re-encoded to libx264/aac so the concat is seamless.

        If *silent_segs* is empty the source file is copied unchanged.

        Returns the path of the output file.
        """
        if not silent_segs:
            # Nothing to remove — fast copy
            shutil.copy2(video_path, output_path)
            return output_path

        duration = self._video_duration(video_path)
        keep = self._invert_segments(silent_segs, duration)

        if not keep:
            shutil.copy2(video_path, output_path)
            return output_path

        # ── Single-segment fast path (just trim, no concat) ───────────────────
        if len(keep) == 1:
            s, e = keep[0]
            _run([
                "ffmpeg", "-y",
                "-i", video_path,
                "-ss", f"{s:.6f}", "-to", f"{e:.6f}",
                "-c:v", "libx264", "-crf", "18", "-preset", "medium",
                "-c:a", "aac", "-b:a", "192k",
                output_path,
            ], "FFmpeg trim")
            return output_path

        # ── Multi-segment path: filter_complex trim+concat ────────────────────
        # For very large numbers of segments (>80) the filter string can exceed
        # shell limits; fall back to the temp-file concat strategy in that case.
        if len(keep) <= 80:
            return self._remove_via_filter_complex(video_path, keep, output_path)
        else:
            return self._remove_via_temp_concat(video_path, keep, output_path)

    # ── 3. Subtitle burning ───────────────────────────────────────────────────

    def burn_subtitles(
        self,
        video_path: str,
        srt_path: str,
        output_path: str,
        font_size: int = 24,
    ) -> str:
        """
        Burn *srt_path* subtitles into *video_path* and write *output_path*.

        Uses FFmpeg's ``subtitles`` video filter backed by libass.
        The ``force_style`` argument controls the visual appearance.

        Font choice: Arial ships on every macOS installation and fully
        supports Hebrew Unicode characters.
        """
        # FFmpeg filter syntax requires certain characters in file paths to be
        # escaped: colons, backslashes, and single quotes.
        srt_escaped = (
            srt_path
            .replace("\\", "\\\\")
            .replace("'",  "\\'")
            .replace(":",  "\\:")
        )

        subtitle_filter = (
            f"subtitles='{srt_escaped}'"
            f":force_style='FontName=Arial"
            f",FontSize={font_size}"
            f",Alignment=2"        # bottom-center
            f",MarginV=25"         # pixels from the bottom edge
            f",PrimaryColour=&H00FFFFFF&"   # white text
            f",OutlineColour=&H00000000&"   # black outline
            f",Outline=2"
            f",Shadow=1'"
        )

        _run([
            "ffmpeg", "-y",
            "-i", video_path,
            "-vf", subtitle_filter,
            "-c:v", "libx264", "-crf", "18", "-preset", "medium",
            "-c:a", "aac", "-b:a", "192k",
            output_path,
        ], "FFmpeg subtitle burn")

        return output_path

    # ── Internal helpers ──────────────────────────────────────────────────────

    @staticmethod
    def _video_duration(video_path: str) -> float:
        """Return the duration of *video_path* in seconds using ffprobe."""
        if not _ffprobe_available():
            # Fallback: rough estimate via FFmpeg
            result = subprocess.run(
                ["ffmpeg", "-i", video_path, "-f", "null", "-"],
                capture_output=True, text=True,
            )
            m = re.search(r"Duration:\s*(\d+):(\d+):([0-9.]+)", result.stderr)
            if m:
                h, mn, s = int(m.group(1)), int(m.group(2)), float(m.group(3))
                return h * 3600 + mn * 60 + s
            return 0.0

        result = subprocess.run(
            [
                "ffprobe", "-v", "quiet",
                "-show_entries", "format=duration",
                "-of", "csv=p=0",
                video_path,
            ],
            capture_output=True, text=True,
        )
        try:
            return float(result.stdout.strip())
        except ValueError:
            return 0.0

    @staticmethod
    def _invert_segments(
        silent: Sequence[tuple[float, float]],
        total: float,
    ) -> list[tuple[float, float]]:
        """
        Given silent (cut) segments and total duration, return the
        complementary list of segments to *keep*.

        Example:
            silent = [(3.0, 6.0), (12.0, 15.0)], total = 20.0
            → keep  = [(0.0, 3.0), (6.0, 12.0), (15.0, 20.0)]
        """
        keep: list[tuple[float, float]] = []
        sorted_silent = sorted(silent, key=lambda t: t[0])
        cursor = 0.0

        for s, e in sorted_silent:
            if s > cursor:
                keep.append((cursor, s))
            cursor = max(cursor, e)

        if cursor < total:
            keep.append((cursor, total))

        return keep

    def _remove_via_filter_complex(
        self,
        video_path: str,
        keep: list[tuple[float, float]],
        output_path: str,
    ) -> str:
        """
        Build an FFmpeg filter_complex expression that trims each keep-segment
        from the source and concatenates them in a single pass.

        Segment outputs are labelled [v0][a0][v1][a1]... and fed into
        the ``concat`` filter.
        """
        parts: list[str] = []
        v_labels: list[str] = []
        a_labels: list[str] = []

        for i, (s, e) in enumerate(keep):
            parts.append(
                f"[0:v]trim={s:.6f}:{e:.6f},setpts=PTS-STARTPTS[v{i}]"
            )
            parts.append(
                f"[0:a]atrim={s:.6f}:{e:.6f},asetpts=PTS-STARTPTS[a{i}]"
            )
            v_labels.append(f"[v{i}]")
            a_labels.append(f"[a{i}]")

        n = len(keep)
        interleaved = "".join(
            f"{v}{a}" for v, a in zip(v_labels, a_labels)
        )
        parts.append(f"{interleaved}concat=n={n}:v=1:a=1[vout][aout]")

        filter_complex = ";".join(parts)

        _run([
            "ffmpeg", "-y",
            "-i", video_path,
            "-filter_complex", filter_complex,
            "-map", "[vout]", "-map", "[aout]",
            "-c:v", "libx264", "-crf", "18", "-preset", "medium",
            "-c:a", "aac", "-b:a", "192k",
            output_path,
        ], "FFmpeg filter_complex concat")

        return output_path

    def _remove_via_temp_concat(
        self,
        video_path: str,
        keep: list[tuple[float, float]],
        output_path: str,
    ) -> str:
        """
        Fallback for videos with many segments (>80): write each keep-segment
        to a temp file, then concatenate with the FFmpeg concat demuxer.
        Re-encoding happens twice (once per segment, once for concat) but
        correctness is guaranteed.
        """
        with tempfile.TemporaryDirectory(prefix="hve_") as tmpdir:
            seg_paths: list[str] = []

            for i, (s, e) in enumerate(keep):
                seg_path = os.path.join(tmpdir, f"seg_{i:04d}.mp4")
                _run([
                    "ffmpeg", "-y",
                    "-i", video_path,
                    "-ss", f"{s:.6f}", "-to", f"{e:.6f}",
                    "-c:v", "libx264", "-crf", "18", "-preset", "fast",
                    "-c:a", "aac", "-b:a", "192k",
                    seg_path,
                ], f"FFmpeg segment {i}")
                seg_paths.append(seg_path)

            # Build concat list
            list_path = os.path.join(tmpdir, "concat.txt")
            with open(list_path, "w") as fh:
                for sp in seg_paths:
                    fh.write(f"file '{sp}'\n")

            _run([
                "ffmpeg", "-y",
                "-f", "concat", "-safe", "0",
                "-i", list_path,
                "-c", "copy",
                output_path,
            ], "FFmpeg concat demuxer")

        return output_path
