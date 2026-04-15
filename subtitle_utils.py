#!/usr/bin/env python3
"""
subtitle_utils.py — SRT Subtitle Helpers
Utility functions for parsing, validating, and re-serialising SRT files.

These helpers are NOT called directly by the GUI — the GUI works with
raw SRT text (users edit it in the ScrolledText widget).  These utilities
are provided for:
  • Unit testing
  • Future tooling (e.g. a standalone SRT fixer script)
  • Programmatic access when you need structured subtitle data

SRT format recap:
─────────────────
  1
  00:00:01,000 --> 00:00:04,500
  Hello, world!

  2
  00:00:05,200 --> 00:00:08,000
  שלום עולם

  (blank line between entries)
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterator


# ── Data model ────────────────────────────────────────────────────────────────


@dataclass
class SubtitleEntry:
    """One subtitle entry (a single numbered block in an SRT file)."""

    index: int
    start_ms: int          # start time in milliseconds
    end_ms: int            # end   time in milliseconds
    text: str              # subtitle text (may contain newlines)

    # ── Derived properties ─────────────────────────────────────────────────

    @property
    def start_ts(self) -> str:
        """Start time as SRT timestamp string (HH:MM:SS,mmm)."""
        return _ms_to_ts(self.start_ms)

    @property
    def end_ts(self) -> str:
        """End time as SRT timestamp string (HH:MM:SS,mmm)."""
        return _ms_to_ts(self.end_ms)

    @property
    def duration_ms(self) -> int:
        return max(0, self.end_ms - self.start_ms)

    def to_srt_block(self) -> str:
        """Serialise this entry back to a well-formed SRT block (no trailing newline)."""
        return f"{self.index}\n{self.start_ts} --> {self.end_ts}\n{self.text}"

    def __str__(self) -> str:
        return self.to_srt_block()


# ── SRT timestamp helpers ─────────────────────────────────────────────────────

#  Regex for a single SRT timestamp: HH:MM:SS,mmm
_TS_PATTERN = re.compile(
    r"(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})"
)

#  Regex for a full timestamp line: <ts> --> <ts>
_TS_LINE_PATTERN = re.compile(
    r"(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})"
    r"\s*-->\s*"
    r"(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})"
)


def _ts_to_ms(ts: str) -> int:
    """Convert an SRT timestamp string to milliseconds."""
    m = _TS_PATTERN.match(ts.strip())
    if not m:
        raise ValueError(f"Invalid SRT timestamp: {ts!r}")
    h, mn, s, ms_raw = (int(g) for g in m.groups())
    # Normalise 1–3 digit milliseconds to exactly 3 digits
    ms = int(str(ms_raw).ljust(3, "0"))
    return (h * 3600 + mn * 60 + s) * 1000 + ms


def _ms_to_ts(total_ms: int) -> str:
    """Convert milliseconds to an SRT timestamp string (HH:MM:SS,mmm)."""
    total_ms = max(0, total_ms)
    ms = total_ms % 1000
    total_s = total_ms // 1000
    s = total_s % 60
    total_m = total_s // 60
    mn = total_m % 60
    h = total_m // 60
    return f"{h:02d}:{mn:02d}:{s:02d},{ms:03d}"


# ── Parsing ───────────────────────────────────────────────────────────────────


def parse_srt(content: str) -> list[SubtitleEntry]:
    """
    Parse an SRT string into a list of :class:`SubtitleEntry` objects.

    Tolerates:
      - Windows (\\r\\n) and Unix (\\n) line endings
      - Missing or incorrect index numbers (re-numbered automatically)
      - Comma or dot as the millisecond separator (both ``00:00:01,500``
        and ``00:00:01.500`` are accepted)
      - Extra blank lines between blocks
    """
    content = content.replace("\r\n", "\n").replace("\r", "\n")
    blocks = re.split(r"\n{2,}", content.strip())

    entries: list[SubtitleEntry] = []
    counter = 1

    for block in blocks:
        lines = [ln.rstrip() for ln in block.strip().split("\n")]
        if not lines:
            continue

        # Skip the (optional) index line — we re-number anyway
        # Detect the timestamp line
        ts_line_idx = None
        for i, ln in enumerate(lines):
            if _TS_LINE_PATTERN.search(ln):
                ts_line_idx = i
                break

        if ts_line_idx is None:
            continue  # block has no timestamp → skip

        ts_match = _TS_LINE_PATTERN.search(lines[ts_line_idx])
        start_ms = _ts_to_ms(ts_match.group(1))
        end_ms   = _ts_to_ms(ts_match.group(2))

        # Everything after the timestamp line is the subtitle text
        text_lines = lines[ts_line_idx + 1:]
        text = "\n".join(text_lines).strip()

        if not text:
            continue  # no text → skip empty entry

        entries.append(SubtitleEntry(
            index=counter,
            start_ms=start_ms,
            end_ms=end_ms,
            text=text,
        ))
        counter += 1

    return entries


def load_srt(path: str | Path) -> list[SubtitleEntry]:
    """Read an SRT file from disk and return parsed entries."""
    with open(path, encoding="utf-8-sig") as fh:   # utf-8-sig strips optional BOM
        return parse_srt(fh.read())


# ── Serialisation ─────────────────────────────────────────────────────────────


def entries_to_srt(entries: list[SubtitleEntry]) -> str:
    """Serialise a list of entries to a complete, valid SRT string."""
    return "\n\n".join(e.to_srt_block() for e in entries) + "\n"


def save_srt(entries: list[SubtitleEntry], path: str | Path) -> None:
    """Write entries to an SRT file (UTF-8, no BOM)."""
    Path(path).write_text(entries_to_srt(entries), encoding="utf-8")


# ── Iteration / filtering helpers ─────────────────────────────────────────────


def iter_entries(content: str) -> Iterator[SubtitleEntry]:
    """Yield parsed :class:`SubtitleEntry` objects one at a time."""
    yield from parse_srt(content)


def filter_by_time(
    entries: list[SubtitleEntry],
    start_ms: int = 0,
    end_ms: int | None = None,
) -> list[SubtitleEntry]:
    """Return entries whose start time falls within [start_ms, end_ms)."""
    result = [e for e in entries if e.start_ms >= start_ms]
    if end_ms is not None:
        result = [e for e in result if e.start_ms < end_ms]
    return result


def shift_timestamps(
    entries: list[SubtitleEntry],
    delta_ms: int,
) -> list[SubtitleEntry]:
    """
    Return a new list with every timestamp shifted by *delta_ms* milliseconds.
    Negative delta_ms shifts backwards (clamps to 0).
    """
    from dataclasses import replace  # Python 3.10+

    shifted = []
    for e in entries:
        new_start = max(0, e.start_ms + delta_ms)
        new_end   = max(new_start, e.end_ms + delta_ms)
        shifted.append(replace(e, start_ms=new_start, end_ms=new_end))
    return shifted


def validate_srt(content: str) -> list[str]:
    """
    Return a list of human-readable warning strings for common SRT issues.
    An empty list means the SRT is clean.

    Checks performed:
      - End time is after start time
      - No overlapping entries
      - No empty text
    """
    warnings: list[str] = []
    entries = parse_srt(content)

    for i, e in enumerate(entries):
        if e.end_ms <= e.start_ms:
            warnings.append(
                f"Entry {e.index}: end time ({e.end_ts}) ≤ start time ({e.start_ts})"
            )
        if not e.text.strip():
            warnings.append(f"Entry {e.index}: empty subtitle text")
        if i > 0:
            prev = entries[i - 1]
            if e.start_ms < prev.end_ms:
                warnings.append(
                    f"Entries {prev.index} and {e.index} overlap: "
                    f"{prev.end_ts} > {e.start_ts}"
                )

    return warnings
