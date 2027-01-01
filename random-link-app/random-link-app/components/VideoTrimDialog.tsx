"use client";

import {
  useEffect,
  useRef,
  useState,
} from "react";

import { createPortal } from "react-dom";

import VideoTrimRange from "@/components/VideoTrimRange";

import {
  readVideoTrimMetadata,
  trimVideoFile,
  validateVideoTrimRange,
  type VideoTrimMetadata,
  type VideoTrimResult,
} from "@/lib/video-trim";

type Props = {
  source: File;
  onApply: (result: VideoTrimResult) => void;
  onCancel: () => void;
};

export default function VideoTrimDialog({
  source,
  onApply,
  onCancel,
}: Props) {
  const dialogRef =
    useRef<HTMLDialogElement | null>(null);

  const sourceVideoRef =
    useRef<HTMLVideoElement | null>(null);

  const resultVideoRef =
    useRef<HTMLVideoElement | null>(null);

  const resultPanelRef =
    useRef<HTMLDivElement | null>(null);

  const controllerRef =
    useRef<AbortController | null>(null);

  const previewEndRef =
    useRef<number | null>(null);

  const [metadata, setMetadata] =
    useState<VideoTrimMetadata | null>(null);

  const [start, setStart] = useState("0");
  const [end, setEnd] = useState("0");

  const [phase, setPhase] =
    useState<"reading" | "trimming" | null>(
      "reading"
    );

  const [sourceUrl, setSourceUrl] =
    useState("");

  const [result, setResult] =
    useState<VideoTrimResult | null>(null);

  const [resultUrl, setResultUrl] =
    useState("");

  const [progress, setProgress] =
    useState(0);

  const [error, setError] =
    useState("");

  const [message, setMessage] =
    useState("");

  const busy = phase !== null;

  useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) {
        dialog.close();
      }
    };
  }, []);

  useEffect(() => {
    const url = URL.createObjectURL(source);

    setSourceUrl(url);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [source]);

  useEffect(() => {
    if (!result) {
      setResultUrl("");
      return;
    }

    const url = URL.createObjectURL(
      result.file
    );

    setResultUrl(url);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [result]);

  useEffect(() => {
    if (!result || !resultUrl) return;

    const frame = requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      const panel = resultPanelRef.current;

      if (!dialog || !panel) return;

      const dialogRect =
        dialog.getBoundingClientRect();

      const panelRect =
        panel.getBoundingClientRect();

      const top = Math.max(
        0,
        dialog.scrollTop +
        panelRect.top -
        dialogRect.top -
        dialog.clientTop -
        12
      );

      dialog.scrollTo({
        top,
        behavior: window.matchMedia(
          "(prefers-reduced-motion: reduce)"
        ).matches
          ? "auto"
          : "smooth",
      });
    });

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [result, resultUrl]);

  useEffect(() => {
    const controller = new AbortController();

    controllerRef.current = controller;

    setPhase("reading");
    setMetadata(null);
    setResult(null);
    setError("");
    setMessage("");

    void readVideoTrimMetadata(
      source,
      controller.signal
    )
      .then((info) => {
        if (
          controller.signal.aborted ||
          controllerRef.current !== controller
        ) {
          return;
        }

        setMetadata(info);
        setStart("0");

        setEnd(
          String(Math.min(info.duration, 59))
        );
      })
      .catch((err) => {
        if (
          controllerRef.current === controller
        ) {
          setError(
            controller.signal.aborted
              ? "読み込みを中断しました。"
              : err instanceof Error
                ? err.message
                : "動画を読み込めませんでした。"
          );
        }
      })
      .finally(() => {
        if (
          controllerRef.current === controller
        ) {
          controllerRef.current = null;
          setPhase(null);
        }
      });

    return () => {
      controller.abort();

      if (
        controllerRef.current === controller
      ) {
        controllerRef.current = null;
      }
    };
  }, [source]);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  function closeDialog() {
    controllerRef.current?.abort();
    controllerRef.current = null;

    sourceVideoRef.current?.pause();
    resultVideoRef.current?.pause();

    onCancel();
  }

  function changeStart(value: string) {
    setStart(value);
    setResult(null);
    setError("");
    setMessage("");
  }

  function changeEnd(value: string) {
    setEnd(value);
    setResult(null);
    setError("");
    setMessage("");
  }

  function seek(seconds: number) {
    const video = sourceVideoRef.current;

    if (
      !video ||
      !Number.isFinite(video.duration)
    ) {
      return;
    }

    previewEndRef.current = null;

    video.pause();

    video.currentTime = Math.min(
      video.duration,
      Math.max(0, seconds)
    );
  }

  function getRange() {
    if (
      !metadata ||
      !start.trim() ||
      !end.trim()
    ) {
      throw new Error(
        "開始位置と終了位置を入力してください。"
      );
    }

    const from = Number(start);
    const to = Number(end);

    validateVideoTrimRange(
      metadata.duration,
      from,
      to
    );

    return { from, to };
  }

  async function playRange() {
    const video = sourceVideoRef.current;

    if (!video || busy) return;

    try {
      const { from, to } = getRange();

      resultVideoRef.current?.pause();

      video.currentTime = from;

      previewEndRef.current = to;

      await video.play();
    } catch (err) {
      previewEndRef.current = null;

      setError(
        err instanceof Error
          ? err.message
          : "プレビューを再生できませんでした。"
      );
    }
  }

  async function runTrim() {
    if (
      !metadata ||
      controllerRef.current
    ) {
      return;
    }

    let range: {
      from: number;
      to: number;
    };

    try {
      range = getRange();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "範囲が正しくありません。"
      );

      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;

    previewEndRef.current = null;
    sourceVideoRef.current?.pause();
    resultVideoRef.current?.pause();

    setPhase("trimming");
    setProgress(0);
    setResult(null);
    setError("");
    setMessage("");

    try {
      const trimmed = await trimVideoFile(
        source,
        {
          start: range.from,
          end: range.to,
          signal: controller.signal,

          onProgress(percent) {
            if (
              controllerRef.current === controller
            ) {
              setProgress(percent);
            }
          },
        }
      );

      if (
        controllerRef.current !== controller ||
        controller.signal.aborted
      ) {
        return;
      }

      setResult(trimmed);
      setMessage("トリミングが完了しました。");
    } catch (err) {
      if (
        controllerRef.current === controller
      ) {
        setError(
          controller.signal.aborted
            ? "トリミングを中断しました。"
            : err instanceof Error
              ? err.message
              : "トリミングに失敗しました。"
        );
      }
    } finally {
      if (
        controllerRef.current === controller
      ) {
        controllerRef.current = null;
        setPhase(null);
      }
    }
  }

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label="動画のトリミング"
      onCancel={(event) => {
        event.preventDefault();
        closeDialog();
      }}
      style={{
        width: "calc(100% - 24px)",
        maxWidth: 620,
        maxHeight: "calc(100dvh - 32px)",
        boxSizing: "border-box",
        margin: "auto",
        padding: 20,
        border: "1px solid #ddd",
        borderRadius: 16,
        overflowY: "auto",
        background: "#fff",
        color: "#222",
      }}
    >
      <h2 style={{ marginTop: 0 }}>
        動画のトリミング
      </h2>

      <div
        className="small"
        style={{ overflowWrap: "anywhere" }}
      >
        {source.name}
        <br />
        {(source.size / 1024 / 1024)
          .toFixed(2)} MB
        {metadata &&
          " ／ " +
          metadata.duration.toFixed(2) +
          "秒"}
      </div>

      {sourceUrl && phase !== "trimming" && (
        <video
          ref={sourceVideoRef}
          src={sourceUrl}
          controls
          playsInline
          preload="metadata"
          onPlay={() => {
            resultVideoRef.current?.pause();
          }}
          onPause={() => {
            previewEndRef.current = null;
          }}
          onTimeUpdate={(event) => {
            if (
              previewEndRef.current !== null &&
              event.currentTarget.currentTime >=
                previewEndRef.current
            ) {
              previewEndRef.current = null;
              event.currentTarget.pause();
            }
          }}
          style={{
            display: "block",
            width: "100%",
            maxHeight: "33dvh",
            marginTop: 12,
            background: "#111",
          }}
        />
      )}

      {metadata && (
        <>
          <div style={{ marginTop: 20 }}>
            <VideoTrimRange
              duration={metadata.duration}
              start={start}
              end={end}
              disabled={busy}
              onStartChange={changeStart}
              onEndChange={changeEnd}
              onSeek={seek}
            />
          </div>

          <div className="actions">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void playRange()}
            >
              指定範囲をプレビュー
            </button>

            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void runTrim()}
            >
              {phase === "trimming"
                ? "トリミング中..."
                : "トリミングを実行"}
            </button>
          </div>
        </>
      )}

      {busy && (
        <div
          role="status"
          style={{ marginTop: 16 }}
        >
          <p>
            {phase === "reading"
              ? "動画情報を読み込み中..."
              : `処理中：${progress}%`}
          </p>

          {phase === "trimming" && (
            <progress
              value={progress}
              max={100}
              style={{ width: "100%" }}
            />
          )}

          <button
            type="button"
            className="btn"
            onClick={() => {
              controllerRef.current?.abort();
            }}
          >
            処理を中断
          </button>
        </div>
      )}

      {error && (
        <div
          className="error"
          role="alert"
          style={{ marginTop: 12 }}
        >
          {error}
        </div>
      )}

      {message && (
        <div
          className="notice"
          role="status"
          style={{ marginTop: 12 }}
        >
          {message}
        </div>
      )}

      {result && resultUrl && (
        <div
          ref={resultPanelRef}
          style={{ marginTop: 20 }}
        >
          <h3>切り出し結果</h3>

          <div className="small">
            容量：
            {(result.file.size / 1024 / 1024)
              .toFixed(2)} MB
            <br />
            時間：
            {result.duration.toFixed(3)}秒
          </div>

          <video
            ref={resultVideoRef}
            src={resultUrl}
            controls
            playsInline
            preload="metadata"
            onPlay={() => {
              sourceVideoRef.current?.pause();
            }}
            style={{
              display: "block",
              width: "100%",
              maxHeight: "33dvh",
              marginTop: 12,
              background: "#111",
            }}
          />

          <p className="small">
            高速切り出し方式のため、
            再生範囲外のデータが
            ファイル内部に残る場合があります。
          </p>

          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => onApply(result)}
            style={{ marginTop: 8 }}
          >
            この動画を使用
          </button>
        </div>
      )}

      <button
        type="button"
        className="btn"
        onClick={closeDialog}
        style={{ marginTop: 20 }}
      >
        キャンセル
      </button>
    </dialog>,
    document.body
  );
}
