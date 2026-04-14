import { createTikTokStyleCaptions } from "@remotion/captions";
import type { Caption, TikTokPage } from "@remotion/captions";
import { AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig } from "remotion";

const SWITCH_CAPTIONS_EVERY_MS = 1500;

const captionContainerStyle: React.CSSProperties = {
  position: "absolute",
  bottom: "8%",
  left: 0,
  right: 0,
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  padding: "0 40px",
  direction: "rtl",
};

const captionTextStyle: React.CSSProperties = {
  fontSize: 52,
  fontWeight: "bold",
  color: "white",
  textShadow:
    "-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, -3px 0 0 #000, 3px 0 0 #000, 0 -3px 0 #000, 0 3px 0 #000",
  textAlign: "center",
  direction: "rtl",
  unicodeBidi: "plaintext",
  whiteSpace: "pre-wrap",
  lineHeight: 1.3,
  maxWidth: "90%",
};

const CaptionPage: React.FC<{ page: TikTokPage }> = ({ page }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentTimeMs = (frame / fps) * 1000;
  const absoluteTimeMs = page.startMs + currentTimeMs;

  return (
    <div style={captionContainerStyle}>
      <div style={captionTextStyle}>
        {page.tokens.map((token) => {
          const isActive =
            token.fromMs <= absoluteTimeMs && token.toMs > absoluteTimeMs;
          return (
            <span
              key={token.fromMs}
              style={{
                color: isActive ? "#FFE600" : "white",
              }}
            >
              {token.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};

export const CaptionOverlay: React.FC<{ captions: Caption[] }> = ({
  captions,
}) => {
  const { fps } = useVideoConfig();

  const { pages } = createTikTokStyleCaptions({
    captions,
    combineTokensWithinMilliseconds: SWITCH_CAPTIONS_EVERY_MS,
  });

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {pages.map((page, index) => {
        const nextPage = pages[index + 1] ?? null;
        const startFrame = Math.floor((page.startMs / 1000) * fps);
        const endFrame = Math.ceil(
          Math.min(
            nextPage
              ? (nextPage.startMs / 1000) * fps
              : Number.POSITIVE_INFINITY,
            startFrame + (SWITCH_CAPTIONS_EVERY_MS / 1000) * fps
          )
        );
        const durationInFrames = endFrame - startFrame;

        if (durationInFrames <= 0) {
          return null;
        }

        return (
          <Sequence key={index} from={startFrame} durationInFrames={durationInFrames}>
            <CaptionPage page={page} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
