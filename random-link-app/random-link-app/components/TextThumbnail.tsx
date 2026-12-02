"use client";

import { useEffect, useState } from "react";
import type { TextCardStyle } from "@/lib/types";

type Props = {
  title?: string | null;
  textContent?: string | null;
  textStyle?: TextCardStyle | null;
  className?: string;
};

type TextStyle = {
  backgroundColor: string;
  color: string;
  fontFamily: string;
  textAlign: "center" | "left";
};

const DEFAULT_STYLE: TextStyle = {
  backgroundColor: "#eeeeee",
  color: "#888888",
  fontFamily: "sans-serif",
  textAlign: "center",
};

export default function TextThumbnail({
  title,
  textContent,
  textStyle: individualStyle,
  className,
}: Props) {
  const [textStyle, setTextStyle] =
    useState<TextStyle>(DEFAULT_STYLE);

  useEffect(() => {
    const background = localStorage.getItem(
      "randomLinkTextBackgroundColor"
    );

    const color = localStorage.getItem(
      "randomLinkTextColor"
    );

    const font = localStorage.getItem(
      "randomLinkTextFont"
    );

    const align = localStorage.getItem(
      "randomLinkTextAlign"
    );

    const backgrounds = [
      "#eeeeee",
      "#ffffff",
      "#253750",
      "#202124",
      "#f1e4c9",
      "#214f45",
    ];

    const colors = [
      "#888888",
      "#222222",
      "#ffffff",
      "#ffd700",
    ];

    const fonts = [
      "sans-serif",
      "serif",
      "monospace",
    ];

    setTextStyle({
      backgroundColor:
        background && backgrounds.includes(background)
          ? background
          : DEFAULT_STYLE.backgroundColor,

      color:
        color && colors.includes(color)
          ? color
          : DEFAULT_STYLE.color,

      fontFamily:
        font && fonts.includes(font)
          ? font
          : DEFAULT_STYLE.fontFamily,

      textAlign:
        align === "left" ? "left" : "center",
    });
  }, []);

  const displayText =
    textContent?.trim() ||
    title?.trim() ||
    "タイトル未設定";

  return (
    <div
      className={className}
      style={{
        width: "100%",
        height: "100%",
        boxSizing: "border-box",
        padding: "12px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
  backgroundColor:
  individualStyle?.backgroundColor ??
  textStyle.backgroundColor,
color:
  individualStyle?.color ??
  textStyle.color,
fontFamily:
  individualStyle?.fontFamily ??
  textStyle.fontFamily,
textAlign:
  individualStyle?.textAlign ??
  textStyle.textAlign,
        overflowWrap: "anywhere",
        overflow: "hidden",
      }}
    >
      <span
        style={{
          display: "-webkit-box",
          width: "100%",
          WebkitBoxOrient: "vertical",
          WebkitLineClamp: 4,
          whiteSpace: "pre-wrap",
          overflow: "hidden",
        }}
      >
        {displayText}
      </span>
    </div>
  );
}