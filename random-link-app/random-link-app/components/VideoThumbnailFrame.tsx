"use client";

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";

import { getClientMedia } from "@/lib/client-db";

type Props = {
  enabled: boolean;
  mediaId?: number | null;
  localFile?: Blob | null;
  frameStyle?: CSSProperties;
  className?: string;
  videoClassName?: string;
  imageFit?: "cover" | "contain";
  children: ReactNode;
};

type VideoSource = {
  target: number | Blob;
  url: string;
};

export default function VideoThumbnailFrame({
  enabled,
  mediaId,
  localFile,
  frameStyle,
  className,
  videoClassName,
  imageFit = "contain",
  children,
}: Props) {
  const frameRef = useRef<HTMLDivElement>(null);

  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);

  const [source, setSource] =
    useState<VideoSource | null>(null);

  const [failedTarget, setFailedTarget] =
    useState<number | Blob | null>(null);

  const [playingUrl, setPlayingUrl] =
    useState<string | null>(null);

  const target = localFile ?? mediaId ?? null;

  const videoEnabled =
    enabled && target !== null;

  useEffect(() => {
    if (!videoEnabled) {
      setInView(false);
      return;
    }

    const element = frameRef.current;

    if (!element) return;

    function updateVisibility() {
      setPageVisible(
        document.visibilityState === "visible"
      );
    }

    updateVisibility();

    document.addEventListener(
      "visibilitychange",
      updateVisibility
    );

    const observer = new IntersectionObserver(
      ([entry]) => {
        setInView(
          entry.isIntersecting &&
          entry.intersectionRatio > 0
        );
      },
      { threshold: 0.01 }
    );

    observer.observe(element);

    return () => {
      observer.disconnect();

      document.removeEventListener(
        "visibilitychange",
        updateVisibility
      );
    };
  }, [videoEnabled]);

  const active =
    videoEnabled && inView && pageVisible;

  useEffect(() => {
    setSource(null);

    if (!active || target === null) {
      setFailedTarget(null);
      return;
    }

    if (failedTarget === target) return;

    const requestedTarget = target;

    let cancelled = false;
    let objectUrl: string | null = null;

    async function loadVideo() {
      try {
        let blob: Blob;

        if (typeof requestedTarget === "number") {
          const media =
            await getClientMedia(requestedTarget);

          if (cancelled) return;

          if (
            !media ||
            media.mime_type !== "video/mp4"
          ) {
            throw new Error(
              "動画データが見つかりません。"
            );
          }

          blob = media.blob;
        } else {
          blob = requestedTarget;
        }

        if (cancelled) return;

        if (blob.size === 0) {
          throw new Error(
            "動画データが空です。"
          );
        }

        objectUrl = URL.createObjectURL(blob);

        setSource({
          target: requestedTarget,
          url: objectUrl,
        });
      } catch (error) {
        if (!cancelled) {
          setFailedTarget(requestedTarget);
          console.warn(
            "動画の読み込みに失敗しました:",
            error
          );
        }
      }
    }

    // 高速スクロール中の不要な取得を抑える。
    const timer = setTimeout(() => {
      void loadVideo();
    }, 100);

    return () => {
      cancelled = true;
      clearTimeout(timer);

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [active, target, failedTarget]);

  return (
    <div
      ref={frameRef}
      className={className}
      style={
        videoEnabled
          ? { ...frameStyle, position: "relative" }
          : frameStyle
      }
    >
      {children}

      {active &&
        source &&
        source.target === target &&
        failedTarget !== target && (
          <video
            key={source.url}
            className={videoClassName}
            src={source.url}
            autoPlay
            muted
            loop
            playsInline
            aria-hidden="true"
            onPlaying={() => {
              setPlayingUrl(source.url);
            }}
            onError={() => {
              setFailedTarget(source.target);
            }}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: imageFit,
              pointerEvents: "none",
              opacity:
                playingUrl === source.url ? 1 : 0,
            }}
          />
        )}
    </div>
  );
}
