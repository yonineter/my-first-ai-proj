# Hebrew Video Editor

A local macOS desktop app (Python + Tkinter) that:

1. **Detects and removes silent/dead segments** from a video
2. **Transcribes Hebrew speech** with OpenAI Whisper (runs fully offline)
3. **Lets you edit subtitles** before the final export
4. **Burns the subtitles into the video** with FFmpeg

---

## Project structure

```
.
├── main.py            Entry point — dependency checks, then launches GUI
├── app.py             Tkinter GUI and pipeline orchestration
├── transcriber.py     Whisper wrapper (lazy model loading, SRT generation)
├── video_processor.py Pure-FFmpeg: silence detection, removal, subtitle burning
├── subtitle_utils.py  SRT parse / validate / serialise helpers
└── requirements.txt   Python dependencies
```

---

## Prerequisites

### 1. Python 3.10 or higher

```bash
python3 --version
```

If below 3.10, install via [python.org](https://www.python.org/downloads/) or Homebrew:

```bash
brew install python@3.11
```

### 2. FFmpeg

FFmpeg is used for silence detection, video trimming, and subtitle rendering.

```bash
brew install ffmpeg
```

Verify:

```bash
ffmpeg -version
```

---

## Installation

```bash
# 1. Clone / download the project
cd /path/to/hebrew-video-editor

# 2. (Recommended) Create and activate a virtual environment
python3 -m venv .venv
source .venv/bin/activate

# 3. Install Python dependencies
pip install -r requirements.txt
```

> **First run note:** Whisper downloads the model weights on first use.
> - `tiny`  ≈  75 MB  — fastest, less accurate
> - `base`  ≈ 145 MB  — good balance (default)
> - `small` ≈ 480 MB  — more accurate, ~3× slower
> - `medium`≈ 1.5 GB  — best accuracy, requires ≥8 GB RAM

---

## Running the app

```bash
python main.py
```

---

## Usage walkthrough

| Step | What to do |
|------|-----------|
| **1** | Click **Select Video…** and pick an `.mp4`, `.mov`, etc. |
| **2** | Adjust **Settings** if needed (threshold, silence length, font size, model). |
| **3** | Click **Process Video** — the app will remove silence and transcribe Hebrew speech. Status messages appear at the bottom. |
| **4** | The **Subtitle Editor** populates with the generated SRT. Edit any subtitle text directly in the box. |
| **5** | Click **Save SRT** to persist your edits to disk at any time. |
| **6** | Click **Render Final Video** — FFmpeg burns the (edited) subtitles in and saves `<originalname>_edited.mp4` next to the source file. |

---

## Output files

All output files are written to the **same folder as the original video**:

| File | Description |
|------|-------------|
| `<name>_processed.mp4` | Silence-removed intermediate video |
| `<name>.srt`           | Editable subtitle file (UTF-8) |
| `<name>_edited.mp4`    | **Final output** with burned-in subtitles |

---

## Settings reference

| Setting | Default | Description |
|---------|---------|-------------|
| Silence threshold (dB) | `-40` | Audio below this level is treated as silence. Lower = stricter (more is kept). |
| Min silence length (s) | `1.0` | Silences shorter than this are ignored. |
| Subtitle font size | `24` | Font size (pt) of burned-in subtitles. |
| Whisper model | `base` | `tiny` / `base` / `small` / `medium`. |

---

## Troubleshooting

**`ffmpeg: command not found`**
```bash
brew install ffmpeg
# Then restart Terminal
```

**`ModuleNotFoundError: No module named 'whisper'`**
```bash
pip install openai-whisper
```

**No subtitles generated / empty SRT**
- Ensure the video contains audible Hebrew speech.
- Try a larger model (e.g. `small`).
- Check that the video's audio track is not muted.

**Hebrew text renders as boxes in the final video**
- Make sure FFmpeg was built with FriBidi support: `ffmpeg -filters | grep ass`
- Reinstall FFmpeg: `brew reinstall ffmpeg`

**App freezes during processing**
- Processing is intentionally run in a background thread — the progress bar should stay animated.
- For very long videos (>30 min), allow extra time.

---

## Apple Silicon (M1/M2/M3) — optional GPU acceleration

Whisper can use the Apple MPS backend for faster inference:

```bash
pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cpu
```

MPS acceleration is enabled automatically by Whisper when available.
