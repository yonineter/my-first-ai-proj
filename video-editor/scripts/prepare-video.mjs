#!/usr/bin/env node
/**
 * prepare-video.mjs
 *
 * Usage: node scripts/prepare-video.mjs <path-to-video>
 *
 * This script:
 * 1. Copies the input video to public/
 * 2. Detects silence using FFmpeg (adaptive loudnorm threshold)
 * 3. Cuts out silence segments and produces public/video-cut.mp4
 * 4. Transcribes the cut video using Whisper.cpp (Hebrew)
 * 5. Saves captions to public/captions.json
 */

import path from "path";
import fs from "fs";
import { spawnSync } from "child_process";
import {
  downloadWhisperModel,
  installWhisperCpp,
  transcribe,
  toCaptions,
} from "@remotion/install-whisper-cpp";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

// ── Config ────────────────────────────────────────────────────────────────────
const INPUT_VIDEO = process.argv[2];
const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");
const ORIGINAL_VIDEO = path.join(PUBLIC_DIR, "video-original.MOV");
const CUT_VIDEO = path.join(PUBLIC_DIR, "video-cut.mp4");
const AUDIO_WAV = path.join(PUBLIC_DIR, "audio.wav");
const CAPTIONS_JSON = path.join(PUBLIC_DIR, "captions.json");
const WHISPER_DIR = path.join(PROJECT_ROOT, "whisper.cpp");

const SILENCE_MIN_DURATION = 0.5; // seconds – shorter silences are kept
const SILENCE_MIN_CONTENT = 0.1;  // seconds – content segments shorter than this are merged

// ── Helpers ───────────────────────────────────────────────────────────────────
function runFFmpeg(args, label = "ffmpeg") {
  console.log(`\n[${label}] npx remotion ffmpeg ${args.join(" ")}`);
  const result = spawnSync("npx", ["remotion", "ffmpeg", ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf-8",
    maxBuffer: 50 * 1024 * 1024,
    cwd: PROJECT_ROOT,
  });
  if (result.error) throw result.error;
  return { stdout: result.stdout || "", stderr: result.stderr || "", status: result.status };
}

function runFFprobe(args) {
  const result = spawnSync("npx", ["remotion", "ffprobe", ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf-8",
    cwd: PROJECT_ROOT,
  });
  if (result.error) throw result.error;
  return { stdout: result.stdout || "", stderr: result.stderr || "" };
}

// ── Validate input ────────────────────────────────────────────────────────────
if (!INPUT_VIDEO) {
  console.error(
    "Usage: node scripts/prepare-video.mjs <path-to-video>\n" +
    'Example: node scripts/prepare-video.mjs ~/Downloads/"סרטון ניסיון לקלוד.MOV"'
  );
  process.exit(1);
}

if (!fs.existsSync(INPUT_VIDEO)) {
  console.error(`Video not found: ${INPUT_VIDEO}`);
  process.exit(1);
}

fs.mkdirSync(PUBLIC_DIR, { recursive: true });

// ── Step 1: Copy video to public/ ─────────────────────────────────────────────
console.log("\n── Step 1: Copying video to public/ ─────────────────────────────");
fs.copyFileSync(INPUT_VIDEO, ORIGINAL_VIDEO);
console.log(`Copied to: ${ORIGINAL_VIDEO}`);

// ── Step 2: Get video duration ────────────────────────────────────────────────
console.log("\n── Step 2: Getting video duration ───────────────────────────────");
const probeResult = runFFprobe([
  "-v", "error",
  "-show_entries", "format=duration",
  "-of", "json",
  ORIGINAL_VIDEO,
]);
const probeData = JSON.parse(probeResult.stdout);
const totalDuration = parseFloat(probeData.format.duration);
console.log(`Total duration: ${totalDuration.toFixed(2)}s`);

// ── Step 3: Measure loudness with loudnorm ────────────────────────────────────
console.log("\n── Step 3: Measuring loudness (loudnorm) ────────────────────────");
const loudnormResult = runFFmpeg(
  ["-i", ORIGINAL_VIDEO, "-map", "0:a", "-af", "loudnorm=print_format=json", "-f", "null", "/dev/null"],
  "loudnorm"
);
const loudnormJsonMatch = loudnormResult.stderr.match(/\{[\s\S]*?"input_thresh"[\s\S]*?\}/);
if (!loudnormJsonMatch) {
  console.error("Could not parse loudnorm JSON output. stderr:\n", loudnormResult.stderr.slice(-500));
  process.exit(1);
}
const loudnormData = JSON.parse(loudnormJsonMatch[0]);
const noiseThreshold = loudnormData.input_thresh;
console.log(`Adaptive silence threshold: ${noiseThreshold} dB`);

// ── Step 4: Detect silence ────────────────────────────────────────────────────
console.log("\n── Step 4: Detecting silence segments ───────────────────────────");
const silenceResult = runFFmpeg(
  ["-i", ORIGINAL_VIDEO, "-map", "0:a",
   "-af", `silencedetect=noise=${noiseThreshold}dB:d=${SILENCE_MIN_DURATION}`,
   "-f", "null", "/dev/null"],
  "silencedetect"
);

