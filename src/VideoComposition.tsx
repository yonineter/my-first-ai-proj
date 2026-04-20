import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  AbsoluteFill,
  Sequence,
  staticFile,
  useVideoConfig,
  delayRender,
  continueRender,
  cancelRender,
} from "remotion";
import { Video } from "@remotion/media";
import type { Caption } from "@remotion/captions";
import { createTikTokStyleCaptions } from "@remotion/captions";
import type { SilencesData } from "../scripts/process-video";
import { HebrewSubtitlePage } from "./HebrewSubtitles";

// How many ms of speech each caption page covers (increase for more words per screen)
const CAPTIONS_WINDOW_MS = 1500;

export const VideoComposition: React.FC = () => {
  const { fps } = useVideoConfig();

  const [silencesData, setSilencesData] = useState<SilencesData | null>(null);
  const [captions, setCaptions] = useState<Caption[] | null>(null);

  // Delay rendering until both JSON files are loaded
  const [handle] = useState(() => delayRender("Loading silences + captions"));

  const loadData = useCallback(async () => {
    try {
      const [silRes, capRes] = await Promise.all([
        fetch(staticFile("silences.json")),
        fetch(staticFile("captions.json")),
      ]);
      const [silJson, capJson] = await Promise.all([
        silRes.json() as Promise<SilencesData>,
        capRes.json() as Promise<Caption[]>,
      ]);
      setSilencesData(silJson);
      setCaptions(capJson);
      continueRender(handle);
    } catch (e) {
      cancelRender(e);
    }
  }, [handle]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Build TikTok-style caption pages once captions are loaded
  const { pages } = useMemo(() => {
    if (!captions) return { pages: [] };
    return createTikTokStyleCaptions({
      captions,
      combineTokensWithinMilliseconds: CAPTIONS_WINDOW_MS,
    });
  }, [captions]);

  if (!silencesData || !captions) return null;

  const { segments } = silencesData;

  // Pre-compute per-segment composition time offsets (in frames)
  const segmentOffsets: number[] = [];
  let offset = 0;
  for (const seg of segments) {
    segmentOffsets.push(offset);
    offset += Math.round(((seg.endMs - seg.startMs) / 1000) * fps);
  }

  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {segments.map((seg, si) => {
        const durationFrames = Math.round(
          ((seg.endMs - seg.startMs) / 1000) * fps
        );
        if (durationFrames <= 0) return null;

        const fromFrame = segmentOffsets[si];
        const trimBefore = Math.floor((seg.startMs / 1000) * fps);
        const trimAfter = Math.ceil((seg.endMs / 1000) * fps);

        // Caption pages that start within this segment's original-video time range
        const segPages = pages.filter(
          (p) => p.startMs >= seg.startMs && p.startMs < seg.endMs
        );

        return (
          <Sequence
            key={si}
            from={fromFrame}
            durationInFrames={durationFrames}
          >
            {/* Video — show only [seg.startMs, seg.endMs] */}
            <Video
              src={staticFile("input.mp4")}
              trimBefore={trimBefore}
              trimAfter={trimAfter}
              style={{ width: "100%", height: "100%" }}
            />

            {/* Hebrew subtitles for this segment */}
            {segPages.map((page, pi) => {
              const nextPage = segPages[pi + 1] ?? null;

              const pageFromFrame = Math.floor(
                ((page.startMs - seg.startMs) / 1000) * fps
              );
              const pageEndFrame = nextPage
                ? Math.floor(((nextPage.startMs - seg.startMs) / 1000) * fps)
                : durationFrames;
              const pageDuration = Math.max(1, pageEndFrame - pageFromFrame);

              return (
                <Sequence
                  key={page.startMs}
                  from={pageFromFrame}
                  durationInFrames={pageDuration}
                  layout="none"
                >
                  <HebrewSubtitlePage page={page} />
                </Sequence>
              );
            })}
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
