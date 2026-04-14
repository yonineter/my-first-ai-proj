/**
 * detect-silence.mts
 *
 * Detects silent segments in the video and writes public/silence.json.
 * Run with:   node --loader ts-node/esm scripts/detect-silence.mts
 *
 * Outputs public/silence.json with the shape:
 * {
 *   "keepSegments": [
 *     { "startSec": 0, "endSec": 3.5 },
 *     { "startSec": 5.2, "endSec": 12.0 },
 *     ...
 *   ],
 *   "totalOutputSec": 42.1
 * }
 */

import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const VIDEO_PATH = path.join(PROJECT_ROOT, "public", "video.MOV");
const OUTPUT_PATH = path.join(PROJECT_ROOT, "public", "silence.json");

if (!fs.existsSync(VIDEO_PATH)) {
  console.error(`❌ Video not found at: ${VIDEO_PATH}`);
  console.error(
    "   Copy your video file to public/video.MOV and run this script again.",
  );
  process.exit(1);
}

console.log("📊 Step 1: Measuring loudness with loudnorm…");

const loudnormOutput = execSync(
  `npx remotion ffmpeg -i "${VIDEO_PATH}" -map 0:a -af loudnorm=print_format=json -f null /dev/null 2>&1`,
  { encoding: "utf-8" },
);

// Extract the JSON block that loudnorm writes to stderr
const jsonMatch = loudnormOutput.match(/\{[\s\S]*?"input_thresh"[\s\S]*?\}/);
if (!jsonMatch) {
  console.error("❌ Could not parse loudnorm output.");
  console.error(loudnormOutput);
  process.exit(1);
}

const loudnorm = JSON.parse(jsonMatch[0]) as {
  input_i: string;
  input_thresh: string;
};

const threshold = parseFloat(loudnorm.input_thresh);
console.log(
  `   input_i = ${loudnorm.input_i} dB,  input_thresh = ${loudnorm.input_thresh} dB`,
);

console.log("🔕 Step 2: Detecting silent segments…");

// Get total video duration first
const probeOutput = execSync(
  `npx remotion ffprobe -v error -select_streams a -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${VIDEO_PATH}" 2>&1`,
  { encoding: "utf-8" },
);
const totalDuration = parseFloat(probeOutput.trim());
console.log(`   Total video duration: ${totalDuration.toFixed(2)}s`);

const silenceOutput = execSync(
  `npx remotion ffmpeg -i "${VIDEO_PATH}" -map 0:a -af "silencedetect=noise=${threshold}dB:d=0.5" -f null /dev/null 2>&1`,
  { encoding: "utf-8" },
);

// Parse silence_start / silence_end pairs
const silentSegments: Array<{ startSec: number; endSec: number }> = [];

const startMatches = [
  ...silenceOutput.matchAll(/silence_start: ([\d.]+)/g),
];
const endMatches = [
  ...silenceOutput.matchAll(/silence_end: ([\d.]+)/g),
];

for (let i = 0; i < startMatches.length; i++) {
  const startSec = parseFloat(startMatches[i][1]);
  const endSec = endMatches[i] ? parseFloat(endMatches[i][1]) : totalDuration;
  silentSegments.push({ startSec, endSec });
}

console.log(`   Found ${silentSegments.length} silent segment(s):`);
for (const seg of silentSegments) {
  console.log(
    `     [${seg.startSec.toFixed(2)}s → ${seg.endSec.toFixed(2)}s]  (${(seg.endSec - seg.startSec).toFixed(2)}s)`,
  );
}

// Build keep segments (inverse of silence)
const keepSegments: Array<{ startSec: number; endSec: number }> = [];
let cursor = 0;

for (const silent of silentSegments) {
  if (silent.startSec > cursor + 0.05) {
    keepSegments.push({ startSec: cursor, endSec: silent.startSec });
  }
  cursor = silent.endSec;
}

// Add the tail if there's audio after the last silence
if (cursor < totalDuration - 0.05) {
  keepSegments.push({ startSec: cursor, endSec: totalDuration });
}

const totalOutputSec = keepSegments.reduce(
  (sum, s) => sum + (s.endSec - s.startSec),
  0,
);

const result = { keepSegments, totalOutputSec };
fs.writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2));

console.log(`\n✅ Keep segments written to: ${OUTPUT_PATH}`);
console.log(`   Output duration: ${totalOutputSec.toFixed(2)}s  (removed ${(totalDuration - totalOutputSec).toFixed(2)}s of silence)`);

// Also print the Remotion durationInFrames at 30fps
const fps = 30;
const durationInFrames = Math.ceil(totalOutputSec * fps);
console.log(`\n📌 Update src/VideoWithSubtitles.tsx:`);
console.log(`   videoMetadata.durationInFrames = ${durationInFrames}  (at ${fps} fps)`);
