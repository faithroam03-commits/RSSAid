"use client";

import { MAX_VIDEO_DURATION } from "@/lib/video-thumbnail";

type Props = {
  duration: number;
  start: string;
  end: string;
  disabled?: boolean;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  onSeek?: (seconds: number) => void;
};

export default function VideoTrimRange({
  duration,
  start,
  end,
  disabled = false,
  onStartChange,
  onEndChange,
  onSeek,
}: Props) {
  const max = Math.max(0, duration);
  const minGap = Math.min(0.1, max);

  function clamp(value: number) {
    return Math.min(max, Math.max(0, value));
  }

  function parseValue(
    value: string,
    fallback: number
  ) {
    return (
      value.trim() &&
      Number.isFinite(Number(value))
    )
      ? clamp(Number(value))
      : fallback;
  }

  function roundPosition(value: number) {
    const bounded = clamp(value);

    if (max - bounded < 0.05) {
      return max;
    }

    return clamp(
      Math.round(bounded * 10) / 10
    );
  }

  const startValue = parseValue(start, 0);
  const endValue = parseValue(end, max);

  const valid =
    start.trim() !== "" &&
    end.trim() !== "" &&
    Number.isFinite(Number(start)) &&
    Number.isFinite(Number(end)) &&
    Number(start) >= 0 &&
    Number(end) <= max &&
    Number(end) > Number(start);

  const selectedDuration =
    Number(end) - Number(start);

  const tooLong =
    valid &&
    selectedDuration > MAX_VIDEO_DURATION;

  const leftPercent =
    max > 0 ? startValue / max * 100 : 0;

  const widthPercent =
    max > 0
      ? Math.max(
          0,
          endValue - startValue
        ) / max * 100
      : 0;

  function boundedStart(value: number) {
    return Math.min(
      roundPosition(value),
      Math.max(0, endValue - minGap)
    );
  }

  function boundedEnd(value: number) {
    return Math.max(
      roundPosition(value),
      Math.min(max, startValue + minGap)
    );
  }

  function seekInput(value: string) {
    if (
      value.trim() &&
      Number.isFinite(Number(value))
    ) {
      onSeek?.(clamp(Number(value)));
    }
  }

  const sliderStyle = {
    display: "block",
    width: "100%",
    margin: "8px 0 16px",
    padding: 0,
    accentColor: "#1d4ed8",
    touchAction: "pan-y",
  } as const;

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 12,
          color: "#777",
          marginBottom: 6,
        }}
      >
        <span>0秒</span>
        <span>{duration.toFixed(1)}秒</span>
      </div>

      <div
        style={{
          position: "relative",
          height: 16,
          background: "#d9dce2",
          borderRadius: 8,
          overflow: "hidden",
          marginBottom: 20,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: leftPercent + "%",
            width: widthPercent + "%",
            background: tooLong
              ? "#c0392b"
              : "#1d4ed8",
          }}
        />
      </div>

      <label>
        開始位置（秒）

        <input
          type="number"
          min={0}
          max={duration}
          step="any"
          value={start}
          disabled={disabled}
          onChange={(event) => {
            onStartChange(event.target.value);
          }}
          onBlur={() => seekInput(start)}
        />
      </label>

      <input
        aria-label="開始位置スライダー"
        type="range"
        min={0}
        max={duration}
        step="any"
        value={startValue}
        disabled={disabled}
        style={sliderStyle}
        onChange={(event) => {
          onStartChange(
            String(
              boundedStart(
                Number(event.target.value)
              )
            )
          );
        }}
        onPointerUp={(event) => {
          onSeek?.(
            boundedStart(
              Number(event.currentTarget.value)
            )
          );
        }}
        onKeyUp={() => {
          onSeek?.(startValue);
        }}
      />

      <label>
        終了位置（秒）

        <input
          type="number"
          min={0}
          max={duration}
          step="any"
          value={end}
          disabled={disabled}
          onChange={(event) => {
            onEndChange(event.target.value);
          }}
          onBlur={() => seekInput(end)}
        />
      </label>

      <input
        aria-label="終了位置スライダー"
        type="range"
        min={0}
        max={duration}
        step="any"
        value={endValue}
        disabled={disabled}
        style={sliderStyle}
        onChange={(event) => {
          onEndChange(
            String(
              boundedEnd(
                Number(event.target.value)
              )
            )
          );
        }}
        onPointerUp={(event) => {
          onSeek?.(
            boundedEnd(
              Number(event.currentTarget.value)
            )
          );
        }}
        onKeyUp={() => {
          onSeek?.(endValue);
        }}
      />

      <p style={{ fontWeight: 700 }}>
        指定時間：
        {valid
          ? selectedDuration.toFixed(3) + "秒"
          : "範囲が不正です"}
      </p>

      {tooLong && (
        <div className="error">
          切り出し範囲は60秒以内にしてください。
        </div>
      )}
    </div>
  );
}
