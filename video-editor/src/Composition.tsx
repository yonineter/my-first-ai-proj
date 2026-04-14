import { useCallback, useEffect, useState } from "react";
import {
  AbsoluteFill,
  staticFile,
  useDelayRender,
  useVideoConfig,
} from "remotion";
import { Video } from "@remotion/media";
import type { Caption } from "@remotion/captions";
import { CaptionOverlay } from "./CaptionOverlay";

export const MainComposition: React.FC = () => {
  const [captions, setCaptions] = useState<Caption[] | null>(null);
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Loading captions"));

  const fetchCaptions = useCallback(async () => {
    try {
      const response = await fetch(staticFile("captions.json"));
      if (!response.ok) {
        throw new Error(`Failed to fetch captions: ${response.status}`);
      }
      const data: Caption[] = await response.json();
      setCaptions(data);
      continueRender(handle);
    } catch (e) {
      cancelRender(e);
    }
  }, [continueRender, cancelRender, handle]);

  useEffect(() => {
    fetchCaptions();
  }, [fetchCaptions]);

  const { width, height } = useVideoConfig();

  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <Video
        src={staticFile("video-cut.mp4")}
        style={{ width, height, objectFit: "contain" }}
      />
      {captions && <CaptionOverlay captions={captions} />}
    </AbsoluteFill>
  );
};
