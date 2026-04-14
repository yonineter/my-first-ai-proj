import { Composition, getRemotionEnvironment } from "remotion";
import { MainComposition } from "./Composition";
import { getVideoMetadata } from "@remotion/media-utils";
import { staticFile } from "remotion";

const DEFAULT_FPS = 30;
const DEFAULT_DURATION_IN_FRAMES = 300;
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="MainComposition"
      component={MainComposition}
      durationInFrames={DEFAULT_DURATION_IN_FRAMES}
      fps={DEFAULT_FPS}
      width={DEFAULT_WIDTH}
      height={DEFAULT_HEIGHT}
      calculateMetadata={async () => {
        try {
          const src = staticFile("video-cut.mp4");
          const metadata = await getVideoMetadata(src);
          return {
            durationInFrames: Math.ceil(metadata.durationInSeconds * DEFAULT_FPS),
            fps: DEFAULT_FPS,
            width: metadata.width,
            height: metadata.height,
          };
        } catch {
          return {
            durationInFrames: DEFAULT_DURATION_IN_FRAMES,
            fps: DEFAULT_FPS,
            width: DEFAULT_WIDTH,
            height: DEFAULT_HEIGHT,
          };
        }
      }}
    />
  );
};
