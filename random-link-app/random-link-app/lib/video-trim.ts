"use client";

import {
  MAX_VIDEO_SIZE,
  MAX_VIDEO_DURATION,
  validateVideoFile,
} from "./video-thumbnail";

export type VideoTrimMetadata = {
  duration: number;
  width: number;
  height: number;
};

export type VideoTrimResult = VideoTrimMetadata & {
  file: File;
};

export type VideoTrimOptions = {
  start: number;
  end: number;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
};

function abortError() {
  return new DOMException(
    "トリミングを中止しました。",
    "AbortError"
  );
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw abortError();
  }
}

function validateTrimSource(file: File) {
  const isMp4 =
    file.type === "video/mp4" ||
    (
      (!file.type ||
        file.type === "application/octet-stream") &&
      /\.mp4$/i.test(file.name)
    );

  if (!isMp4) {
    throw new Error(
      "MP4動画を選択してください。"
    );
  }

  if (file.size === 0) {
    throw new Error(
      "動画ファイルが空です。"
    );
  }

  // トリミング前は容量・時間制限を適用しない。
}

export async function readVideoTrimMetadata(
  file: File,
  signal?: AbortSignal
): Promise<VideoTrimMetadata> {
  checkAbort(signal);
  validateTrimSource(file);

  const video = document.createElement("video");
  const objectUrl = URL.createObjectURL(file);

  video.preload = "metadata";
  video.muted = true;
  video.playsInline = true;

  try {
    await new Promise<void>((resolve, reject) => {
      function cleanup() {
        clearTimeout(timer);
        video.removeEventListener(
          "loadedmetadata", onReady
        );
        video.removeEventListener(
          "error", onError
        );
        signal?.removeEventListener(
          "abort", onAbort
        );
      }

      function onReady() {
        cleanup();
        resolve();
      }

      function onError() {
        cleanup();
        reject(new Error(
          "動画を読み込めませんでした。"
        ));
      }

      function onAbort() {
        cleanup();
        reject(abortError());
      }

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(
          "動画情報の取得がタイムアウトしました。"
        ));
      }, 15000);

      video.addEventListener(
        "loadedmetadata", onReady
      );

      video.addEventListener(
        "error", onError
      );

      signal?.addEventListener(
        "abort", onAbort
      );

      if (signal?.aborted) {
        onAbort();
        return;
      }

      video.src = objectUrl;
    });

    checkAbort(signal);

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

    return { duration, width, height };
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export function validateVideoTrimRange(
  duration: number,
  start: number,
  end: number
) {
  if (
    !Number.isFinite(duration) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    duration <= 0 ||
    start < 0 ||
    end > duration ||
    end <= start
  ) {
    throw new Error(
      "トリミング範囲が正しくありません。"
    );
  }

  if (end - start > MAX_VIDEO_DURATION) {
    throw new Error(
      "切り出し範囲は60秒以内にしてください。"
    );
  }
}

