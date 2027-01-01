
"use client";

import { useState, useRef, useEffect } from "react";

import VideoThumbnailFrame from "@/components/VideoThumbnailFrame";
import VideoTrimDialog from "@/components/VideoTrimDialog";
import { readVideoTrimMetadata } from "@/lib/video-trim";
import {
  createVideoThumbnailCandidates,
  copyVideoFile,
  validateVideoFile,
  MAX_VIDEO_SIZE,
  MAX_VIDEO_DURATION,
  type VideoThumbnailResult,
} from "@/lib/video-thumbnail";
import {
  insertClientLink,
  reserveClientLinkId,
} from "@/lib/client-db";
import { downloadThumbnail } from "@/lib/download-thumbnail";
import { useDownloadToast } from "@/components/DownloadToastProvider";
import { getDisplayImageUrl } from "@/lib/display-image-url";
import { saveThumbnailHistory } from "@/lib/thumbnail-history";
import { getWritableDownloadFolder } from "@/lib/download-folder";

type Props = {
  genres: string[];
  initialUrl?: string;
  initialTitle?: string;
};

type BulkVideoSelection =
  VideoThumbnailResult & {
    file: File;
    displayMode: "video" | "image";
    selectedIndex: number;
    previous: {
      thumbnailUrl: string;
      candidates: string[];
      showAllCandidates: boolean;
    };
  };

type BulkTrimTarget = {
  number: number;
  value: string;
  source: File;
};

type UrlItem = {
  number: number;
  value: string;
  valid: boolean;
  title: string;
  thumbnailUrl: string;
  imageFit: "cover" | "contain";
  candidates: string[];
  showAllCandidates: boolean;
  video?: BulkVideoSelection;
  videoError?: string;
  genre: string;
  showInAll: boolean;
  showInGenre: boolean;
  status:
    | "pending"
    | "loading"
    | "ready"
    | "metadata_error"
    | "unsafe"
    | "safety_error"
    | "retry";
  notice: string;
  saveStatus: "unsaved" | "saving" | "saved" | "failed";
  safetyStatus: "unchecked" | "safe" | "unsafe" | "error";
};

const MAX_URLS = 100;
const MAX_BULK_VIDEO_BYTES = 100 * 1024 * 1024;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return (
      (parsed.protocol === "http:" ||
        parsed.protocol === "https:") &&
      Boolean(parsed.hostname) &&
      !/\s/.test(value)
    );
  } catch {
    return false;
  }
}

async function checkUrlsSafety(
  urls: string[]
): Promise<boolean[]> {
  const BATCH_SIZE = 10;
  const MAX_ATTEMPTS = 3;
  const safeResults: boolean[] = [];

  const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  for (let offset = 0; offset < urls.length; offset += BATCH_SIZE) {
    const batch = urls.slice(offset, offset + BATCH_SIZE);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let response: Response;

      try {
        response = await fetch("/api/check-urls", {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ urls: batch }),
        });
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) {
          throw error;
        }

        await wait(attempt * 10000);
        continue;
      }

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        const message =
          typeof data?.error === "string"
            ? data.error
            : "URLの安全性を確認できません。";

        const rateLimited =
          response.status === 429 ||
          message.includes("(429)");

        const retryable =
          rateLimited ||
          [408, 500, 502, 503, 504].includes(response.status);

        if (retryable && attempt < MAX_ATTEMPTS) {
          await wait(
            rateLimited ? 65000 : attempt * 10000
          );
          continue;
        }

        throw new Error(message);
      }

      const results = data?.results;

      if (
        !Array.isArray(results) ||
        results.length !== batch.length ||
        results.some(
          (result, index) =>
            !result ||
            result.url !== batch[index] ||
            typeof result.safe !== "boolean"
        )
      ) {
        throw new Error(
          "安全性確認の結果が正しく取得できませんでした。"
        );
      }

      safeResults.push(
        ...results.map(
          (result: { safe: boolean }) => result.safe
        )
      );

      break;
    }
  }

  return safeResults;
}


function applySafetyResults(
  currentItems: UrlItem[],
  targetNumbers: number[],
  safeResults: boolean[]
): UrlItem[] {
  return currentItems.map((item) => {
    const index = targetNumbers.indexOf(item.number);

    if (index === -1 || item.saveStatus === "saved") {
      return item;
    }

    return {
      ...item,
      safetyStatus: safeResults[index] ? "safe" : "unsafe",
    };
  });
}

function isSaveCandidate(item: UrlItem): boolean {
  return (
    item.valid &&
    (item.status === "ready" ||
      item.status === "metadata_error") &&
    item.safetyStatus === "safe" &&
    item.saveStatus !== "saved" &&
    item.title.trim().length > 0 &&
    item.genre.trim().length > 0
  );
}

function getExcludedNumbers(items: UrlItem[]): number[] {
  return items
    .filter(
      (item) =>
        item.saveStatus !== "saved" &&
        !isSaveCandidate(item)
    )
    .map((item) => item.number);
}

function getExcludeReason(item: UrlItem): string {
  if (!item.valid) {
    return "URL形式が不正";
  }

  if (
    item.status === "unsafe" ||
    item.safetyStatus === "unsafe"
  ) {
    return "危険なURL";
  }

  if (!item.title.trim()) {
    return "タイトル未入力";
  }

  if (!item.genre.trim()) {
    return "ジャンル未指定";
  }

  if (item.safetyStatus !== "safe") {
    return "安全性を確認できません";
  }

  if (
    item.status !== "ready" &&
    item.status !== "metadata_error"
  ) {
    return "URLの読み込みが未完了";
  }

  return "登録できない状態";
}

async function checkSafetyForSave(
  currentItems: UrlItem[]
): Promise<UrlItem[]> {
  const targets = currentItems.filter(
    (item) =>
      item.valid &&
      item.saveStatus !== "saved" &&
      item.status !== "unsafe"
  );

  if (targets.length === 0) {
    return currentItems;
  }

  const results = await checkUrlsSafety(
    targets.map((item) => item.value)
  );

  return applySafetyResults(
    currentItems,
    targets.map((item) => item.number),
    results
  );
}

