"use client";

export const MAX_VIDEO_SIZE = 20 * 1024 * 1024;
export const MAX_VIDEO_DURATION = 60;

export type VideoThumbnailResult = {
  duration: number;
  width: number;
  height: number;
  candidates: string[];
  positions: number[];
};

function waitForVideoEvent(
  video: HTMLVideoElement,
  event: string,
  signal?: AbortSignal,
  action?: () => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException(
        "処理を中止しました。",
        "AbortError"
      ));
      return;
    }

    function cleanup() {
      clearTimeout(timer);
      video.removeEventListener(event, onReady);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    }

    function onReady() {
      cleanup();
      resolve();
    }

    function onError() {
      cleanup();
      reject(new Error(
        "動画を読み込めませんでした。" +
        "（処理：" + event +
        "／コード：" +
        (video.error?.code ?? "不明") +
        "）" +
        (video.error?.message
          ? " " + video.error.message
          : "")
      ));
    }

    function onAbort() {
      cleanup();
      reject(new DOMException(
        "処理を中止しました。",
        "AbortError"
      ));
    }

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(
        "動画処理がタイムアウトしました。（" + event + "）"
      ));
    }, 15000);

    video.addEventListener(event, onReady);
    video.addEventListener("error", onError);
    signal?.addEventListener("abort", onAbort);

    try {
      action?.();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function validateVideoFile(file: File): void {
  const isMp4 =
    file.type === "video/mp4" ||
    (
      (!file.type ||
        file.type === "application/octet-stream") &&
      /\.mp4$/i.test(file.name)
    );

  if (!isMp4) {
    throw new Error("MP4動画を選択してください。");
  }

  if (file.size === 0) {
    throw new Error("動画ファイルが空です。");
  }

  if (file.size > MAX_VIDEO_SIZE) {
    throw new Error(
      "動画は20MB以下のファイルを選択してください。"
    );
  }
}

export async function copyVideoFile(
  file: File
): Promise<File> {
  validateVideoFile(file);

  const buffer = await file.arrayBuffer();

  return new File([buffer], file.name, {
    type: "video/mp4",
    lastModified: file.lastModified,
  });
}

function readVideoMetadata(video: HTMLVideoElement) {
  const duration = video.duration;
  const width = video.videoWidth;
  const height = video.videoHeight;

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error(
      "動画情報を取得できませんでした。"
    );
  }

  if (duration > MAX_VIDEO_DURATION) {
    throw new Error(
      "動画の再生時間は60秒以内にしてください。"
    );
  }

  return { duration, width, height };
}

// バックアップ復元ではサムネイルを再生成せず、
// 動画サイズ・再生時間・動画情報を確認する。
export async function validateVideoMetadata(
  file: File
): Promise<void> {
  validateVideoFile(file);

  const video = document.createElement("video");
  const objectUrl = URL.createObjectURL(file);

  video.preload = "metadata";
  video.muted = true;
  video.playsInline = true;

  try {
    await waitForVideoEvent(
      video,
      "loadedmetadata",
      undefined,
      () => {
        video.src = objectUrl;
      }
    );

    readVideoMetadata(video);
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

function chooseThumbnailPositions(
  duration: number,
  previousPositions: number[]
): number[] {
  const start = duration * 0.02;
  const end = duration * 0.98;

  const minGap = duration * 0.12;
  const previousGap = duration * 0.08;

  let bestPositions = [
    duration * 0.14,
    duration * 0.50,
    duration * 0.86,
  ];

  let bestScore = -1;

  for (let attempt = 0; attempt < 120; attempt++) {
    const positions = Array.from(
      { length: 3 },
      () => start + Math.random() * (end - start)
    ).sort((a, b) => a - b);

    // 候補同士が近すぎないようにする。
    if (
      positions[1] - positions[0] < minGap ||
      positions[2] - positions[1] < minGap
    ) {
      continue;
    }

    if (previousPositions.length === 0) {
      return positions;
    }

    // 前回の候補位置から離れた位置を優先する。
    const distance = Math.min(
      ...positions.flatMap((position) =>
        previousPositions.map((previous) =>
          Math.abs(position - previous)
        )
      )
    );

    if (distance >= previousGap) {
      return positions;
    }

    if (distance > bestScore) {
      bestScore = distance;
      bestPositions = positions;
    }
  }

  return bestPositions;
}

export async function createVideoThumbnailCandidates(
  file: File,
  signal?: AbortSignal,
  previousPositions: number[] = []
): Promise<VideoThumbnailResult> {
  validateVideoFile(file);

  const video = document.createElement("video");
  const objectUrl = URL.createObjectURL(file);

  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;

  const canvas = document.createElement("canvas");

  try {
    await waitForVideoEvent(
      video,
      "loadedmetadata",
      signal,
      () => {
        video.src = objectUrl;
      }
    );

    const {
      duration,
      width,
      height,
    } = readVideoMetadata(video);

    if (video.readyState < 2) {
      await waitForVideoEvent(
        video,
        "loadeddata",
        signal
      );
    }

    const scale = Math.min(
      1,
      1200 / Math.max(width, height)
    );

    canvas.width = Math.max(
      1,
      Math.round(width * scale)
    );

    canvas.height = Math.max(
      1,
      Math.round(height * scale)
    );

    const ctx = canvas.getContext("2d");

    if (!ctx) {
      throw new Error(
        "サムネイルを生成できませんでした。"
      );
    }

    const candidates: string[] = [];
    const positions = chooseThumbnailPositions(
      duration,
      previousPositions
    );

    for (const position of positions) {
      if (signal?.aborted) {
        throw new DOMException(
          "処理を中止しました。",
          "AbortError"
        );
      }

      if (
        Math.abs(video.currentTime - position) >= 0.001
      ) {
        await waitForVideoEvent(
          video,
          "seeked",
          signal,
          () => {
            video.currentTime = position;
          }
        );
      }

      if (video.readyState < 2) {
        throw new Error(
          "動画フレームを取得できませんでした。"
        );
      }

      ctx.drawImage(
        video,
        0,
        0,
        canvas.width,
        canvas.height
      );

      candidates.push(
        canvas.toDataURL("image/jpeg", 0.85)
      );
    }

    return {
      duration,
      width,
      height,
      candidates,
      positions,
    };
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();

    URL.revokeObjectURL(objectUrl);

    canvas.width = 0;
    canvas.height = 0;
  }
}
