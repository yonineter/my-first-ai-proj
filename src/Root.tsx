import { Composition } from "remotion";
import { VideoWithSubtitles, videoMetadata } from "./VideoWithSubtitles";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="VideoWithSubtitles"
        component={VideoWithSubtitles}
        durationInFrames={videoMetadata.durationInFrames}
        fps={videoMetadata.fps}
        width={videoMetadata.width}
        height={videoMetadata.height}
        defaultProps={{
          silentSegments: [],
          captionsFile: "captions.json",
        }}
      />
    </>
  );
};