async function convertThumbnailFile(
  file: File
): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("画像ファイルを選択してください。");
  }

  if (file.type === "image/gif") {
    if (file.size > 20 * 1024 * 1024) {
      throw new Error(
        "GIF画像は20MB以下のファイルを選択してください。"
      );
    }

    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error("GIF画像の読み込みに失敗しました。"));
        }
      };

      reader.onerror = () => {
        reject(new Error("GIF画像の読み込みに失敗しました。"));
      };

      reader.readAsDataURL(file);
    });
  }

  const objectUrl = URL.createObjectURL(file);

  try {
    const img = new Image();

    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () =>
        reject(new Error("画像を読み込めませんでした。"));
      img.src = objectUrl;
    });

    const maxSize = 1200;
    const scale = Math.min(
      1,
      maxSize / img.width,
      maxSize / img.height
    );

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));

    const ctx = canvas.getContext("2d");

    if (!ctx) {
      throw new Error("画像の処理に失敗しました。");
    }

    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export default function MultipleRegisterForm({
  genres,
  initialUrl = "",
  initialTitle = "",
}: Props) {
const [urlText, setUrlText] = useState(initialUrl);
const [repeatCount, setRepeatCount] = useState("1");
const [genre, setGenre] = useState("New");
const [availableGenres, setAvailableGenres] = useState(genres);
  const [showGenreAdd, setShowGenreAdd] = useState(false);
  const [newGenre, setNewGenre] = useState("");
  const [items, setItems] = useState<UrlItem[]>([]);

  const [videoProcessingNumber, setVideoProcessingNumber] =
    useState<number | null>(null);

  const videoTaskRef = useRef<{
    number: number;
    controller: AbortController;
  } | null>(null);

  const [bulkTrimTarget, setBulkTrimTarget] =
    useState<BulkTrimTarget | null>(null);

  const bulkTrimTargetRef =
    useRef<BulkTrimTarget | null>(null);

  const selectedVideoBytes = items.reduce(
    (total, item) =>
      total +
      (
        item.saveStatus !== "saved"
          ? item.video?.file.size ?? 0
          : 0
      ),
    0
  );
  const [error, setError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const [fetchProgress, setFetchProgress] = useState(0);
  const [fetchTotal, setFetchTotal] = useState(0);
  const [metadataRetryWait, setMetadataRetryWait] =
  useState<{
    secondsLeft: number;
    reason: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState(0);
  const [saveTotal, setSaveTotal] = useState(0);
  const [isCheckingSafety, setIsCheckingSafety] = useState(false);
  const [showExcludeConfirm, setShowExcludeConfirm] = useState(false);
const preDownloadIdsRef = useRef<
  Map<
    number,
    {
      url: string;
      id: number;
      savedFiles: Map<string, string>;
    }
  >
>(new Map());

const downloadRunningNumbersRef =
  useRef<Set<number>>(new Set());
const pendingDownloadsRef =
  useRef<Map<number, Promise<void>>>(new Map());
const { showToast } = useDownloadToast();

useEffect(() => {
  return () => {
    videoTaskRef.current?.controller.abort();
    videoTaskRef.current = null;
    bulkTrimTargetRef.current = null;
  };
}, []);

function setBulkTrimSelection(
  target: BulkTrimTarget | null
) {
  bulkTrimTargetRef.current = target;
  setBulkTrimTarget(target);
}

function resetBulkVideoTask() {
  videoTaskRef.current?.controller.abort();
  videoTaskRef.current = null;
  setVideoProcessingNumber(null);
  setBulkTrimSelection(null);
}

function setBulkVideoError(
  target: UrlItem,
  message?: string
) {
  setItems((prev) =>
    prev.map((item) =>
      item.number === target.number &&
      item.value === target.value &&
      item.saveStatus !== "saved"
        ? { ...item, videoError: message }
        : item
    )
  );
}

function openBulkVideoTrim(item: UrlItem) {
  if (
    isFetching ||
    isSaving ||
    isCheckingSafety ||
    videoTaskRef.current ||
    bulkTrimTargetRef.current ||
    !item.valid ||
    item.safetyStatus === "unsafe" ||
    item.saveStatus === "saved" ||
    !item.video
  ) {
    return;
  }

  setBulkTrimSelection({
    number: item.number,
    value: item.value,
    source: item.video.file,
  });
}

async function prepareBulkVideo(
  item: UrlItem,
  file: File,
  trimmedFrom?: File
) {
  if (
    isFetching ||
    isSaving ||
    isCheckingSafety ||
    videoTaskRef.current ||
    bulkTrimTargetRef.current ||
    !item.valid ||
    item.safetyStatus === "unsafe" ||
    item.saveStatus === "saved"
  ) {
    return;
  }

  const controller = new AbortController();

  videoTaskRef.current = {
    number: item.number,
    controller,
  };

  setVideoProcessingNumber(item.number);
  setBulkVideoError(item);

  try {
    // 他の動画プレビューを停止してから処理する。
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve());
      });
    });

    if (controller.signal.aborted) return;

    // 新しい動画が登録上限を超える場合は、
    // コピーする前にトリミング画面を表示する。
    if (!trimmedFrom && item.video?.file !== file) {
      const metadata = await readVideoTrimMetadata(
        file,
        controller.signal
      );

      if (
        controller.signal.aborted ||
        videoTaskRef.current?.controller !== controller
      ) {
        return;
      }

      if (
        file.size > MAX_VIDEO_SIZE ||
        metadata.duration > MAX_VIDEO_DURATION
      ) {
        setBulkTrimSelection({
          number: item.number,
          value: item.value,
          source: file,
        });
        return;
      }
    }

    validateVideoFile(file);

    // 差し替え対象の動画を除外し、
    // 実際に登録する動画の容量で判定する。
    const otherBytes = items.reduce(
      (total, current) =>
        total +
        (
          current.number !== item.number &&
          current.saveStatus !== "saved"
            ? current.video?.file.size ?? 0
            : 0
        ),
      0
    );

    if (
      otherBytes + file.size >
      MAX_BULK_VIDEO_BYTES
    ) {
      throw new Error(
        "未登録動画の合計容量は100MBまでです。"
      );
    }

    const preparedFile =
      item.video?.file === file
        ? file
        : await copyVideoFile(file);

    if (controller.signal.aborted) return;

    const result =
      await createVideoThumbnailCandidates(
        preparedFile,
        controller.signal,
        item.video?.file === preparedFile
          ? item.video.positions
          : []
      );

    if (
      controller.signal.aborted ||
      videoTaskRef.current?.controller !== controller
    ) {
      return;
    }

    setItems((prev) =>
      prev.map((current) => {
        if (
          current.number !== item.number ||
          current.value !== item.value ||
          current.saveStatus === "saved"
        ) {
          return current;
        }

        const previous =
          current.video?.previous ?? {
            thumbnailUrl: current.thumbnailUrl,
            candidates: current.candidates,
            showAllCandidates:
              current.showAllCandidates,
          };

        const displayMode =
          current.video &&
          (
            current.video.file === preparedFile ||
            current.video.file === trimmedFrom
          )
            ? current.video.displayMode
            : "video";

        return {
          ...current,
          thumbnailUrl: result.candidates[0] ?? "",
          candidates: result.candidates,
          showAllCandidates: false,
          videoError: undefined,
          video: {
            ...result,
            file: preparedFile,
            displayMode,
            selectedIndex: 0,
            previous,
          },
        };
      })
    );
  } catch (error) {
    if (
      !controller.signal.aborted &&
      videoTaskRef.current?.controller === controller
    ) {
      setBulkVideoError(
        item,
        error instanceof Error
          ? error.message
          : "動画処理に失敗しました。"
      );
    }
  } finally {
    if (
      videoTaskRef.current?.controller === controller
    ) {
      videoTaskRef.current = null;
      setVideoProcessingNumber(null);
    }
  }
}

function changeBulkVideoMode(
  number: number,
  mode: "video" | "image"
) {
  if (
    isSaving ||
    isCheckingSafety ||
    videoTaskRef.current ||
    bulkTrimTargetRef.current
  ) {
    return;
  }

  setItems((prev) =>
    prev.map((item) =>
      item.number === number &&
      item.video &&
      item.saveStatus !== "saved"
        ? {
            ...item,
            video: {
              ...item.video,
              displayMode: mode,
            },
          }
        : item
    )
  );
}