const allLines = silenceResult.stderr;
const silenceSegments = [];
const startMatches = [...allLines.matchAll(/silence_start: ([\d.e+\-]+)/g)];
const endMatches = [...allLines.matchAll(/silence_end: ([\d.e+\-]+)/g)];

for (let i = 0; i < startMatches.length; i++) {
  const start = parseFloat(startMatches[i][1]);
  const end = endMatches[i] ? parseFloat(endMatches[i][1]) : totalDuration;
  silenceSegments.push({ start, end });
}

console.log(`Found ${silenceSegments.length} silence segment(s):`);
silenceSegments.forEach(({ start, end }) =>
  console.log(`  [${start.toFixed(2)}s → ${end.toFixed(2)}s] (${(end - start).toFixed(2)}s)`)
);

// ── Step 5: Compute non-silent segments ───────────────────────────────────────
console.log("\n── Step 5: Computing content segments ───────────────────────────");
const nonSilent = [];
let cursor = 0;

for (const { start, end } of silenceSegments) {
  if (start - cursor >= SILENCE_MIN_CONTENT) {
    nonSilent.push({ start: cursor, end: start });
  }
  cursor = end;
}
if (totalDuration - cursor >= SILENCE_MIN_CONTENT) {
  nonSilent.push({ start: cursor, end: totalDuration });
}

console.log(`Content segments (${nonSilent.length}):`);
nonSilent.forEach(({ start, end }) =>
  console.log(`  [${start.toFixed(2)}s → ${end.toFixed(2)}s] (${(end - start).toFixed(2)}s)`)
);

const newDuration = nonSilent.reduce((acc, s) => acc + (s.end - s.start), 0);
const removedDuration = totalDuration - newDuration;
console.log(`\nOriginal: ${totalDuration.toFixed(1)}s  →  After cuts: ${newDuration.toFixed(1)}s  (${removedDuration.toFixed(1)}s removed)`);

// ── Step 6: Cut & concatenate video ──────────────────────────────────────────
console.log("\n── Step 6: Cutting and concatenating video ──────────────────────");

let filterParts = [];
let concatInputs = "";

for (let i = 0; i < nonSilent.length; i++) {
  const { start, end } = nonSilent[i];
  filterParts.push(`[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${i}]`);
  filterParts.push(`[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${i}]`);
  concatInputs += `[v${i}][a${i}]`;
}
filterParts.push(`${concatInputs}concat=n=${nonSilent.length}:v=1:a=1[outv][outa]`);
const filterComplex = filterParts.join("; ");

const cutResult = runFFmpeg(
  [
    "-i", ORIGINAL_VIDEO,
    "-filter_complex", filterComplex,
    "-map", "[outv]",
    "-map", "[outa]",
    "-c:v", "libx264",
    "-preset", "fast",
    "-crf", "18",
    "-c:a", "aac",
    "-y",
    CUT_VIDEO,
  ],
  "cut+concat"
);

if (cutResult.status !== 0) {
  console.error("FFmpeg failed. stderr:\n", cutResult.stderr.slice(-1000));
  process.exit(1);
}
console.log(`Cut video saved to: ${CUT_VIDEO}`);

// ── Step 7: Extract audio for Whisper ────────────────────────────────────────
console.log("\n── Step 7: Extracting audio for transcription ───────────────────");
const audioResult = runFFmpeg(
  ["-i", CUT_VIDEO, "-ar", "16000", "-ac", "1", "-y", AUDIO_WAV],
  "extract-audio"
);
if (audioResult.status !== 0) {
  console.error("Audio extraction failed:\n", audioResult.stderr.slice(-500));
  process.exit(1);
}
console.log(`Audio saved to: ${AUDIO_WAV}`);

// ── Step 8: Transcribe with Whisper.cpp ──────────────────────────────────────
console.log("\n── Step 8: Installing Whisper.cpp ───────────────────────────────");
await installWhisperCpp({ to: WHISPER_DIR, version: "1.5.5" });

console.log("Downloading multilingual medium model (for Hebrew)...");
await downloadWhisperModel({ model: "medium", folder: WHISPER_DIR });

console.log("Transcribing audio (this may take a few minutes)...");
const whisperOutput = await transcribe({
  model: "medium",
  whisperPath: WHISPER_DIR,
  whisperCppVersion: "1.5.5",
  inputPath: AUDIO_WAV,
  tokenLevelTimestamps: true,
  language: "he",
  printOutput: true,
});

const { captions } = toCaptions({ whisperCppOutput: whisperOutput });
fs.writeFileSync(CAPTIONS_JSON, JSON.stringify(captions, null, 2));
console.log(`\nSaved ${captions.length} captions to: ${CAPTIONS_JSON}`);

// ── Done ─────────────────────────────────────────────────────────────────────
console.log(`
╔══════════════════════════════════════════════════════╗
║  Done! Your video is ready.                          ║
║                                                      ║
║  Preview:  cd video-editor && npm run studio         ║
║  Render:   cd video-editor && npm run render         ║
╚══════════════════════════════════════════════════════╝
`);