export async function trimVideoFile(
  file: File,
  options: VideoTrimOptions
): Promise<VideoTrimResult> {
  const {
    start,
    end,
    signal,
    onProgress,
  } = options;

  checkAbort(signal);

  const metadata =
    await readVideoTrimMetadata(file, signal);

  validateVideoTrimRange(
    metadata.duration,
    start,
    end
  );

  // 必要な場合だけライブラリを読み込む。
  const {
    Input,
    Output,
    Conversion,
    BlobSource,
    MP4,
    Mp4OutputFormat,
    StreamTarget,
  } = await import("mediabunny");

  checkAbort(signal);

  const input = new Input({
    formats: [MP4],
    source: new BlobSource(file),
  });

  let conversion:
    Awaited<ReturnType<typeof Conversion.init>> | null = null;

  let cancelPromise: Promise<void> | null = null;
  let completed = false;
  let disposed = false;
  let sizeExceeded = false;

  function disposeInput() {
    if (!disposed) {
      disposed = true;
      input.dispose();
    }
  }

  function cancelConversion() {
    if (conversion && !cancelPromise) {
      cancelPromise =
        conversion.cancel().catch(() => {});
    }
    return cancelPromise;
  }

  function onAbort() {
    if (conversion) {
      void cancelConversion();
    } else {
      disposeInput();
    }
  }

  signal?.addEventListener("abort", onAbort);

  let outputSize = 0;

  // 出力先を20MiBに制限する。
  const buffer =
    new Uint8Array(MAX_VIDEO_SIZE);

  try {
    checkAbort(signal);
    onProgress?.(0);

    const tracks = await input.getTracks();

    checkAbort(signal);

    if (!tracks.some(
      (track) => track.type === "video"
    )) {
      throw new Error(
        "動画トラックが見つかりません。"
      );
    }

    const output = new Output({
      format: new Mp4OutputFormat({
        fastStart: false,
      }),

      target: new StreamTarget(
        new WritableStream({
          write(chunk) {
            checkAbort(signal);

            const position = chunk.position;
            const endPosition =
              position + chunk.data.byteLength;

            if (
              !Number.isSafeInteger(position) ||
              position < 0
            ) {
              throw new Error(
                "動画の出力位置が不正です。"
              );
            }

            if (endPosition > MAX_VIDEO_SIZE) {
              sizeExceeded = true;
              throw new Error(
                "切り出し後の動画が20MBを超えます。"
              );
            }

            buffer.set(
              chunk.data,
              position
            );

            outputSize = Math.max(
              outputSize,
              endPosition
            );
          },
        })
      ),
    });

    conversion = await Conversion.init({
      input,
      output,

      tracks: "all",

      trim: {
        start,
        end,
      },

      copy: {
        mode: "forced",
        boundaryPolicy: "expand",
      },

      showWarnings: false,
    });

    checkAbort(signal);

    if (
      !conversion.isValid ||
      conversion.discardedTracks.length > 0
    ) {
      throw new Error(
        "この動画または指定範囲は" +
        "再エンコードなしで切り出せません。" +
        "範囲を変更して再試行してください。"
      );
    }

    let lastProgress = 0;

    conversion.onProgress = (progress: number) => {
      const percent = Math.max(
        lastProgress,
        Math.min(
          99,
          Math.floor(progress * 100)
        )
      );

      if (percent !== lastProgress) {
        lastProgress = percent;
        onProgress?.(percent);
      }
    };

    await conversion.execute();

    completed = true;

    checkAbort(signal);

    if (sizeExceeded) {
      throw new Error(
        "切り出し後の動画が20MBを超えます。"
      );
    }

    if (outputSize === 0) {
      throw new Error(
        "動画を切り出せませんでした。"
      );
    }

    const filename =
      file.name.replace(/\.mp4$/i, "") +
      "-trim.mp4";

    const resultFile = new File(
      [buffer.subarray(0, outputSize)],
      filename,
      {
        type: "video/mp4",
        lastModified: Date.now(),
      }
    );

    // 既存のファイル制限を適用する。
    validateVideoFile(resultFile);

    const resultMetadata =
      await readVideoTrimMetadata(
        resultFile,
        signal
      );

    if (
      resultMetadata.duration >
        MAX_VIDEO_DURATION
    ) {
      throw new Error(
        "切り出し後の動画が60秒を超えます。"
      );
    }

    checkAbort(signal);
    onProgress?.(100);

    return {
      file: resultFile,
      ...resultMetadata,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw abortError();
    }

    if (sizeExceeded) {
      throw new Error(
        "切り出し後の動画が20MBを超えます。" +
        "切り出し範囲を短くしてください。"
      );
    }

    throw error;
  } finally {
    signal?.removeEventListener(
      "abort", onAbort
    );

    if (!completed) {
      await cancelConversion();
    }

    disposeInput();
  }
}