function removeBulkVideo(number: number) {
  if (
    isSaving ||
    isCheckingSafety ||
    videoTaskRef.current ||
    bulkTrimTargetRef.current
  ) {
    return;
  }

  setItems((prev) =>
    prev.map((item) =>
      item.number === number &&
      item.video &&
      item.saveStatus !== "saved"
        ? {
            ...item,
            ...item.video.previous,
            video: undefined,
            videoError: undefined,
          }
        : item
    )
  );
}

    async function handleThumbnailFile(
    number: number,
    file: File | undefined
  ) {
    if (
      !file ||
      isSaving ||
      isCheckingSafety ||
      videoTaskRef.current ||
      bulkTrimTargetRef.current ||
      items.some(
        (item) => item.number === number && item.video
      )
    ) {
      return;
    }

    try {
      const thumbnailUrl = await convertThumbnailFile(file);

      setItems((prev) =>
        prev.map((item) =>
          item.number === number &&
          item.saveStatus !== "saved" &&
          !item.video
            ? { ...item, thumbnailUrl }
            : item
        )
      );

      setError("");
    } catch (error) {
      setError(
        error instanceof Error
          ? `No.${number}：${error.message}`
          : `No.${number}：画像の読み込みに失敗しました。`
      );
    }
    }

async function waitBeforeMetadataRetry(
  seconds: number,
  reason: string
) {
  for (let left = seconds; left > 0; left--) {
    setMetadataRetryWait({
      secondsLeft: left,
      reason,
    });

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 1000);
    });
  }

  setMetadataRetryWait(null);
}

async function fetchItemMetadata(
  item: UrlItem
): Promise<UrlItem> {
  if (!item.valid) {
    return item;
  }

  const MAX_ATTEMPTS = 3;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch("/api/scan-images", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ url: item.value }),
      });

      const data = await res.json();

      if (res.status === 429) {
        if (attempt < MAX_ATTEMPTS) {
          await waitBeforeMetadataRetry(
            65,
            `アクセス制限が発生しました（再試行 ${attempt}/${MAX_ATTEMPTS - 1}）`
          );
          continue;
        }

        return {
          ...item,
          status: "retry",
          notice:
            "アクセス制限が続いたため自動再試行を停止しました。後で再試行してください。",
        };
      }

      if (!res.ok) {
        const message =
          data.error ||
          "ページ情報の取得に失敗しました。";

        if (data.errorCode === "UNSAFE_URL") {
          return {
            ...item,
            status: "unsafe",
            notice: message,
          };
        }

        if (data.errorCode === "METADATA_FETCH_FAILED") {
          return {
            ...item,
            status: "metadata_error",
            notice: message,
          };
        }

        // 安全性確認の一時的な失敗も再試行する
        if (
          res.status === 503 &&
          data.errorCode === "SAFETY_CHECK_FAILED" &&
          attempt < MAX_ATTEMPTS
        ) {
          await waitBeforeMetadataRetry(
            attempt * 20,
            `安全性確認に失敗しました（再試行 ${attempt}/${MAX_ATTEMPTS - 1}）`
          );
          continue;
        }

        return {
          ...item,
          status: "safety_error",
          notice: message,
        };
      }

      return {
        ...item,
        value: data.url || item.value,
        title: data.title || item.title,
        thumbnailUrl: data.thumbnailUrl || "",
        candidates: Array.isArray(data.images)
          ? data.images
          : [],
        status: "ready",
        notice: "",
      };
    } catch {
      if (attempt < MAX_ATTEMPTS) {
        await waitBeforeMetadataRetry(
          attempt * 10,
          `通信に失敗しました（再試行 ${attempt}/${MAX_ATTEMPTS - 1}）`
        );
        continue;
      }

      return {
        ...item,
        status: "retry",
        notice:
          "通信に失敗しました。自動再試行の上限に達したため、後でもう一度取得してください。",
      };
    }
  }

  return {
    ...item,
    status: "retry",
    notice: "ページ情報を取得できませんでした。",
  };
}

    async function fetchAllMetadata(targetItems: UrlItem[]) {
    if (isFetching) {
      return;
    }

    const metadataCache = new Map<string, UrlItem>();
    const targets = targetItems.filter(
      (item) =>
        item.valid &&
        (item.status === "pending" ||
          item.status === "retry" ||
          item.status === "safety_error")
    );

    setIsFetching(true);
    setFetchProgress(0);
    setFetchTotal(targets.length);

    try {
      for (let index = 0; index < targets.length; index++) {
        const target = targets[index];

        setItems((prev) =>
          prev.map((item) =>
            item.number === target.number
              ? { ...item, status: "loading" }
              : item
          )
        );

        const cached = metadataCache.get(target.value);

        const result = cached
          ? {
              ...target,
              value: cached.value,
              title: cached.title,
              thumbnailUrl: cached.thumbnailUrl,
              candidates: [...cached.candidates],
              status: cached.status,
              notice: cached.notice,
            }
          : await fetchItemMetadata(target);

        if (!cached && result.status === "ready") {
          metadataCache.set(target.value, result);
        }

        setItems((prev) =>
          prev.map((item) =>
            item.number === target.number
              ? {
                  ...item,
                  ...result,
                }
              : item
          )
        );

        setFetchProgress(index + 1);

        if (result.status === "retry") {
          // アクセス制限や通信エラーの場合は
          // 残りを未取得のまま保持する。
          break;
        }
      }
    } finally {
  setMetadataRetryWait(null);
  setIsFetching(false);
    }
    }
  
  function handleLoad() {
  if (isFetching || isSaving || isCheckingSafety) {
    return;
  }

  const lines = urlText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length > MAX_URLS) {
      setError(
        `一度に読み込めるURLは${MAX_URLS}件までです。` +
          "URLを減らして再試行してください。"
      );
      setItems([]);
      setHasLoaded(false);
      return;
    }

    if (lines.length === 0) {
      setError("URLを1件以上入力してください。");
      setItems([]);
      setHasLoaded(false);
      return;
    }

    const count = Number(repeatCount);

    if (!Number.isInteger(count) || count < 1 || count > MAX_URLS) {
      setError(`繰り返し回数は1〜${MAX_URLS}回で指定してください。`);
      setItems([]);
      setHasLoaded(false);
      return;
    }

    if (lines.length * count > MAX_URLS) {
      setError(
        `URLの合計が${MAX_URLS}件を超えます。` +
        `（${lines.length}件 × ${count}回）`
      );
      setItems([]);
      setHasLoaded(false);
      return;
    }

    const expandedLines = lines.flatMap((value) =>
      Array.from({ length: count }, () => value)
    );

const nextItems: UrlItem[] = expandedLines.map(
  (value, index) => ({
    number: index + 1,
    value,
    valid: isValidHttpUrl(value),
    title:
      value === initialUrl && initialTitle.trim()
        ? initialTitle.trim()
        : value,
    thumbnailUrl: "",
    imageFit: "contain",
    candidates: [],
    showAllCandidates: false,
    genre: showGenreAdd ? newGenre.trim() || "New" : genre,
    showInAll: true,
    showInGenre: true,
    status: "pending",
    notice: "",
    saveStatus: "unsaved",
    safetyStatus: "unchecked",
  })
);

