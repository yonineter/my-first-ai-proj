# Hebrew Video Editor with Remotion

Adds white bold Hebrew subtitles (with black outline) and cuts silent segments from your video.

## Setup

### 1. Copy your video

```bash
cp ~/Downloads/סרטון\ ניסיון\ לקלוד.MOV public/video.MOV
```

### 2. Detect silence and get keep-segments

```bash
node --loader ts-node/esm scripts/detect-silence.mts
```

This writes `public/silence.json` and prints the `durationInFrames` value you need.

**Update `src/VideoWithSubtitles.tsx`** — set `videoMetadata.durationInFrames` to the printed value.

### 3. Transcribe Hebrew audio

```bash
node --loader ts-node/esm scripts/transcribe.mts
```

This downloads Whisper.cpp (first time only) and writes `public/captions.json`.

### 4. Preview in Remotion Studio

```bash
npm start
```

Open http://localhost:3000 to preview the result.

### 5. Render final video

```bash
npm run build
```

Output: `out/video.mp4`

---

## Output files

| File | Description |
|------|-------------|
| `public/silence.json` | Keep-segments after removing silence |
| `public/captions.json` | Hebrew captions from Whisper |
| `out/video.mp4` | Final rendered video |
