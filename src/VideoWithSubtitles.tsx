import React, { useState, useEffect, useCallback } from "react";
import {
  AbsoluteFill,
  Sequence,
  Video,
  staticFile,
  useDelayRender,
  useVideoConfig,
} from "remotion";
import type { Caption } from "@remotion/captions";
import { createTikTokStyleCaptions } from "@remotion/captions";
import { SubtitlePage } from "./SubtitlePage";

// === Video metadata ===
// Update durationInFrames after running: node --loader ts-node/esm scripts/detect-silence.mts
export const videoMetadata = {
  fps: 30,
  width: 1920,
  height: 1080,
  durationInFrames: 900, // placeholder — replace with output from detect-silence
};

export type KeepSegment = {
  startSec: number;
  endSec: number;
};

type Props = {
  silentSegments: Array<{ startSec: number; endSec: number }>;
  captionsFile: string;
};

// How many ms of speech to group into one subtitle page
const SWITCH_CAPTIONS_EVERY_MS = 1500;

export const VideoWithSubtitles: React.FC<Props> = ({ captionsFile }) => {
  const { fps } = useVideoConfig();
  const [captions, setCaptions] = useState<Caption[] | null>(null);
  const [keepSegments, setKeepSegments] = useState<KeepSegment[] | null>(null);
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Loading captions and segments"));

  const loadData = useCallback(async () => {
    try {
      const [captRes, silenceRes] = await Promise.all([
        fetch(staticFile(captionsFile)),
        fetch(staticFile("silence.json")),
      ]);
      const captData: Caption[] = await captRes.json();
      const silenceData: { keepSegments: KeepSegment[] } =
        await silenceRes.json();

      setCaptions(captData);
      setKeepSegments(silenceData.keepSegments);
      continueRender(handle);
    } catch (e) {
      cancelRender(e);
    }
  }, [continueRender, cancelRender, handle, captionsFile]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!captions || !keepSegments) {
    return null;
  }

  // Build output timeline: each keep segment occupies consecutive frames
  let outputFrame = 0;
  const segmentTimeline = keepSegments.map((seg) => {
    const durationSec = seg.endSec - seg.startSec;
    const durationFrames = Math.round(durationSec * fps);
    const startOutputFrame = outputFrame;
    outputFrame += durationFrames;
    return { seg, startOutputFrame, durationFrames };
  });

  // Remap captions from original-video time → output timeline time
  const remappedCaptions = remapCaptionsToOutputTimeline(captions, keepSegments);

  const { pages } = createTikTokStyleCaptions({
    captions: remappedCaptions,
    combineTokensWithinMilliseconds: SWITCH_CAPTIONS_EVERY_MS,
  });

  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {/* ── Video clips ── */}
      {segmentTimeline.map(({ seg, startOutputFrame, durationFrames }, i) => (
        <Sequence
          key={i}
          from={startOutputFrame}
          durationInFrames={durationFrames}
          layout="none"
        >
          <Video
            src={staticFile("video.MOV")}
            startFrom={Math.round(seg.startSec * fps)}
            endAt={Math.round(seg.endSec * fps)}
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
          />
        </Sequence>
      ))}

      {/* ── Hebrew subtitles ── */}
      {pages.map((page, index) => {
        const nextPage = pages[index + 1] ?? null;
        const startFrame = (page.startMs / 1000) * fps;
        const endFrame = Math.min(
          nextPage ? (nextPage.startMs / 1000) * fps : Infinity,
          startFrame + (SWITCH_CAPTIONS_EVERY_MS / 1000) * fps,
        );
        const durationInFrames = Math.round(endFrame - startFrame);

        if (durationInFrames <= 0) return null;

        return (
          <Sequence
            key={index}
            from={Math.round(startFrame)}
            durationInFrames={durationInFrames}
          >
            <SubtitlePage page={page} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Remap caption timestamps from original-video milliseconds
 * to the output timeline (after cutting silence).
 */
function remapCaptionsToOutputTimeline(
  captions: Caption[],
  keepSegments: KeepSegment[],
): Caption[] {
  return captions
    .map((caption): Caption | null => {
      const remappedStart = originalMsToOutputMs(caption.startMs, keepSegments);
      const remappedEnd = originalMsToOutputMs(caption.endMs, keepSegments);

      if (remappedStart === null || remappedEnd === null) return null;

      return {
        ...caption,
        startMs: remappedStart,
        endMs: remappedEnd,
        timestampMs:
          caption.timestampMs !== null
            ? originalMsToOutputMs(caption.timestampMs, keepSegments)
            : null,
      };
    })
    .filter((c): c is Caption => c !== null);
}

/**
 * Map a millisecond timestamp from the original video to the output timeline.
 * Returns null if the timestamp falls entirely inside a removed gap.
 */
function originalMsToOutputMs(
  originalMs: number,
  keepSegments: KeepSegment[],
): number | null {
  let outputMs = 0;

  for (const seg of keepSegments) {
    const segStartMs = seg.startSec * 1000;
    const segEndMs = seg.endSec * 1000;

    if (originalMs < segStartMs) {
      // In a removed gap before this segment — snap to segment start
      return outputMs;
    }

    if (originalMs <= segEndMs) {
      return outputMs + (originalMs - segStartMs);
    }

    outputMs += segEndMs - segStartMs;
  }

  return outputMs; // after all segments
}