preDownloadIdsRef.current.clear();

resetBulkVideoTask();
setItems(nextItems);
setError("");
setHasLoaded(true);
void fetchAllMetadata(nextItems);
  }

type AutoDownloadPreparation = {
  enabled: boolean;
  folder: FileSystemDirectoryHandle | null;
  error: string;
};

async function prepareAutoDownload(
  currentItems: UrlItem[]
): Promise<AutoDownloadPreparation> {
  const enabled =
    localStorage.getItem(
      "randomLinkAutoThumbnailDownload"
    ) === "true";

  const result: AutoDownloadPreparation = {
    enabled,
    folder: null,
    error: "",
  };

  if (!enabled) return result;

  const hasThumbnail = currentItems.some(
    (item) =>
      item.valid &&
      item.saveStatus !== "saved" &&
      item.status !== "unsafe" &&
      item.thumbnailUrl.trim()
  );

  if (!hasThumbnail) return result;

  try {
    const folder = await getWritableDownloadFolder();

    result.folder = folder;

    if (!folder) {
      result.error = "保存先フォルダが設定されていません。";
    }
  } catch (error) {
    result.error =
      error instanceof Error
        ? error.name + ": " + error.message
        : String(error);
  }

  return result;
}

async function handleRequestSave() {
  if (
    videoTaskRef.current ||
    bulkTrimTargetRef.current
  ) return;
  if (
    !hasLoaded ||
    isFetching ||
    isSaving ||
    isCheckingSafety
  ) {
    return;
  }

  if (
    items.length > 0 &&
    items.every((item) => item.saveStatus === "saved")
  ) {
    setError("");
    setSaveNotice("すべて登録済みです。");
    return;
  }

  setSaveNotice("");
  setIsCheckingSafety(true);
  setShowExcludeConfirm(false);
  setError("");

  try {
    const autoDownload = await prepareAutoDownload(items);

    // 登録対象の安全性を自動確認する
    const checkedItems = await checkSafetyForSave(items);

    // 判定結果をカードに反映する
    setItems(checkedItems);

    const candidates = checkedItems.filter(isSaveCandidate);

    if (candidates.length === 0) {
      setError(
        "登録可能なURLがありません。" +
        "安全性確認やタイトルの入力状態を確認してください。"
      );
      return;
    }

    const excludedNumbers = getExcludedNumbers(checkedItems);

    if (excludedNumbers.length > 0) {
      setShowExcludeConfirm(true);
      return;
    }

  await saveCheckedItems(checkedItems, autoDownload);
  
  } catch (e) {
    const message =
      e instanceof Error
        ? e.message
        : "URLの安全性を確認できませんでした。";

    setItems((prev) =>
      prev.map((item) =>
        item.valid &&
        item.saveStatus !== "saved" &&
        item.status !== "unsafe"
          ? {
              ...item,
              safetyStatus: "error" as const,
            }
          : item
      )
    );

    setError(message);
  } finally {
    setIsCheckingSafety(false);
  }
}

async function handleConfirmExclude() {
  if (
    videoTaskRef.current ||
    bulkTrimTargetRef.current
  ) return;
  if (
    !showExcludeConfirm ||
    isFetching ||
    isSaving ||
    isCheckingSafety
  ) {
    return;
  }

  setIsCheckingSafety(true);
  setError("");

  try {
    const previousExcluded = getExcludedNumbers(items);

    const autoDownload = await prepareAutoDownload(items);

    // 除外して保存する直前にも安全性を再確認する
    const checkedItems = await checkSafetyForSave(items);
    setItems(checkedItems);

    const nextExcluded = getExcludedNumbers(checkedItems);

    // 新しく登録不可になったURLがあれば保存を中止
    const changed = nextExcluded.some(
      (number) => !previousExcluded.includes(number)
    );

    if (changed) {
      setError(
        "登録できないURLが増えました。" +
        "除外対象を再確認してください。"
      );
      return;
    }

    const candidates = checkedItems.filter(isSaveCandidate);

    if (candidates.length === 0) {
      setError("登録可能なURLがありません。");
      return;
    }

    setShowExcludeConfirm(false);
    await saveCheckedItems(checkedItems, autoDownload);
  } catch (e) {
    setItems((prev) =>
      prev.map((item) =>
        item.valid &&
        item.saveStatus !== "saved" &&
        item.status !== "unsafe"
          ? { ...item, safetyStatus: "error" as const }
          : item
      )
    );

    setError(
      e instanceof Error
        ? e.message
        : "安全性を確認できませんでした。"
    );
  } finally {
    setIsCheckingSafety(false);
  }
}

