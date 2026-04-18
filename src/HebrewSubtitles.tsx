import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import type { TikTokPage } from "@remotion/captions";

// Highlighted word colour
const HIGHLIGHT_COLOR = "#FFE44D";
const TEXT_COLOR = "#FFFFFF";
const SHADOW = "0 2px 8px rgba(0,0,0,0.85)";

interface Props {
  page: TikTokPage;
}

export const HebrewSubtitlePage: React.FC<Props> = ({ page }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // frame 0 inside this Sequence = page.startMs in absolute video time
  const absoluteMs = page.startMs + (frame / fps) * 1000;

  return (
    <AbsoluteFill
      style={{
        justifyContent: "flex-end",
        alignItems: "center",
        paddingBottom: 72,
        pointerEvents: "none",
      }}
    >
      <div
        dir="rtl"
        lang="he"
        style={{
          direction: "rtl",
          textAlign: "center",
          fontSize: 56,
          fontWeight: 700,
          fontFamily: "'Arial', 'Segoe UI', sans-serif",
          lineHeight: 1.35,
          whiteSpace: "pre-wrap",
          maxWidth: "88%",
          textShadow: SHADOW,
          color: TEXT_COLOR,
        }}
      >
        {page.tokens.map((token) => {
          const active =
            token.fromMs <= absoluteMs && absoluteMs < token.toMs;
          return (
            <span
              key={token.fromMs}
              style={{
                color: active ? HIGHLIGHT_COLOR : TEXT_COLOR,
                transition: "color 60ms linear",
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
