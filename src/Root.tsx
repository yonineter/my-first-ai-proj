import React from "react";
import { Composition, staticFile } from "remotion";
import { VideoComposition } from "./VideoComposition";
import type { SilencesData } from "../scripts/process-video";

const FPS = 30;
const FALLBACK_DURATION_FRAMES = 300; // shown only before process-video runs

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="VideoComposition"
      component={VideoComposition}
      fps={FPS}
      width={1920}
      height={1080}
      // calculateMetadata reads silences.json at render/preview time to set
      // the exact duration equal to the sum of non-silent segments
      calculateMetadata={async () => {
        try {
          const res = await fetch(staticFile("silences.json"));
          if (!res.ok) throw new Error("silences.json not found");
          const data = (await res.json()) as SilencesData;

          const totalMs = data.segments.reduce(
            (sum, seg) => sum + (seg.endMs - seg.startMs),
            0
          );
          const durationInFrames = Math.ceil((totalMs / 1000) * FPS);
          return { durationInFrames, fps: FPS };
        } catch {
          // Fallback until process-video has been run
          return { durationInFrames: FALLBACK_DURATION_FRAMES, fps: FPS };
        }
      }}
      durationInFrames={FALLBACK_DURATION_FRAMES}
    />
  );
};