async function saveCheckedItems(
  checkedItems: UrlItem[],
  autoDownload: AutoDownloadPreparation
) {
const targets = checkedItems.filter(isSaveCandidate);

if (targets.length === 0) {
  return;
}

const autoDownloadEnabled = autoDownload.enabled;
const autoDownloadFolder = autoDownload.folder;

let autoSavedCount = 0;
let autoFailedCount = 0;
let autoAlreadySavedCount = 0;
let autoNoImageCount = 0;
let autoHistoryFailedCount = 0;
let firstAutoError = "";

function recordAutoFailure(error: unknown) {
  autoFailedCount++;

  if (!firstAutoError) {
    firstAutoError =
      error instanceof Error
        ? error.name + ": " + error.message
        : String(error);
  }
}

setIsSaving(true);
  setSaveProgress(0);
  setSaveTotal(targets.length);

  const failedNumbers: number[] = [];

  try {
    for (const [index, item] of targets.entries()) {
      setItems((prev) =>
        prev.map((current) =>
          current.number === item.number
            ? { ...current, saveStatus: "saving" }
            : current
        )
      );

try {
// このカードの画像保存が進行中なら完了を待つ。
// 保存失敗時もカード登録自体は続行する。
const pendingDownload =
  pendingDownloadsRef.current.get(item.number);

if (pendingDownload) {
  await pendingDownload;
}

const preDownload =
  preDownloadIdsRef.current.get(item.number);

const insertedId = await insertClientLink({
  reservedId:
    preDownload?.url === item.value
      ? preDownload.id
      : undefined,
  url: item.value,
  title: item.title.trim(),
  thumbnailUrl: item.thumbnailUrl,
  videoFile: item.video?.file,
  displayMode: item.video?.displayMode,
  genre: item.genre,
  imageFit: item.imageFit,
  showInAll: item.showInAll ? 1 : 0,
  showInGenre: item.showInGenre ? 1 : 0,
});

// 手動保存済みの同じ画像は重複ダウンロードしない。
const autoDownloaded =
  preDownloadIdsRef.current.get(item.number);

const alreadySaved =
  autoDownloaded?.url === item.value &&
  autoDownloaded.id === insertedId &&
  autoDownloaded.savedFiles.has(item.thumbnailUrl);

// 自動保存はURL登録完了後に実行する。
if (autoDownloadEnabled && !item.thumbnailUrl.trim()) {
  autoNoImageCount++;
} else if (autoDownloadEnabled && alreadySaved) {
  autoAlreadySavedCount++;
} else if (
  autoDownloadEnabled &&
  !autoDownloadFolder
) {
  recordAutoFailure(
    autoDownload.error || "保存先を利用できません。"
  );
} else if (
  autoDownloadEnabled &&
  autoDownloadFolder
) {
  try {
    const candidateNumber = item.video
    ? item.video.selectedIndex + 1
    : Math.max(
        1,
        item.candidates.findIndex(
          (candidate) =>
            candidate === item.thumbnailUrl
        ) + 1
      );

    const result = await downloadThumbnail(
      getDisplayImageUrl(item.thumbnailUrl),
      item.title || "thumbnail",
      insertedId,
      candidateNumber,
      undefined,
      autoDownloadFolder
    );

    if (result.ok && result.saveMethod === "folder") {
      autoSavedCount++;

      try {
        await saveThumbnailHistory(
          insertedId,
          result.fileName
        );
      } catch (error) {
        autoHistoryFailedCount++;
        console.error(
          `No.${item.number}の自動保存履歴の記録に失敗しました:`,
          error
        );
      }
    } else {
      recordAutoFailure(
        result.ok
          ? "フォルダに保存されませんでした。"
          : result.error
      );

      console.warn(
        `No.${item.number}の画像自動保存に失敗しました:`,
        result.ok
          ? "フォルダに保存されませんでした"
          : result.error
      );
    }
  } catch (error) {
    recordAutoFailure(error);

    console.error(
      `No.${item.number}の画像自動保存エラー:`,
      error
    );
  }
}

        setItems((prev) =>
          prev.map((current) =>
            current.number === item.number
              ? {
                  ...current,
                  saveStatus: "saved",
                  video: undefined,
                  videoError: undefined,
                }
              : current
          )
        );
      } catch {
        failedNumbers.push(item.number);

        setItems((prev) =>
          prev.map((current) =>
            current.number === item.number
              ? { ...current, saveStatus: "failed" }
              : current
          )
        );
      }

      setSaveProgress(index + 1);
    }

    if (autoDownloadEnabled) {
      const messages = [
        "画像自動保存結果",
        "",
        "カード登録成功：" +
          (targets.length - failedNumbers.length) + "件",
        "画像保存成功：" + autoSavedCount + "件",
        "画像保存失敗：" + autoFailedCount + "件",
        "手動保存済み：" + autoAlreadySavedCount + "件",
        "サムネイルなし：" + autoNoImageCount + "件",
      ];

      if (autoHistoryFailedCount > 0) {
        messages.push(
          "保存履歴の記録失敗：" +
          autoHistoryFailedCount + "件"
        );
      }

      if (firstAutoError) {
        messages.push(
          "",
          "最初の保存失敗理由：",
          firstAutoError
        );
      }

      window.alert(messages.join("\n"));
    }

    if (failedNumbers.length > 0) {
      setError(
        `No.${failedNumbers.join("、No.")}の保存に失敗しました。`
      );
    } else {
      setError("");
      window.location.assign("/");
    }
  } finally {
    setIsSaving(false);
  }
}
  const validCount = items.filter(
    (item) => item.valid
  ).length;

  const errorCount = items.length - validCount;

  const unsafeCount = items.filter(
    (item) =>
      item.status === "unsafe" ||
      item.safetyStatus === "unsafe"
  ).length;
  
  return (
    <div className="panel form">
      <h2>複数URL登録</h2>

      <label>
        登録するURL（改行区切り）
        <textarea
          value={urlText}
          onChange={(e) => setUrlText(e.target.value)}
          rows={6}
          placeholder={
            "https://example.com/1\n" +
            "https://example.com/2\n" +
            "https://example.com/3"
          }
        />
      </label>

      <label
        style={{
          display: "flex",
          justifyContent: "flex-end",
          alignItems: "center",
          gap: "8px",
          marginTop: "8px",
          marginBottom: "12px",
        }}
      >
        繰り返し登録
        <input
          type="number"
          min="1"
          max="100"
          step="1"
          value={repeatCount}
          onChange={(e) => setRepeatCount(e.target.value)}
          style={{
            width: "68px",
            textAlign: "center",
          }}
          disabled={isFetching || isSaving || isCheckingSafety}
        />
        回
      </label>

<button
  type="button"
  className="btn primary"
  onClick={handleLoad}
disabled={isFetching || isSaving || isCheckingSafety}
>
  {isFetching ? "ページ情報を取得中..." : "URLを読み込む"}
</button>

{isFetching && metadataRetryWait && (
  <p role="status" style={{ color: "#b45309" }}>
    {metadataRetryWait.reason}
    <br />
    あと {metadataRetryWait.secondsLeft} 秒で
    自動的に取得を再開します。
  </p>
)}

{hasLoaded &&
  !isFetching &&
  items.some(
    (item) =>
      item.valid &&
      (item.status === "pending" ||
        item.status === "retry" ||
        item.status === "safety_error")
  ) && (
    <button
      type="button"
      className="btn"
      onClick={() => void fetchAllMetadata(items)}
    >
      未取得・失敗したURLを再試行
    </button>
  )}

{error && !hasLoaded && (
  <p role="alert" style={{ color: "crimson" }}>
    {error}
  </p>
)}

      {hasLoaded && (
        <div style={{ marginTop: 20 }}>
          <h3>読み込み結果</h3>

<p>
  読み込み対象：{items.length}件
  <br />
  URL形式が正常：{validCount}件
  <br />
  URL形式エラー：{errorCount}件
  <br />
  危険URL：{unsafeCount}件
</p>

{!showGenreAdd && (
<div>
  <label htmlFor="bulk-genre">
    ジャンルの一括指定
  </label>

  <div
    style={{
      display: "flex",
      alignItems: "center",
      gap: 8,
    }}
  >
    <select
      id="bulk-genre"
      value={genre}
      onChange={(e) => setGenre(e.target.value)}
      style={{
        flex: 1,
        minWidth: 0,
      }}
    >
      <option value="New">New</option>
{availableGenres
  .filter((g) => g !== "New")
  .map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
    </select>

<button
  type="button"
  className="btn primary primary-when-enabled"
  disabled={!hasLoaded || isFetching || isSaving || isCheckingSafety}
        onClick={() => {
setItems((prev) =>
  prev.map((item) =>
    item.saveStatus === "saved"
      ? item
      : { ...item, genre }
  )
          );
        }}
        style={{
          flexShrink: 0,
          whiteSpace: "nowrap",
        }}
      >
        全件に適用
      </button>
  </div>
</div>

)}

<button
  type="button"
  style={{ width: "100%", marginTop: 12, marginBottom: 16 }}
  disabled={isFetching}
  onClick={() => {
    if (showGenreAdd) {
      setNewGenre("");
    }
    setShowGenreAdd((prev) => !prev);
  }}
>
  {showGenreAdd
    ? "← 既存ジャンルに戻る"
    : "＋ 新規ジャンル"}
</button>

{showGenreAdd && (
  <div>
    <label htmlFor="bulk-new-genre">
     ジャンル名
    </label>

    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <input
        id="bulk-new-genre"
        type="text"
        value={newGenre}
        onChange={(e) => setNewGenre(e.target.value)}
        placeholder="ジャンル名"
        style={{
          flex: 1,
          minWidth: 0,
        }}
      />

      <button
        type="button"
        className="btn primary primary-when-enabled"
disabled={
  !hasLoaded ||
  isFetching ||
  isSaving ||
  isCheckingSafety ||
  !newGenre.trim()
}
        onClick={() => {
          const name = newGenre.trim();

setItems((prev) =>
  prev.map((item) =>
    item.saveStatus === "saved"
      ? item
      : { ...item, genre: name }
  )
);
        }}
        style={{
          flexShrink: 0,
          whiteSpace: "nowrap",
        }}
      >
        全件に適用
      </button>
    </div>

    <div className="small">
      {newGenre.trim()
        ? `ジャンル「${newGenre.trim()}」を新規作成して登録`
        : "ジャンル名を入力してください"}
    </div>
  </div>
)}
          {items.map((item) => (
            <div
              key={item.number}
              style={{
                border: "1px solid #ccc",
                borderRadius: 10,
                padding: 12,
                marginBottom: 12,
              }}
            >
              <strong>No.{item.number}</strong>

              <p
                style={{
                  overflowWrap: "anywhere",
                  marginBottom: 8,
                }}
              >
                {item.value}
              </p>

  {item.valid ? (
  <div>
    <p>
      取得状態：
      {item.status === "pending" && "取得待ち"}
      {item.status === "loading" && "取得中"}
      {item.status === "ready" && "取得完了"}
      {item.status === "metadata_error" &&
        "ページ情報取得失敗（手動編集可能）"}
      {item.status === "unsafe" && "危険URL（登録不可）"}
      {item.status === "safety_error" &&
        "安全性確認失敗（登録保留）"}
      {item.status === "retry" && "再試行待ち"}
    </p>

{item.notice && (
  <p
    role={
      item.status === "unsafe" ||
      item.status === "safety_error"
        ? "alert"
        : "status"
    }
    style={{
      color:
        item.status === "unsafe" ||
        item.status === "safety_error"
          ? "crimson"
          : item.status === "retry"
            ? "#b45309"
            : "inherit",
    }}
  >
    {item.status === "metadata_error" ? (
      <>
        ページ情報を自動取得できませんでした。
        {" "}
        {item.notice}
        <br />
        {item.notice.includes("404")
          ? "URLのリンク先を確認してください。タイトルを手入力して登録することもできます。"
          : "タイトルを手入力して登録できます。"}
      </>
    ) : (
      item.notice
    )}
  </p>
)}
    <p>
      登録前の安全性確認：
      {item.status === "unsafe" ||
      item.safetyStatus === "unsafe"
        ? "危険なURL（登録不可）"
        : item.safetyStatus === "safe"
        ? "安全性確認済み"
        : item.safetyStatus === "error"
        ? "確認失敗（再試行が必要）"
        : "未確認"}
    </p>

<p>
  登録状態：
  {item.saveStatus === "unsaved" && "未登録"}
  {item.saveStatus === "saving" && "登録中..."}
  {item.saveStatus === "saved" && "登録済み"}
  {item.saveStatus === "failed" &&
    "登録失敗（再試行可能）"}
</p>

{(item.status === "ready" ||
  item.status === "metadata_error") && (
  <div>
    <label>
      サムネイルURL（手動編集可能）
      <input
  type="url"
  value={item.thumbnailUrl}
  disabled={
    isSaving ||
    isCheckingSafety ||
    item.saveStatus === "saved" ||
    videoProcessingNumber !== null ||
    bulkTrimTarget !== null ||
    Boolean(item.video)
  }
  onChange={(e) => {
          const nextUrl = e.target.value;

          setItems((prev) =>
            prev.map((current) =>
              current.number === item.number
                ? { ...current, thumbnailUrl: nextUrl }
                : current
            )
          );
        }}
        placeholder="https://example.com/image.jpg"
      />
    </label>
  </div>
)}

{(item.status === "ready" ||
  item.status === "metadata_error") && (
  <div>
    <label htmlFor={`bulk-title-${item.number}`}>
      タイトル
    </label>

    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <input
        id={`bulk-title-${item.number}`}
        type="text"
        value={item.title}
        disabled={
          isSaving ||
          isCheckingSafety ||
          item.saveStatus === "saved"
        }
        onChange={(e) => {
          const nextTitle = e.target.value;

          setItems((prev) =>
            prev.map((current) =>
              current.number === item.number
                ? { ...current, title: nextTitle }
                : current
            )
          );
        }}
        placeholder="タイトルを入力"
        style={{
          flex: 1,
          minWidth: 0,
        }}
      />

      <button
        type="button"
        className="btn"
        onClick={() => {
          setItems((prev) =>
            prev.map((current) =>
              current.number === item.number
                ? { ...current, title: "" }
                : current
            )
          );
        }}
        disabled={
          isSaving ||
          isCheckingSafety ||
          item.saveStatus === "saved" ||
          !item.title
        }
        aria-label={`No.${item.number}のタイトルをクリア`}
        title="タイトルをクリア"
        style={{
          flexShrink: 0,
          minWidth: 40,
        }}
      >
        ×
      </button>
    </div>
  </div>
)}

{(item.status === "ready" ||
  item.status === "metadata_error") && item.thumbnailUrl && (
      <div style={{ marginTop: 12 }}>
        <p>
          {item.video?.displayMode === "video"
            ? "動画プレビュー"
            : "選択中のサムネイル"}
        </p>
        <div
          style={{
            position: "relative",
            width: "100%",
            height: 180,
          }}
        >
          <VideoThumbnailFrame
            enabled={
              item.video?.displayMode === "video" &&
              videoProcessingNumber === null &&
              bulkTrimTarget === null &&
              !isSaving &&
              !isCheckingSafety
            }
            localFile={item.video?.file}
            imageFit={item.imageFit}
            frameStyle={{
              width: "100%",
              height: "100%",
            }}
          >
          <img
            src={item.thumbnailUrl}
            alt="選択中のサムネイル"
            style={{
              width: "100%",
              height: "100%",
              objectFit: item.imageFit,
              display: "block",
            }}
          />
          </VideoThumbnailFrame>

          <button
            type="button"
            aria-label={`No.${item.number}のサムネイルをダウンロード`}
            title="画像を保存"
onClick={async () => {
  if (downloadRunningNumbersRef.current.has(item.number)) {
    return;
  }

downloadRunningNumbersRef.current.add(item.number);

let finishDownload: () => void = () => {};

const pendingDownload = new Promise<void>((resolve) => {
  finishDownload = resolve;
});

pendingDownloadsRef.current.set(
  item.number,
  pendingDownload
);

showToast("loading", `No.${item.number}の画像を保存中…`);

  try {
const candidateNumber = item.video
    ? item.video.selectedIndex + 1
    : Math.max(
        1,
        item.candidates.findIndex(
          (candidate) =>
            candidate === item.thumbnailUrl
        ) + 1
      );

    let preDownload =
      preDownloadIdsRef.current.get(item.number);

if (!preDownload || preDownload.url !== item.value) {
  preDownload = {
    url: item.value,
    id: await reserveClientLinkId(),
    savedFiles: new Map(),
  };

      preDownloadIdsRef.current.set(
        item.number,
        preDownload
      );
    }

    const result = await downloadThumbnail(
      getDisplayImageUrl(item.thumbnailUrl),
      item.title || "thumbnail",
      preDownload.id,
      candidateNumber
    );

    if (!result.ok) {
      console.error("画像保存失敗:", result.error);
      showToast(
        "error",
        `No.${item.number}の画像を保存できませんでした`
      );
      return;
    }

const downloaded =
  preDownloadIdsRef.current.get(item.number);

if (
  result.saveMethod === "folder" &&
  downloaded?.url === item.value &&
  downloaded.id === preDownload.id
) {
  downloaded.savedFiles.set(
    item.thumbnailUrl,
    result.fileName
  );
}

    if (result.saveMethod === "folder") {
      showToast(
        "success",
        `No.${item.number}の画像を保存しました`
      );
    } else {
      showToast(
        "info",
        `No.${item.number}のダウンロードを開始しました`
      );
    }
  } catch (error) {
    console.error("画像保存中のエラー:", error);
    showToast(
      "error",
      `No.${item.number}の画像を保存できませんでした`
    );
  } finally {
  downloadRunningNumbersRef.current.delete(item.number);

  if (
    pendingDownloadsRef.current.get(item.number) ===
    pendingDownload
  ) {
    pendingDownloadsRef.current.delete(item.number);
  }

  finishDownload();
  }
}}
            style={{
              position: "absolute",
              right: 8,
              bottom: 8,
              width: 28,
              height: 28,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(0, 0, 0, 0.65)",
              color: "#fff",
              border: "none",
              borderRadius: 5,
              cursor: "pointer",
              padding: 0,
              zIndex: 1,
            }}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v12" />
              <path d="m7 10 5 5 5-5" />
              <path d="M5 17v4h14v-4" />
            </svg>
          </button>
        </div>
      </div>
)}

{(item.status === "ready" ||
  item.status === "metadata_error") && (
  <label>
    ジャンル
    <select
  value={item.genre}
  disabled={isSaving || isCheckingSafety || item.saveStatus === "saved"}
  onChange={(e) => {
        const nextGenre = e.target.value;

        setItems((prev) =>
          prev.map((current) =>
            current.number === item.number
              ? { ...current, genre: nextGenre }
              : current
          )
        );
      }}
    >
<option value="New">New</option>

{genres
  .filter((g) => g !== "New")
  .map((g) => (
    <option key={g} value={g}>
      {g}
    </option>
  ))}

{item.genre !== "New" &&
  !genres.includes(item.genre) && (
    <option value={item.genre}>
      {item.genre}（新規）
    </option>
  )}
</select>
  </label>
)}

{(item.status === "ready" ||
  item.status === "metadata_error") && (
  <div
    style={{
      display: "grid",
      gap: 12,
      marginTop: 16,
      marginBottom: 16,
    }}
  >
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <input
        type="checkbox"
        checked={item.showInAll}
        disabled={
          isSaving ||
          isCheckingSafety ||
          item.saveStatus === "saved"
        }
        onChange={(e) => {
          const checked = e.target.checked;

          setItems((prev) =>
            prev.map((current) =>
              current.number === item.number
                ? { ...current, showInAll: checked }
                : current
            )
          );
        }}
      />
      ALLに表示する
    </label>

    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <input
        type="checkbox"
        checked={item.showInGenre}
        disabled={
          isSaving ||
          isCheckingSafety ||
          item.saveStatus === "saved"
        }
        onChange={(e) => {
          const checked = e.target.checked;

          setItems((prev) =>
            prev.map((current) =>
              current.number === item.number
                ? { ...current, showInGenre: checked }
                : current
            )
          );
        }}
      />
      ジャンルタブに表示する
    </label>
  </div>
)}

{(item.status === "ready" ||
  item.status === "metadata_error") && (
  <label>
    サムネイルの大きさ
    <select
      value={item.imageFit}
      disabled={
        isSaving ||
        isCheckingSafety ||
        item.saveStatus === "saved"
      }
      onChange={(e) => {
        const nextFit = e.target.value as
          | "cover"
          | "contain";

        setItems((prev) =>
          prev.map((current) =>
            current.number === item.number
              ? { ...current, imageFit: nextFit }
              : current
          )
        );
      }}
    >
      <option value="contain">全体を表示</option>
      <option value="cover">中心を優先</option>
    </select>
  </label>
)}

{(item.status === "ready" ||
  item.status === "metadata_error") && (
  <div
    style={{
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
      marginTop: 16,
    }}
  >
    <label
      className="btn"
      style={{
        padding: "10px 12px",
        fontSize: 14,
        whiteSpace: "nowrap",
      }}
    >
      端末から画像を選択
      <input
        type="file"
        accept="image/*"
        disabled={
          isSaving ||
          isCheckingSafety ||
          item.saveStatus === "saved" ||
          videoProcessingNumber !== null ||
          bulkTrimTarget !== null ||
          Boolean(item.video)
        }
        onChange={(e) => {
          const file = e.target.files?.[0];
          void handleThumbnailFile(item.number, file);
          e.target.value = "";
        }}
        style={{ display: "none" }}
      />
    </label>

    <label
      className="btn"
      style={{
        padding: "10px 12px",
        fontSize: 14,
        whiteSpace: "nowrap",
      }}
    >
      端末から動画を選択
      <input
        type="file"
        accept="video/mp4,.mp4"
        disabled={
          isFetching ||
          isSaving ||
          isCheckingSafety ||
          videoProcessingNumber !== null ||
          bulkTrimTarget !== null ||
          item.saveStatus === "saved" ||
          !item.valid ||
          item.safetyStatus === "unsafe"
        }
        onChange={(e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];

          if (file) {
            void prepareBulkVideo(item, file)
              .finally(() => {
                if (input.files?.[0] === file) {
                  input.value = "";
                }
              });
          }
        }}
        style={{ display: "none" }}
      />
    </label>

    {item.valid &&
      item.safetyStatus !== "unsafe" && (
        <a
          className="btn"
          href={item.value}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            padding: "10px 12px",
            fontSize: 14,
            whiteSpace: "nowrap",
          }}
        >
          元URLを開く
        </a>
      )}
  </div>
)}
{videoProcessingNumber === item.number && (
  <div style={{ marginTop: 12 }}>
    <p className="small" role="status">
      動画情報・サムネイルを取得中...
    </p>
    <button
      type="button"
      className="btn"
      onClick={() =>
        videoTaskRef.current?.controller.abort()
      }
    >
      処理を中止
    </button>
  </div>
)}

{item.videoError && (
  <p className="error" role="alert">
    {item.videoError}
  </p>
)}

{item.video && (
  <div style={{ marginTop: 12 }}>
    <p className="small">
      {item.video.file.name}
      <br />
      {item.video.duration.toFixed(1)}秒
      ／
      {(item.video.file.size / 1024 / 1024).toFixed(2)}MB
      ／
      {item.video.width}×{item.video.height}
    </p>

    <div style={{ display: "grid", gap: 8 }}>
      <label style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}>
        <input
          type="radio"
          name={"bulk-video-display-" + item.number}
          checked={item.video.displayMode === "video"}
          disabled={
            isSaving ||
            isCheckingSafety ||
            videoProcessingNumber !== null ||
            bulkTrimTarget !== null ||
            item.saveStatus === "saved"
          }
          onChange={() =>
            changeBulkVideoMode(item.number, "video")
          }
          style={{
            width: "auto",
            flexShrink: 0,
            margin: 0,
          }}
        />
        動画表示
      </label>

      <label style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}>
        <input
          type="radio"
          name={"bulk-video-display-" + item.number}
          checked={item.video.displayMode === "image"}
          disabled={
            isSaving ||
            isCheckingSafety ||
            videoProcessingNumber !== null ||
            bulkTrimTarget !== null ||
            item.saveStatus === "saved"
          }
          onChange={() =>
            changeBulkVideoMode(item.number, "image")
          }
          style={{
            width: "auto",
            flexShrink: 0,
            margin: 0,
          }}
        />
        静止画サムネイル表示
      </label>
    </div>

    <button
      type="button"
      className="btn"
      style={{ marginTop: 12, marginRight: 8 }}
      disabled={
        isFetching ||
        isSaving ||
        isCheckingSafety ||
        videoProcessingNumber !== null ||
        bulkTrimTarget !== null ||
        item.saveStatus === "saved" ||
        !item.valid ||
        item.safetyStatus === "unsafe"
      }
      onClick={() => openBulkVideoTrim(item)}
    >
      動画をトリミング
    </button>

    <button
      type="button"
      className="btn danger"
      style={{ marginTop: 12 }}
      disabled={
        isSaving ||
        isCheckingSafety ||
        videoProcessingNumber !== null ||
        bulkTrimTarget !== null ||
        item.saveStatus === "saved"
      }
      onClick={() => removeBulkVideo(item.number)}
    >
      動画選択を解除
    </button>
  </div>
)}

{(item.status === "ready" ||
  item.status === "metadata_error") &&
  item.candidates.length > 0 && (
    <div>
      <p>サムネイル候補（タップして選択）</p>

      {item.video && (
        <p className="small">
          取得位置：
          {item.video.positions
            .map((position) => position.toFixed(1) + "秒")
            .join(" ／ ")}
        </p>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 8,
        }}
      >
{item.candidates
  .slice(0, item.showAllCandidates ? undefined : 4)
  .map((candidate, index) => (
          <button
  key={`${candidate}-${index}`}
  type="button"
  disabled={isSaving || isCheckingSafety || item.saveStatus === "saved"}
  onClick={() =>
              setItems((prev) =>
                prev.map((current) =>
                  current.number === item.number
                    ? {
                        ...current,
                        thumbnailUrl: candidate,
                        ...(current.video
                          ? {
                              video: {
                                ...current.video,
                                selectedIndex: index,
                              },
                            }
                          : {}),
                      }
                    : current
                )
              )
            }
            style={{
              padding: 6,
              border:
                (item.video
                  ? item.video.selectedIndex === index
                  : item.thumbnailUrl === candidate)
                  ? "3px solid #2563eb"
                  : "1px solid #ccc",
              borderRadius: 8,
              background: "transparent",
              cursor: "pointer",
            }}
          >
            <img
              src={candidate}
              alt={`候補画像${index + 1}`}
              style={{
                width: "100%",
                height: 110,
                objectFit: "contain",
              }}
            />
          </button>
        ))}
      </div>

      {item.video && (
        <button
          type="button"
          className="btn"
          style={{ marginTop: 12 }}
          disabled={
            isFetching ||
            isSaving ||
            isCheckingSafety ||
            videoProcessingNumber !== null ||
            bulkTrimTarget !== null ||
            item.saveStatus === "saved"
          }
          onClick={() => {
            if (item.video) {
              void prepareBulkVideo(
                item,
                item.video.file
              );
            }
          }}
        >
          {videoProcessingNumber === item.number
            ? "サムネイル候補を再生成中..."
            : "サムネイル候補を再生成"}
        </button>
      )}

      {item.candidates.length > 4 && (
  <button
    type="button"
    className="btn"
    onClick={() =>
      setItems((prev) =>
        prev.map((current) =>
          current.number === item.number
            ? {
                ...current,
                showAllCandidates:
                  !current.showAllCandidates,
              }
            : current
        )
      )
    }
  >
    {item.showAllCandidates
      ? "候補を閉じる"
      : `候補をもっと見る（残り${item.candidates.length - 4}件）`}
  </button>
)}

    </div>
  )}

  </div>
) : (
                <p
                  role="alert"
                  style={{ color: "crimson" }}
                >
                  No.{item.number}：URL形式エラー
                  <br />
                  HTTP・HTTPSの完全なURLを
                  入力してください。
                </p>
              )}
            </div>
          ))}
        </div>
      )}

