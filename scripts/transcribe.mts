/**
 * transcribe.mts
 *
 * Transcribes the video audio to Hebrew captions using Whisper.cpp.
 * Writes the result to public/captions.json.
 *
 * Run with:   node --loader ts-node/esm scripts/transcribe.mts
 *
 * Requirements:
 *  - public/video.MOV must exist
 *  - First run downloads ~1.5 GB for whisper.cpp + medium model (Hebrew support)
 */

import path from "path";
import { execSync } from "child_process";
import fs from "fs";
import { fileURLToPath } from "url";
import {
  downloadWhisperModel,
  installWhisperCpp,
  transcribe,
  toCaptions,
} from "@remotion/install-whisper-cpp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const VIDEO_PATH = path.join(PROJECT_ROOT, "public", "video.MOV");
const WAV_PATH = path.join(PROJECT_ROOT, "public", "audio.wav");
const CAPTIONS_PATH = path.join(PROJECT_ROOT, "public", "captions.json");
const WHISPER_PATH = path.join(PROJECT_ROOT, "whisper.cpp");

// Use "medium" model — supports Hebrew well
const WHISPER_VERSION = "1.5.5" as const;
const WHISPER_MODEL = "medium" as const;

if (!fs.existsSync(VIDEO_PATH)) {
  console.error(`❌ Video not found at: ${VIDEO_PATH}`);
  console.error(
    "   Copy your video file to public/video.MOV and run this script again.",
  );
  process.exit(1);
}

console.log("⚙️  Step 1: Installing Whisper.cpp…");
await installWhisperCpp({ to: WHISPER_PATH, version: WHISPER_VERSION });

console.log(`⚙️  Step 2: Downloading model '${WHISPER_MODEL}'…`);
await downloadWhisperModel({ model: WHISPER_MODEL, folder: WHISPER_PATH });

console.log("🎙  Step 3: Converting video to 16KHz WAV…");
execSync(
  `npx remotion ffmpeg -i "${VIDEO_PATH}" -ar 16000 -ac 1 "${WAV_PATH}" -y`,
  { stdio: "inherit" },
);

console.log("📝 Step 4: Transcribing audio (Hebrew)…");
const whisperCppOutput = await transcribe({
  model: WHISPER_MODEL,
  whisperPath: WHISPER_PATH,
  whisperCppVersion: WHISPER_VERSION,
  inputPath: WAV_PATH,
  tokenLevelTimestamps: true,
  language: "he",
});

console.log("📄 Step 5: Converting to Caption format…");
const { captions } = toCaptions({ whisperCppOutput });

fs.writeFileSync(CAPTIONS_PATH, JSON.stringify(captions, null, 2));
console.log(`\n✅ Captions written to: ${CAPTIONS_PATH}`);
console.log(`   Total captions: ${captions.length}`);

// Clean up the temporary WAV
fs.unlinkSync(WAV_PATH);
console.log("🧹 Cleaned up temporary audio file.");
