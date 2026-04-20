/**
 * process-video.ts
 *
 * Pre-processing pipeline — run BEFORE `npm run render`:
 *   1. Extracts 16 kHz mono WAV from public/input.mp4
 *   2. Measures audio loudness (EBU R128) to get an adaptive silence threshold
 *   3. Detects silent segments ≥ 1.2 s and writes public/silences.json
 *   4. Transcribes the audio with Whisper.cpp (multilingual, Hebrew) and
 *      writes public/captions.json
 *
 * Outputs consumed by the Remotion composition at render time.
 */

import { execSync } from "child_process";
import path from "path";
import fs from "fs";
import {
  downloadWhisperModel,
  installWhisperCpp,
  transcribe,
  toCaptions,
} from "@remotion/install-whisper-cpp";

// ── paths ─────────────────────────────────────────────────────────────────────
const ROOT = process.cwd();
const VIDEO_PATH = path.join(ROOT, "public/input.mp4");
const AUDIO_WAV_PATH = path.join(ROOT, "public/audio.wav");
const CAPTIONS_OUT = path.join(ROOT, "public/captions.json");
const SILENCES_OUT = path.join(ROOT, "public/silences.json");
const WHISPER_DIR = path.join(ROOT, "whisper.cpp");

const MIN_SILENCE_SEC = 1.2; // remove pauses longer than this
const WHISPER_MODEL = "medium"; // multilingual model — supports Hebrew
const WHISPER_VERSION = "1.5.5";

// ── types ─────────────────────────────────────────────────────────────────────
interface TimeRange {
  startMs: number;
  endMs: number;
}

export interface SilencesData {
  videoDurationMs: number;
  silences: TimeRange[];
  segments: TimeRange[]; // non-silent segments to keep
}

// ── helpers ───────────────────────────────────────────────────────────────────

function ffmpeg(args: string): string {
  return execSync(`npx remotion ffmpeg ${args} 2>&1`, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
}

function ffprobe(args: string): string {
  return execSync(`npx remotion ffprobe ${args} 2>&1`, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
}

// ── step 1: extract audio ─────────────────────────────────────────────────────

function extractAudio(): void {
  console.log("  extracting 16 kHz mono WAV …");
  execSync(
    `npx remotion ffmpeg -i "${VIDEO_PATH}" -ar 16000 -ac 1 -vn "${AUDIO_WAV_PATH}" -y`,
    { stdio: "inherit" }
  );
}

// ── step 2: video duration ────────────────────────────────────────────────────

function getVideoDurationMs(): number {
  const out = ffprobe(
    `-v quiet -print_format json -show_streams "${VIDEO_PATH}"`
  );
  const { streams } = JSON.parse(out) as {
    streams: Array<{ codec_type: string; duration?: string }>;
  };
  const video = streams.find((s) => s.codec_type === "video");
  if (!video?.duration) throw new Error("Cannot read video duration");
  return Math.round(parseFloat(video.duration) * 1000);
}

// ── step 3: adaptive silence threshold via loudnorm ───────────────────────────

function getLoudnormThreshold(): string {
  console.log("  running loudnorm …");
  const out = ffmpeg(
    `-i "${VIDEO_PATH}" -map 0:a -af loudnorm=print_format=json -f null /dev/null`
  );
  const match = out.match(/\{[\s\S]*?\}/);
  if (!match) throw new Error("loudnorm produced no JSON output");
  const data = JSON.parse(match[0]) as { input_thresh: string };
  return data.input_thresh;
}

// ── step 4: detect silences ───────────────────────────────────────────────────

function detectSilences(threshold: string, videoDurationMs: number): TimeRange[] {
  console.log(`  detecting silences (noise=${threshold} dB, min=${MIN_SILENCE_SEC}s) …`);
  const out = ffmpeg(
    `-i "${VIDEO_PATH}" -map 0:a -af "silencedetect=noise=${threshold}dB:d=${MIN_SILENCE_SEC}" -f null /dev/null`
  );

  const starts = [...out.matchAll(/silence_start:\s*([\d.]+)/g)].map((m) =>
    parseFloat(m[1])
  );
  const ends = [...out.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) =>
    parseFloat(m[1])
  );

  return starts.map((start, i) => ({
    startMs: Math.round(start * 1000),
    endMs: Math.round((ends[i] ?? videoDurationMs / 1000) * 1000),
  }));
}

// ── step 5: compute non-silent segments ───────────────────────────────────────

function computeSegments(
  silences: TimeRange[],
  videoDurationMs: number
): TimeRange[] {
  const segments: TimeRange[] = [];
  let cursor = 0;

  for (const silence of silences) {
    if (silence.startMs > cursor) {
      segments.push({ startMs: cursor, endMs: silence.startMs });
    }
    cursor = silence.endMs;
  }

  if (cursor < videoDurationMs) {
    segments.push({ startMs: cursor, endMs: videoDurationMs });
  }

  return segments;
}

// ── step 6: whisper transcription ─────────────────────────────────────────────

async function transcribeAudio(): Promise<void> {
  console.log("  installing Whisper.cpp …");
  await installWhisperCpp({ to: WHISPER_DIR, version: WHISPER_VERSION });

  console.log(`  downloading model "${WHISPER_MODEL}" …`);
  await downloadWhisperModel({ model: WHISPER_MODEL, folder: WHISPER_DIR });

  console.log("  transcribing (language: Hebrew) …");
  const whisperOutput = await transcribe({
    model: WHISPER_MODEL,
    whisperPath: WHISPER_DIR,
    whisperCppVersion: WHISPER_VERSION,
    inputPath: AUDIO_WAV_PATH,
    tokenLevelTimestamps: true,
    language: "he",
  });

  const { captions } = toCaptions({ whisperCppOutput: whisperOutput });
  fs.writeFileSync(CAPTIONS_OUT, JSON.stringify(captions, null, 2));
  console.log(`  ✓ ${captions.length} captions → public/captions.json`);
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  if (!fs.existsSync(VIDEO_PATH)) {
    throw new Error(`Input video not found: ${VIDEO_PATH}\nPlace your video at public/input.mp4 and re-run.`);
  }

  console.log("\n▶ Step 1/3 — Extract audio");
  extractAudio();

  console.log("\n▶ Step 2/3 — Silence detection");
  const videoDurationMs = getVideoDurationMs();
  console.log(`  video duration: ${(videoDurationMs / 1000).toFixed(2)} s`);
  const threshold = getLoudnormThreshold();
  console.log(`  loudness threshold: ${threshold} dB`);
  const silences = detectSilences(threshold, videoDurationMs);
  const segments = computeSegments(silences, videoDurationMs);

  console.log(`  silences found: ${silences.length}`);
  console.log(`  non-silent segments: ${segments.length}`);
  const keptMs = segments.reduce((s, seg) => s + (seg.endMs - seg.startMs), 0);
  console.log(
    `  kept: ${(keptMs / 1000).toFixed(2)} s / ${(videoDurationMs / 1000).toFixed(2)} s`
  );

  const silencesData: SilencesData = { videoDurationMs, silences, segments };
  fs.writeFileSync(SILENCES_OUT, JSON.stringify(silencesData, null, 2));
  console.log("  ✓ public/silences.json");

  console.log("\n▶ Step 3/3 — Hebrew transcription (Whisper.cpp)");
  await transcribeAudio();

  console.log("\n✅ Pre-processing complete!");
  console.log("   Next: npm run render");
}

main().catch((err) => {
  console.error("\n❌", err.message ?? err);
  process.exit(1);
});