{showExcludeConfirm && (
  <div
    role="alert"
    style={{
      border: "1px solid #ccc",
      borderRadius: 10,
      padding: 12,
      marginBottom: 16,
    }}
  >
    <p>登録できないURLがあります。</p>

    <ul>
      {items
        .filter(
          (item) =>
            item.saveStatus !== "saved" &&
            !isSaveCandidate(item)
        )
        .map((item) => (
          <li key={item.number}>
            No.{item.number}：{getExcludeReason(item)}
          </li>
        ))}
    </ul>

    <p>
      内容を修正するか、これらを除外して登録しますか？
    </p>

    <button
      type="button"
      className="btn"
      onClick={() => setShowExcludeConfirm(false)}
    >
      戻る
    </button>
<button
  type="button"
  className="btn primary"
  disabled={
    isFetching ||
    isSaving ||
    isCheckingSafety ||
    videoProcessingNumber !== null ||
    bulkTrimTarget !== null
  }
  onClick={() => void handleConfirmExclude()}
>
  {isCheckingSafety
    ? "安全性を再確認中..."
    : "除外して登録"}
</button>

  </div>
)}

{hasLoaded && (
  <button
    type="button"
    className="btn primary"
    disabled={
      isFetching ||
      isSaving ||
      isCheckingSafety ||
      videoProcessingNumber !== null ||
      bulkTrimTarget !== null
    }
    onClick={handleRequestSave}
  >
    URLを登録
  </button>
)}

