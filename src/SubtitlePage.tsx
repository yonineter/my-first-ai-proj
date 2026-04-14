import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import type { TikTokPage } from "@remotion/captions";

type Props = {
  page: TikTokPage;
};

export const SubtitlePage: React.FC<Props> = ({ page }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Time relative to the start of this <Sequence>
  const currentTimeMs = (frame / fps) * 1000;
  // Absolute time in the output timeline
  const absoluteTimeMs = page.startMs + currentTimeMs;

  return (
    <AbsoluteFill
      style={{
        justifyContent: "flex-end",
        alignItems: "center",
        paddingBottom: 80,
        // Do not block pointer events; subtitle layer is decorative only
        pointerEvents: "none",
      }}
    >
      <div
        dir="rtl"
        lang="he"
        style={{
          display: "flex",
          flexWrap: "wrap",
          flexDirection: "row-reverse",
          justifyContent: "center",
          gap: "0 8px",
          maxWidth: "90%",
          textAlign: "center",
        }}
      >
        {page.tokens.map((token) => {
          const isActive =
            token.fromMs <= absoluteTimeMs && token.toMs > absoluteTimeMs;

          return (
            <span
              key={token.fromMs}
              style={{
                fontFamily:
                  "'Arial Hebrew', 'David', 'Frank Ruhl Libre', Arial, sans-serif",
                fontSize: 64,
                fontWeight: "bold",
                // White text
                color: "#FFFFFF",
                // Multi-layer text-shadow for thick black outline
                textShadow: [
                  "-3px -3px 0 #000",
                  " 3px -3px 0 #000",
                  "-3px  3px 0 #000",
                  " 3px  3px 0 #000",
                  "-3px  0   0 #000",
                  " 3px  0   0 #000",
                  " 0   -3px 0 #000",
                  " 0    3px 0 #000",
                ].join(","),
                // Slight scale-up on active word
                transform: isActive ? "scale(1.08)" : "scale(1)",
                display: "inline-block",
                transition: "transform 0.05s ease",
                whiteSpace: "pre",
              }}
            >
              {token.text}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