{hasLoaded && selectedVideoBytes > 0 && (
  <p className="small">
    選択中の未登録動画：
    {(selectedVideoBytes / 1024 / 1024).toFixed(2)}
    MB ／ 100MB
  </p>
)}

{saveNotice && hasLoaded && (
  <p role="status">
    {saveNotice}
  </p>
)}

{error && hasLoaded && (
  <p role="alert" style={{ color: "crimson" }}>
    {error}
  </p>
)}

{saveTotal > 0 && (
  <p role="status">
    {isSaving ? "登録処理中" : "登録処理終了"}：
    {saveProgress} / {saveTotal}件
  </p>
)}

{bulkTrimTarget && (
  <VideoTrimDialog
    source={bulkTrimTarget.source}
    onCancel={() => {
      if (
        bulkTrimTargetRef.current === bulkTrimTarget
      ) {
        setBulkTrimSelection(null);
      }
    }}
    onApply={(result) => {
      const target = bulkTrimTarget;

      if (bulkTrimTargetRef.current !== target) {
        return;
      }

      const item = items.find(
        (current) =>
          current.number === target.number &&
          current.value === target.value &&
          current.saveStatus !== "saved"
      );

      setBulkTrimSelection(null);

      if (item) {
        void prepareBulkVideo(
          item,
          result.file,
          target.source
        );
      }
    }}
  />
)}

    </div>
  );
}
