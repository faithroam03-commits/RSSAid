  "use client";

import {
  exportClientGenre,
  getClientGenreRecords,
  getClientLinks,
  importClientBackupStream,
  type BackupImportProgress,
  importClientSharedGenre,
  assertSharedGenreNoVideo,
  exportClientMediaBackup,
  type ClientBackupData,
  type ClientSharedGenreData,
} from "@/lib/client-db";

import { useEffect, useRef, useState } from "react";

import {
  readBackupStream,
  type BackupStreamSummary,
  type BackupStreamProgress,
} from "@/lib/backup-stream";

import { compareImages } from "@/lib/compare-images";
import { extractGifCheckFrames } from "@/lib/extract-gif-check-frames";

import {
  hashSharedImportFile,
  createSharedImportCheckpoint,
  loadSharedImportCheckpoint,
  saveSharedImportCheckpoint,
  clearSharedImportCheckpoint,
} from "@/lib/shared-import-checkpoint";

async function readCheckApiResponse(
  response: Response,
  checkName: string
) {
  const text = await response.text();

  let data;

  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `${checkName}でサーバーから不正な応答を受信しました。` +
      `（HTTP ${response.status}）`
    );
  }

  return data;
}

type NormalImportProgress =
  | BackupImportProgress
  | ({
      phase: "reading";
    } & BackupStreamProgress);

function formatBackupSize(bytes: number): string {
  if (bytes < 1000) {
    return bytes + " B";
  }

  if (bytes < 1000000) {
    return (bytes / 1000).toFixed(2) + " KB";
  }

  return (bytes / 1000000).toFixed(2) + " MB";
}

function getImportProgressPercent(
  progress: NormalImportProgress
): number | undefined {
  if (progress.phase === "cleanup") {
    return undefined;
  }

  if (progress.phase === "committing") {
    return progress.totalRecords > 0
      ? Math.min(
          100,
          Math.floor(
            progress.processedRecords /
            progress.totalRecords * 100
          )
        )
      : 100;
  }

  return progress.totalBytes > 0
    ? Math.min(
        100,
        Math.floor(
          progress.bytesRead /
          progress.totalBytes * 100
        )
      )
    : 0;
}

function normalImportErrorMessage(
  error: unknown,
  fallback: string
) {
  if (error instanceof Error) {
    if (error.name === "QuotaExceededError") {
      return (
        "ブラウザの保存容量が不足しています。" +
        "十分な空き容量を確保してから再実行してください。"
      );
    }

    // ファイルに含まれる巨大な文字列や
    // 内部エラーの詳細をそのまま表示しない。
    if (
      error.message.length <= 200 &&
      /[\u3040-\u30ff\u3400-\u9fff]/.test(error.message)
    ) {
      return error.message;
    }
  }

  return fallback;
}

export default function BackupPage() {

  const exportBackupRunningRef = useRef(false);

  const [exportProgress, setExportProgress] =
    useState<{
      kind: "backup" | "shared";
      message: string;
    } | null>(null);

  const [exportNotice, setExportNotice] =
    useState<{
      kind: "backup" | "shared";
      message: string;
    } | null>(null);

  const [backupTab, setBackupTab] =
  useState<"import" | "export">("import");

  const [showSharedImportWarning, setShowSharedImportWarning] =
  useState(false);
  
const [importData, setImportData] = useState<{
  file: File;
  summary: BackupStreamSummary;
} | null>(null);

const normalImportControllerRef =
  useRef<AbortController | null>(null);

const normalImportInputRef =
  useRef<HTMLInputElement>(null);

const [readingImport, setReadingImport] =
  useState(false);

const [importProgress, setImportProgress] =
  useState<NormalImportProgress | null>(null);

const [importCancelRequested, setImportCancelRequested] =
  useState(false);

const [importNotice, setImportNotice] =
  useState("");
const [importError, setImportError] = useState("");

const [importResult, setImportResult] = useState("");
const [importing, setImporting] = useState(false);

const normalImportBusy =
  readingImport || importing;
const [shareGenre, setShareGenre] = useState("");
const [shareGenres, setShareGenres] = useState<string[]>([]);

const [sharedImportData, setSharedImportData] =
  useState<ClientSharedGenreData | null>(null);

const [sharedImportGenreName, setSharedImportGenreName] =
  useState("");

const [sharedImportError, setSharedImportError] =
  useState("");

  const [sharedImportResult, setSharedImportResult] = useState("");
const [sharedImporting, setSharedImporting] = useState(false);
const [sharedImportProgress, setSharedImportProgress] =
  useState("");

type SharedContentCheckResult = {
  id: number;
  r18: boolean;
  violent: boolean;
  bug: boolean;
  unverifiable: boolean;
};

type SharedThumbnailCheckResult = {
  id: number;
  status:
    | "matched"
    | "not_found"
    | "unverifiable"
    | "embedded";
  candidates?: string[];
};

type PendingSharedImport = {
  targetGenre: string;
  safeUrls: string[];
  blockedCount: number;
  contentResults: SharedContentCheckResult[];
  thumbnailResults: SharedThumbnailCheckResult[];
  r18Count: number;
  violenceCount: number;
  bugCount: number;
  thumbnailNotFoundCount: number;
  thumbnailUnverifiableCount: number;
  contentUnverifiableCount: number;
};

const [pendingSharedImport, setPendingSharedImport] =
  useState<PendingSharedImport | null>(null);

  
useEffect(() => {
  return () => {
    normalImportControllerRef.current?.abort();
  };
}, []);

useEffect(() => {
  async function loadShareGenres() {
    const records = await getClientGenreRecords();

    const names = records
      .sort(
        (a, b) =>
          a.sort_order - b.sort_order ||
          a.id - b.id
      )
      .map((item) => item.name);

    setShareGenres(names);

    if (names.length > 0) {
      setShareGenre(names[0]);
    }
  }

  loadShareGenres();
}, []);


function cancelNormalImport() {
  const controller = normalImportControllerRef.current;

  if (!controller || controller.signal.aborted) {
    return;
  }

  setImportCancelRequested(true);
  controller.abort();
}

async function runImport() {
  if (
    !importData ||
    normalImportControllerRef.current ||
    sharedImporting
  ) {
    return;
  }

  if (exportBackupRunningRef.current) {
    setImportError(
      "バックアップの書き出しが完了してから実行してください。"
    );
    return;
  }

  const { file, summary } = importData;

  const mediaCount =
    summary.version === 1
      ? 0
      : summary.mediaCount;

  const ok = window.confirm(
    "リンク " + summary.linkCount + "件、" +
    "ジャンル " + summary.genreCount + "件、" +
    "端末メディア（画像・動画） " + mediaCount + "件を" +
    "追加インポートします。\n\n" +
    "既存データは削除されません。\n\n" +
    "【注意】通常バックアップではURLや画像・動画の" +
    "安全性検査は行いません。\n" +
    "ご自身が作成したバックアップファイルであることを" +
    "確認してから取り込んでください。" +
    (summary.textCardSettings
      ? "\n\n全体のテキストカード表示設定は、" +
        "バックアップの設定に更新されます。"
      : "") +
    "\n\n処理中は画面を閉じないでください。"
  );

  if (!ok) {
    return;
  }

  const controller = new AbortController();

  normalImportControllerRef.current = controller;

  setImporting(true);
  setImportCancelRequested(false);
  setImportResult("");
  setImportError("");
  setImportNotice("");

  setImportProgress({
    phase: "staging",
    bytesRead: 0,
    totalBytes: file.size,
    linkCount: 0,
    genreCount: 0,
    mediaCount: 0,
  });

  try {
    const result = await importClientBackupStream(
      file,
      summary,
      {
        signal: controller.signal,
        onProgress: setImportProgress,
      }
    );

    // 正式登録済みのファイルを解除し、
    // 誤ってもう一度登録しないようにする。
    setImportData(null);

    if (normalImportInputRef.current) {
      normalImportInputRef.current.value = "";
    }

    // カードの登録完了後に、表示設定だけを復元する。
    try {
const settings = result.textCardSettings;

if (
  settings &&
  typeof settings === "object" &&
  !Array.isArray(settings)
) {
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

  if (
    settings.backgroundColor &&
    backgrounds.includes(settings.backgroundColor)
  ) {
    localStorage.setItem(
      "randomLinkTextBackgroundColor",
      settings.backgroundColor
    );
  }

  if (
    settings.color &&
    colors.includes(settings.color)
  ) {
    localStorage.setItem(
      "randomLinkTextColor",
      settings.color
    );
  }

  if (
    settings.fontFamily === "sans-serif" ||
    settings.fontFamily === "serif" ||
    settings.fontFamily === "monospace"
  ) {
    localStorage.setItem(
      "randomLinkTextFont",
      settings.fontFamily
    );
  }

  if (
    settings.textAlign === "center" ||
    settings.textAlign === "left"
  ) {
    localStorage.setItem(
      "randomLinkTextAlign",
      settings.textAlign
    );
  }
}

    } catch (error) {
      console.warn("表示設定の復元に失敗しました。");

      setImportNotice(
        "カードの登録は完了しましたが、" +
        "全体のテキストカード表示設定を復元できませんでした。"
      );
    }

    setImportResult(
      "インポート完了：リンク " +
        result.addedLinks + "件、" +
      "ジャンル " + result.addedGenres + "件、" +
      "端末メディア " + result.addedMedia + "件を追加しました。" +
      "トップページやジャンル管理で内容を確認してください。"
    );
  } catch (error) {
    if (controller.signal.aborted) {
      setImportNotice(
        "インポートを中止しました。" +
        "カードの追加登録は確定されていません。"
      );
    } else {
      const fallback =
        "インポートに失敗しました。";

      const message = normalImportErrorMessage(
        error,
        fallback
      );

      if (message === fallback) {
        console.error(
          "バックアップのインポートに失敗しました。",
          error instanceof Error
            ? error.name
            : "UnknownError"
        );
      } else {
        console.warn(
          "バックアップの取り込みを中止しました。",
          message
        );
      }

      setImportError(message);
    }
  } finally {
    normalImportControllerRef.current = null;
    setImporting(false);
    setImportProgress(null);
    setImportCancelRequested(false);
  }
}

  function waitForExportPaint(delay = 40) {
    return new Promise<void>((resolve) => {
      window.setTimeout(resolve, delay);
    });
  }

  async function exportSharedGenre() {
  if (
    !shareGenre ||
    exportBackupRunningRef.current ||
    normalImportControllerRef.current ||
    sharedImporting
  ) {
    return;
  }

  exportBackupRunningRef.current = true;

  setExportNotice(null);

  setExportProgress({
    kind: "shared",
    message: "共有ジャンルのデータを取得中...",
  });

  try {
    await waitForExportPaint();
    const {
      omittedVideoCount,
      ...data
    } = await exportClientGenre(shareGenre);

    if (
      omittedVideoCount > 0 ||
      data.links.length >= 50
    ) {
      const messages = [
        "共有ジャンル「" + shareGenre + "」には" +
        data.links.length + "件のカードがあります。",
      ];

      if (omittedVideoCount > 0) {
        messages.push(
          "動画が登録されているカード：" +
          omittedVideoCount + "件\n" +
          "MP4本体は共有対象外です。\n" +
          "動画表示カードは画像表示で書き出します。\n" +
          "共有元のカードと動画は変更されません。"
        );
      }

      if (data.links.length >= 50) {
        messages.push(
          "JSONファイルの作成や保存に時間がかかる場合があります。\n" +
          "処理中は画面を閉じないでください。"
        );
      }

      if (
        !window.confirm(
          messages.join("\n\n") +
          "\n\n書き出しを続けますか？"
        )
      ) {
        return;
      }
    }

  setExportProgress({
    kind: "shared",
    message: "共有用JSONを作成中...",
  });

  await waitForExportPaint();

  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], {
    type: "application/json",
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  const safeGenreName = shareGenre
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim();

  const date = new Date()
    .toISOString()
    .slice(0, 10);

  a.href = url;
  a.download = `random-link-genre-${safeGenreName}-${date}.json`;
  a.click();

  URL.revokeObjectURL(url);

  setExportNotice({
    kind: "shared",
    message:
      "ダウンロードを要求しました。" +
      "ブラウザの通知をご確認ください。",
  });

  } catch (error) {
    window.alert(
      error instanceof Error
        ? error.message
        : "共有ジャンルの書き出しに失敗しました。"
    );
  } finally {
    exportBackupRunningRef.current = false;
    setExportProgress(null);
  }
  }
  
  async function exportBackup() {
    if (
      exportBackupRunningRef.current ||
      normalImportControllerRef.current ||
      sharedImporting
    ) {
      return;
    }

    exportBackupRunningRef.current = true;

    setExportNotice(null);

    setExportProgress({
      kind: "backup",
      message: "バックアップデータを取得中...",
    });

    try {
      await waitForExportPaint();

      const links = await getClientLinks();
      const genres = await getClientGenreRecords();

      setExportProgress({
        kind: "backup",
        message: "端末メディアを処理中...",
      });

      const mediaParts: BlobPart[] = [];
      const mediaIds = new Set<number>();
      const videoMediaIds = new Set<number>();

      let mediaCount = 0;
      let lastMediaReport = Date.now();

      for await (
        const record of exportClientMediaBackup()
      ) {
        const isVideo =
          record.mime_type === "video/mp4";

        if (
          isVideo !==
          record.data.startsWith(
            "data:video/mp4;base64,"
          )
        ) {
          throw new Error(
            "動画データの形式が一致しません。"
          );
        }

        mediaIds.add(record.id);

        if (isVideo) {
          videoMediaIds.add(record.id);
        }

        if (mediaCount > 0) {
          mediaParts.push(",");
        }

        // メディアを1件ずつJSONの断片に変換する。
        mediaParts.push(
          new Blob([JSON.stringify(record)])
        );

        mediaCount++;

        if (Date.now() - lastMediaReport >= 150) {
          lastMediaReport = Date.now();

          setExportProgress({
            kind: "backup",
            message:
              "端末メディアを処理中... " +
              mediaCount + "件完了",
          });
        }
      }

      for (const link of links) {
        if (
          link.media_id != null &&
          !mediaIds.has(link.media_id)
        ) {
          throw new Error(
            "カード「" + link.title +
            "」のメディアが見つかりません。"
          );
        }

        if (
          link.display_mode === "video" &&
          (
            link.media_id == null ||
            !videoMediaIds.has(link.media_id)
          )
        ) {
          throw new Error(
            "カード「" + link.title +
            "」の動画が見つかりません。"
          );
        }
      }

      const savedFont = localStorage.getItem(
        "randomLinkTextFont"
      );

      const backup: Omit<
        ClientBackupData,
        "links" | "genres" | "media"
      > = {
        version: videoMediaIds.size > 0 ? 3 : 2,
        exportedAt: new Date().toISOString(),

        textCardSettings: {
          backgroundColor:
            localStorage.getItem(
              "randomLinkTextBackgroundColor"
            ) ?? "#eeeeee",

          color:
            localStorage.getItem(
              "randomLinkTextColor"
            ) ?? "#888888",

          fontFamily:
            savedFont === "serif" ||
            savedFont === "monospace"
              ? savedFont
              : "sans-serif",

          textAlign:
            localStorage.getItem(
              "randomLinkTextAlign"
            ) === "left"
              ? "left"
              : "center",
        },
      };

      // 巨大なJSON文字列を一度に生成しない。
      setExportProgress({
        kind: "backup",
        message:
          "カードを書き出し中... 0 / " +
          links.length + "件",
      });

      await waitForExportPaint();

      let lastCardReport = Date.now();

      const parts: BlobPart[] = [
        JSON.stringify(backup).slice(0, -1),
        ',"links":[',
      ];

      for (const [index, link] of links.entries()) {
        parts.push(
          new Blob([
            index > 0 ? "," : "",
            JSON.stringify(link),
          ])
        );

        if (Date.now() - lastCardReport >= 150) {
          setExportProgress({
            kind: "backup",
            message:
              "カードを書き出し中... " +
              (index + 1) + " / " +
              links.length + "件",
          });

          // 画面の進捗表示を更新できるようにする。
          await waitForExportPaint(0);

          lastCardReport = Date.now();
        }
      }

      parts.push(
        '],"genres":',
        JSON.stringify(genres),
        ',"media":['
      );

      for (const part of mediaParts) {
        parts.push(part);
      }

      parts.push("]}");

      setExportProgress({
        kind: "backup",
        message:
          "ダウンロード用ファイルを準備中...",
      });

      await waitForExportPaint();

      const blob = new Blob(parts, {
        type: "application/json",
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");

      const date = new Date()
        .toISOString()
        .slice(0, 10);

      a.href = url;
      a.download =
        "random-link-backup-" + date + ".json";

      try {
        a.click();

        setExportNotice({
          kind: "backup",
          message:
            "ダウンロードを要求しました。" +
            "ブラウザの通知をご確認ください。",
        });
      } finally {
        window.setTimeout(() => {
          URL.revokeObjectURL(url);
        }, 1000);
      }

    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : "バックアップの書き出しに失敗しました。"
      );
    } finally {
      exportBackupRunningRef.current = false;
      setExportProgress(null);
    }
  }

  async function selectSharedImportFile(
  event: React.ChangeEvent<HTMLInputElement>
) {
  setSharedImportError("");
  setSharedImportResult("");
  setSharedImportProgress("");
  setSharedImportData(null);
  setSharedImportGenreName("");

  const file = event.target.files?.[0];

  if (!file) {
    return;
  }

  try {
    const text = await file.text();
    const data = JSON.parse(text) as ClientSharedGenreData;

if (
  !data ||
  (data.version !== 1 && data.version !== 2) ||
  typeof data.genreName !== "string" ||
  !data.genreName.trim() ||
  !Array.isArray(data.links) ||
  (data.version === 2 && !Array.isArray(data.media))
) {
  throw new Error();
}

    try {
      assertSharedGenreNoVideo(data);
    } catch (error) {
      setSharedImportError(
        error instanceof Error
          ? error.message
          : "共有ジャンルには動画を含められません。"
      );
      return;
    }

    setSharedImportData(data);
    setSharedImportGenreName(data.genreName.trim());

    // 選択ファイルに対応する検査履歴を読み取り専用で確認
    try {
      const fileHash = await hashSharedImportFile(
        JSON.stringify(data)
      );

      const checkpoint =
        await loadSharedImportCheckpoint(fileHash);

      if (checkpoint) {
        setSharedImportResult(
          "保存済み検査履歴：" +
          `URL ${checkpoint.urlResults.length}件 / ` +
          `画像 ${checkpoint.contentResults.length}件 / ` +
          `サムネイル ${checkpoint.thumbnailResults.length}件`
        );
      } else {
        setSharedImportResult(
          "保存済み検査履歴はありません。" +
          "（未保存または有効期限切れ）"
        );
      }
    } catch (error) {
      console.error(
        "共有ジャンル検査履歴の読み込み失敗:",
        error
      );

      setSharedImportResult(
        "保存済み検査履歴を確認できませんでした。"
      );
    }
  } catch {
    setSharedImportError(
      "共有ジャンルファイルを読み込めませんでした。"
    );
  }
  }

  async function resolveEmbeddedThumbnail(
  thumbnailUrl: string,
  candidates: string[],
): Promise<"matched" | "not_found" | "unverifiable"> {
  if (candidates.length === 0) {
    return "unverifiable";
  }

  let compared = false;

  for (const candidate of candidates) {
    try {
      const proxiedCandidate =
        "/api/image-proxy?url=" +
        encodeURIComponent(candidate);

      const difference = await compareImages(
        thumbnailUrl,
        proxiedCandidate,
      );

      compared = true;

      // 同一画像のリサイズ・JPEG再圧縮などを許容する。
      if (difference <= 0.15) {
        return "matched";
      }
    } catch {
      // 1候補の取得失敗では中断せず、次の候補を試す。
    }
  }

  return compared ? "not_found" : "unverifiable";
  }

  function acceptSharedImportWarning() {
  localStorage.setItem(
    "random-link-shared-import-warning-accepted",
    "true"
  );

  setShowSharedImportWarning(false);
  void runSharedImport(true);
}

function cancelSharedImportWarning() {
  setShowSharedImportWarning(false);
}

async function runSharedImport(skipFirstWarning = false) {
  if (!sharedImportData) {
    return;
  }

  const targetGenre = sharedImportGenreName.trim();

  if (!targetGenre) {
    setSharedImportError(
      "取り込み先ジャンル名を入力してください。"
    );
    return;
  }

  if (!skipFirstWarning) {
    const accepted =
      localStorage.getItem(
        "random-link-shared-import-warning-accepted"
      ) === "true";

    if (!accepted) {
      setShowSharedImportWarning(true);
      return;
    }
  }

  if (sharedImportData.links.length >= 50) {
    const confirmed = window.confirm(
      `${sharedImportData.links.length}件のカードを取り込みます。\n\n` +
        "URLや画像の安全性確認に時間がかかる場合があります。\n" +
        "処理中は画面を閉じないでください。\n\n" +
        "取り込みを開始しますか？"
    );

    if (!confirmed) {
      return;
    }
  }

  setSharedImporting(true);
  setSharedImportError("");
  setSharedImportResult("");
  setSharedImportProgress("URL安全性確認を開始しています…");

  let sharedImportStage = "URL安全性確認";

  try {
    // JSONの内容から識別情報を作成する。
    const fileHash = await hashSharedImportFile(
      JSON.stringify(sharedImportData)
    );

    // 24時間以内の検査結果があれば復元する。
    const checkpoint =
      (await loadSharedImportCheckpoint(fileHash)) ??
      createSharedImportCheckpoint(fileHash);

const urls = sharedImportData.links
  .map((link) => link.url)
  .filter(
    (url): url is string =>
      typeof url === "string" &&
      url.trim() !== "" &&
      url.trim() !== "/help"
  );

      const urlCheckResults: {
        url: string;
        safe: boolean;
        threatTypes: string[];
      }[] = [];

      const URL_BATCH_SIZE = 10;

      // 保存済み結果は、先頭から連続しており、
      // URLと判定内容が正しい場合のみ再利用する。
      const cachedUrls = checkpoint.urlResults;

      const cacheIsValid =
        cachedUrls.length <= urls.length &&
        (
          cachedUrls.length % URL_BATCH_SIZE === 0 ||
          cachedUrls.length === urls.length
        );

      const cacheMatches =
        cacheIsValid &&
        cachedUrls.every(
          (result, index) =>
            result.url === urls[index] &&
            typeof result.safe === "boolean" &&
            Array.isArray(result.threatTypes) &&
            result.threatTypes.every(
              (threat) => typeof threat === "string"
            )
        );

      if (cacheMatches) {
        urlCheckResults.push(...cachedUrls);
      } else {
        // 不整合がある場合は検査結果を破棄する。
        checkpoint.urlResults = [];
        checkpoint.contentResults = [];
        checkpoint.thumbnailResults = [];

        await saveSharedImportCheckpoint(checkpoint);
      }

      const startUrlIndex = urlCheckResults.length;

      if (startUrlIndex > 0) {
        setSharedImportProgress(
          `前回のURL検査結果${startUrlIndex}件を復元しました。`
        );
      }

for (
  let i = startUrlIndex;
  i < urls.length;
  i += URL_BATCH_SIZE
) {

        const batch = urls.slice(i, i + URL_BATCH_SIZE);

        let batchCompleted = false;

        for (let attempt = 0; attempt <= 3; attempt++) {
          setSharedImportProgress(
            `URL安全性確認中：${i} / ${urls.length}件`
          );

          const res = await fetch("/api/check-urls", {
            method: "POST",
            headers: {
              "content-type": "application/json",
            },
            body: JSON.stringify({ urls: batch }),
          });

  const data = await readCheckApiResponse(
  res,
  "URL安全性確認"
);

          if (!res.ok) {
            const errorMessage =
              typeof data.error === "string"
                ? data.error
                : "URLの安全性を確認できませんでした。";

            const isRateLimited =
              res.status === 429 ||
              /\b429\b/.test(errorMessage) ||
              errorMessage.includes("確認が集中");

            if (isRateLimited && attempt < 3) {
              const waitSeconds = (attempt + 1) * 30;

              setSharedImportProgress(
                `Web Riskの制限に達しました。` +
                  `${waitSeconds}秒後に再試行します。` +
                  `（確認済み：${i} / ${urls.length}件）`
              );

              await new Promise<void>((resolve) =>
                setTimeout(resolve, waitSeconds * 1000)
              );

              continue;
            }

            throw new Error(errorMessage);
          }

          if (
            !Array.isArray(data.results) ||
            data.results.length !== batch.length
          ) {
            throw new Error(
              "URLの安全性確認結果が不正です。"
            );
          }

          const checkedUrlResults =
            data.results as {
              url: string;
              safe: boolean;
              threatTypes: string[];
            }[];

          const validUrlResults =
            checkedUrlResults.every(
              (result, index) =>
                result !== null &&
                typeof result === "object" &&
                result.url === batch[index] &&
                typeof result.safe === "boolean" &&
                Array.isArray(result.threatTypes) &&
                result.threatTypes.every(
                  (threat) =>
                    typeof threat === "string"
                )
            );

          if (!validUrlResults) {
            throw new Error(
              "URLの安全性確認結果が入力URLと一致しません。"
            );
          }

          urlCheckResults.push(...checkedUrlResults);

// 完了したバッチの結果をIndexedDBに保存。
checkpoint.urlResults = [...urlCheckResults];

await saveSharedImportCheckpoint(checkpoint);

setSharedImportProgress(
            `URL安全性確認中：` +
              `${Math.min(i + batch.length, urls.length)} / ` +
              `${urls.length}件`
          );

          batchCompleted = true;
          break;
        }

        if (!batchCompleted) {
          throw new Error(
            "URLの安全性確認を完了できませんでした。"
          );
        }

// Web Riskの毎分リクエスト上限を避けるため、
// 次のバッチまで待機する。
if (i + URL_BATCH_SIZE < urls.length) {
  await new Promise<void>((resolve) =>
    setTimeout(resolve, 15000)
  );
}
      }

      setSharedImportProgress(
        "URL安全性確認が完了しました。画像の検査中…"
      );

      const safeUrls = urlCheckResults
        .filter((result) => result.safe)
        .map((result) => result.url);

      const blockedCount = urls.length - safeUrls.length;

const safeUrlSet = new Set([
  ...safeUrls,
  "/help",
]);


const sharedMediaMap = new Map<number, string>();

if (sharedImportData.version === 2) {
  for (const item of sharedImportData.media ?? []) {
    let imageData = item.data;

    // 大容量JPEGだけ検査用に縮小
    if (
      /^data:image\/jpeg;base64,/i.test(imageData) &&
      imageData.length > 4_000_000
    ) {
      try {
        const response = await fetch(imageData);
        const blob = await response.blob();
        const bitmap = await createImageBitmap(blob);

        try {
          const maxSide = 1280;
          const scale = Math.min(
            1,
            maxSide / Math.max(
              bitmap.width,
              bitmap.height
            )
          );

          const canvas = document.createElement("canvas");

          canvas.width = Math.max(
            1,
            Math.round(bitmap.width * scale)
          );
          canvas.height = Math.max(
            1,
            Math.round(bitmap.height * scale)
          );

          const ctx = canvas.getContext("2d");

          if (!ctx) {
            throw new Error(
              "検査用画像を作成できませんでした。"
            );
          }

          ctx.drawImage(
            bitmap,
            0,
            0,
            canvas.width,
            canvas.height
          );

          imageData = canvas.toDataURL(
            "image/jpeg",
            0.75
          );
        } finally {
          bitmap.close();
        }
      } catch {
        // 縮小失敗時は安全確認済みとして扱わない
        imageData = "";
      }
    }

    sharedMediaMap.set(item.id, imageData);
  }
}

const contentItems = sharedImportData.links.flatMap(
  (link, index) => {
    if (!link || typeof link.url !== "string") {
      return [];
    }

    const url = link.url.trim();

    // URLがある場合はWeb Riskの結果を確認
    if (url && !safeUrlSet.has(url)) {
      return [];
    }

    // v2のメディアカード
    if (
      sharedImportData.version === 2 &&
      link.media_id != null
    ) {
      const mediaData = sharedMediaMap.get(
        link.media_id
      );

      // 今回は静止画のみ検査対象とする
      if (
        typeof mediaData !== "string" ||
        !/^data:image\/(?:png|jpeg|webp);base64,/i.test(
          mediaData
        ) ||
        mediaData.length > 4_000_000
      ) {
        return [];
      }

      return [{
        id: index,
        imageUrl: mediaData,
      }];
    }

    // 従来のURLカードのサムネイル検査
    if (
      url &&
      typeof link.thumbnail_url === "string" &&
      link.thumbnail_url.trim()
    ) {
      return [{
        id: index,
        imageUrl: link.thumbnail_url.trim(),
      }];
    }

    return [];
  }
);

let contentResults: SharedContentCheckResult[] = [];
let thumbnailResults: SharedThumbnailCheckResult[] = [];

// 前回の画像検査結果をカード番号で参照する。
// JSONファイルの一致と24時間の期限は
// checkpoint読み込み時に確認済み。
const cachedContentById =
  new Map<number, SharedContentCheckResult>();

for (const result of checkpoint.contentResults) {
  if (
    typeof result?.id !== "number" ||
    !Number.isInteger(result.id) ||
    result.id < 0 ||
    result.id >= sharedImportData.links.length ||
    typeof result.r18 !== "boolean" ||
    typeof result.violent !== "boolean" ||
    typeof result.bug !== "boolean" ||
    typeof result.unverifiable !== "boolean"
  ) {
    continue;
  }

  cachedContentById.set(result.id, result);
}

let r18Count = 0;
let violenceCount = 0;
let bugCount = 0;
let thumbnailNotFoundCount = 0;
let thumbnailUnverifiableCount = 0;
let contentUnverifiableCount = 0;

      if (contentItems.length > 0) {
        const CONTENT_BATCH_SIZE = 5;
const MAX_CONTENT_BATCH_CHARS = 6_000_000;

let i = 0;

sharedImportStage = "画像安全性検査";

while (i < contentItems.length) {
  let end = i;
  let totalChars = 0;

  while (
    end < contentItems.length &&
    end - i < CONTENT_BATCH_SIZE &&
    totalChars + contentItems[end].imageUrl.length <=
      MAX_CONTENT_BATCH_CHARS
  ) {
    totalChars += contentItems[end].imageUrl.length;
    end++;
  }

  // 1枚でも容量上限を超える場合は確認不可
  if (end === i) {
    const oversized = contentItems[i];

    contentResults.push({
      id: oversized.id,
      r18: false,
      violent: false,
      bug: false,
      unverifiable: true,
    });

    contentUnverifiableCount++;
    i++;
    continue;
  }

  const batch = contentItems.slice(i, end);

// バッチ内の全画像に有効な検査結果がある場合、
// APIを呼ばずに保存済み結果を再利用する。
const cachedBatch = batch.map(
  (item) => cachedContentById.get(item.id)
);

if (
  cachedBatch.every(
    (result): result is SharedContentCheckResult =>
      result !== undefined
  )
) {
  contentResults.push(...cachedBatch);

  r18Count += cachedBatch.filter(
    (result) => result.r18
  ).length;

  violenceCount += cachedBatch.filter(
    (result) => result.violent
  ).length;

  bugCount += cachedBatch.filter(
    (result) => result.bug
  ).length;

  contentUnverifiableCount += cachedBatch.filter(
    (result) => result.unverifiable
  ).length;

  i = end;

  setSharedImportProgress(
    `保存済み画像検査を復元：` +
      `${i} / ${contentItems.length}件`
  );

  continue;
}

let batchCompleted = false;

  for (let attempt = 0; attempt <= 3; attempt++) {
    setSharedImportProgress(
      `画像安全性確認中：${i} / ${contentItems.length}件`
    );

    const contentRes = await fetch(
      "/api/check-content",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          items: batch,
        }),
      }
    );

const contentData = await readCheckApiResponse(
  contentRes,
  "画像安全性確認"
);

    if (!contentRes.ok) {
      const errorMessage =
        typeof contentData.error === "string"
          ? contentData.error
          : "コンテンツの安全性を確認できませんでした。";

      const isRateLimited =
        contentRes.status === 429 ||
        /\b429\b/.test(errorMessage) ||
        errorMessage.includes("確認が集中");

      if (isRateLimited && attempt < 3) {
        const waitSeconds = (attempt + 1) * 30;

        setSharedImportProgress(
          `画像検査の制限に達しました。` +
            `${waitSeconds}秒後に再試行します。` +
            `（確認済み：${i} / ${contentItems.length}件）`
        );

        await new Promise<void>((resolve) =>
          setTimeout(resolve, waitSeconds * 1000)
        );

        continue;
      }

      throw new Error(errorMessage);
    }

    if (
      !Array.isArray(contentData.results) ||
      contentData.results.length !== batch.length
    ) {
      throw new Error(
        "コンテンツの安全性確認結果が不正です。"
      );
    }

    const checkedContentResults =
      contentData.results as SharedContentCheckResult[];

    const validContentResults =
      checkedContentResults.every(
        (result) =>
          result !== null &&
          typeof result === "object" &&
          typeof result.id === "number" &&
          Number.isInteger(result.id) &&
          typeof result.r18 === "boolean" &&
          typeof result.violent === "boolean" &&
          typeof result.bug === "boolean" &&
          typeof result.unverifiable === "boolean"
      );

    if (!validContentResults) {
      throw new Error(
        "画像安全性確認結果の形式が不正です。"
      );
    }

    const receivedContentIds = new Set(
      checkedContentResults.map((result) => result.id)
    );

    if (
      receivedContentIds.size !== batch.length ||
      batch.some(
        (item) => !receivedContentIds.has(item.id)
      )
    ) {
      throw new Error(
        "画像安全性確認結果のカード番号が一致しません。"
      );
    }

    contentResults.push(...checkedContentResults);

// 正常に完了した画像検査結果を保存する。
for (const result of checkedContentResults) {
  cachedContentById.set(result.id, result);
}

checkpoint.contentResults = [
  ...cachedContentById.values(),
];

await saveSharedImportCheckpoint(checkpoint);

r18Count += checkedContentResults.filter(
  (result) => result.r18
).length;

violenceCount += checkedContentResults.filter(
  (result) => result.violent
).length;

bugCount += checkedContentResults.filter(
  (result) => result.bug
).length;

contentUnverifiableCount +=
  checkedContentResults.filter(
    (result) => result.unverifiable
  ).length;

    batchCompleted = true;
    break;
  }

  if (!batchCompleted) {
    throw new Error(
      "画像の安全性確認を完了できませんでした。"
    );
  }

  i = end;

  setSharedImportProgress(
    `画像安全性確認中：${i} / ${contentItems.length}件`
  );

  // 60秒間3回の制限に余裕を持たせる。
  // 最終バッチの後は待機しない。
  if (i < contentItems.length) {
    await new Promise<void>((resolve) =>
      setTimeout(resolve, 25000)
    );
  }
        }
      }

// GIFから抽出した複数フレームを安全性確認
if (sharedImportData.version === 2) {
  const gifMediaMap = new Map(
    (sharedImportData.media ?? []).map(
      (item) => [item.id, item.data] as const
    )
  );

  for (
    const [index, link] of
    sharedImportData.links.entries()
  ) {
    if (link?.media_id == null) {
      continue;
    }

    const gifData = gifMediaMap.get(link.media_id);

    if (
      typeof gifData !== "string" ||
      !/^data:image\/gif;base64,/i.test(gifData)
    ) {
      continue;
    }

    const url =
      typeof link.url === "string"
        ? link.url.trim()
        : "";

    if (url && !safeUrlSet.has(url)) {
      continue;
    }

    // 検査失敗時は必ず確認不可
    let gifResult: SharedContentCheckResult = {
      id: index,
      r18: false,
      violent: false,
      bug: false,
      unverifiable: true,
    };

    try {
      const frames = await extractGifCheckFrames(
        gifData
      );

      const totalLength = frames.reduce(
        (sum, frame) => sum + frame.length,
        0
      );

      if (
        frames.length === 0 ||
        frames.length > 5 ||
        totalLength > 4_000_000
      ) {
        throw new Error(
          "GIFの検査用画像が大きすぎます。"
        );
      }

      const response = await fetch(
        "/api/check-content",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({
            items: frames.map(
              (imageUrl, frameIndex) => ({
                id: frameIndex,
                imageUrl,
              })
            ),
          }),
        }
      );

      if (!response.ok) {
        throw new Error(
          "GIFの安全性を確認できませんでした。"
        );
      }

      const data = await response.json();

      const checks =
        data.results as
          | SharedContentCheckResult[]
          | undefined;

      if (
        !Array.isArray(checks) ||
        checks.length !== frames.length ||
        checks.some(
          (item, frameIndex) =>
            item.id !== frameIndex ||
            typeof item.r18 !== "boolean" ||
            typeof item.violent !== "boolean" ||
            typeof item.bug !== "boolean" ||
            typeof item.unverifiable !== "boolean"
        )
      ) {
        throw new Error(
          "GIFの検査結果が不正です。"
        );
      }

      // いずれかのフレームで検出したら
      // GIFカード全体の検査結果に反映
      gifResult = {
        id: index,
        r18: checks.some((item) => item.r18),
        violent: checks.some(
          (item) => item.violent
        ),
        bug: checks.some((item) => item.bug),
        unverifiable: checks.some(
          (item) => item.unverifiable
        ),
      };
    } catch {
      // 非対応・通信エラーなどは確認不可のまま
    }

    contentResults.push(gifResult);

    if (gifResult.r18) r18Count++;
    if (gifResult.violent) violenceCount++;
    if (gifResult.bug) bugCount++;

    if (gifResult.unverifiable) {
      contentUnverifiableCount++;
    }
  }
}

// 検査結果がないメディアを「確認不可」に分類
if (sharedImportData.version === 2) {
  const checkedMediaIndexes = new Set(
    contentResults.map((item) => item.id)
  );

  for (
    const [index, link] of
    sharedImportData.links.entries()
  ) {
    if (link?.media_id == null) {
      continue;
    }

    const url =
      typeof link.url === "string"
        ? link.url.trim()
        : "";

    // Web RiskでブロックされたURLは対象外
    if (url && !safeUrlSet.has(url)) {
      continue;
    }

    // すでに検査結果があるメディアはそのまま
    if (checkedMediaIndexes.has(index)) {
      continue;
    }

    contentResults.push({
      id: index,
      r18: false,
      violent: false,
      bug: false,
      unverifiable: true,
    });

    contentUnverifiableCount++;
  }
}

sharedImportStage = "サムネイル検査";

const thumbnailItems = sharedImportData.links
  .map((link, index) => ({
    link,
    index,
  }))
  .filter(
    ({ link }) =>
      safeUrlSet.has(link.url) &&
      typeof link.thumbnail_url === "string" &&
      link.thumbnail_url.trim(),
  )
  .map(({ link, index }) => ({
    id: index,
    url: link.url,
    thumbnailUrl: link.thumbnail_url!.trim(),
  }));

sharedImportStage =
  `サムネイル検査（対象${thumbnailItems.length}件）`;

if (thumbnailItems.length > 0) {
  const THUMBNAIL_BATCH_SIZE = 3;

  // 保存済みのサムネイル照合結果を復元する。
  const cachedThumbnailById =
    new Map<number, SharedThumbnailCheckResult>();

  const validThumbnailIds = new Set(
    thumbnailItems.map((item) => item.id)
  );

  for (const result of checkpoint.thumbnailResults) {
    if (
      !validThumbnailIds.has(result?.id) ||
      ![
        "matched",
        "not_found",
        "unverifiable",
        "embedded",
      ].includes(result.status) ||
      (
        result.status === "embedded" &&
        (
          !Array.isArray(result.candidates) ||
          !result.candidates.every(
            (candidate) => typeof candidate === "string"
          )
        )
      )
    ) {
      continue;
    }

    cachedThumbnailById.set(result.id, result);
  }

  for (
    let i = 0;
    i < thumbnailItems.length;
    i += THUMBNAIL_BATCH_SIZE
  ) {
    const batch = thumbnailItems.slice(
      i,
      i + THUMBNAIL_BATCH_SIZE
    );

    const cachedBatch = batch.map(
      (item) => cachedThumbnailById.get(item.id)
    );

    if (
      cachedBatch.every(
        (result): result is SharedThumbnailCheckResult =>
          result !== undefined
      )
    ) {
      thumbnailResults.push(...cachedBatch);

      setSharedImportProgress(
        `保存済みサムネイル検査を復元：` +
          `${Math.min(i + batch.length, thumbnailItems.length)} / ` +
          `${thumbnailItems.length}件`
      );

      continue;
    }

    sharedImportStage =
      `サムネイル検査（${i} / ${thumbnailItems.length}件）`;

    setSharedImportProgress(
      `サムネイル確認中：${i} / ${thumbnailItems.length}件`
    );

    let thumbnailData: {
      results?: unknown;
      error?: string;
    } | null = null;

    for (let attempt = 0; attempt <= 3; attempt++) {
      let shouldRetry = false;
      let failureMessage =
        "サムネイル画像を確認できませんでした。";

      try {
        const thumbnailRes = await fetch(
          "/api/check-thumbnails",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
            },
            body: JSON.stringify({
              items: batch,
            }),
          }
        );

        // HTTP 503などでHTMLが返る場合も、
        // 応答解析エラーを再試行の対象にする。
        shouldRetry = [
          429, 502, 503, 504,
        ].includes(thumbnailRes.status);

        const data = await readCheckApiResponse(
          thumbnailRes,
          "サムネイル確認"
        );

        if (!thumbnailRes.ok) {
          failureMessage =
            typeof data.error === "string"
              ? data.error
              : `サムネイル確認に失敗しました。` +
                `（HTTP ${thumbnailRes.status}）`;

          throw new Error(failureMessage);
        }

        thumbnailData = data;
        break;
      } catch (error) {
        failureMessage =
          error instanceof Error
            ? error.message
            : failureMessage;

        // 通信エラーも一時的な障害として再試行。
        const isTemporaryFailure =
          shouldRetry ||
          error instanceof TypeError;

        if (!isTemporaryFailure || attempt >= 3) {
          throw new Error(failureMessage);
        }

        const waitSeconds = 15 * (2 ** attempt);

        setSharedImportProgress(
          `サムネイル確認で一時的なエラーが発生。` +
          `${waitSeconds}秒後に再試行します。` +
          `（${i} / ${thumbnailItems.length}件）`
        );

        await new Promise<void>((resolve) =>
          setTimeout(resolve, waitSeconds * 1000)
        );
      }
    }

    if (!thumbnailData) {
      throw new Error(
        "サムネイル確認を完了できませんでした。"
      );
    }

    if (
      !Array.isArray(thumbnailData.results) ||
      thumbnailData.results.length !== batch.length
    ) {
      throw new Error(
        "サムネイル画像の確認結果が不正です。"
      );
    }

    const receivedResults =
      thumbnailData.results as SharedThumbnailCheckResult[];

    // 結果が要求したカード番号と一致することを確認。
    const receivedIds = new Set(
      receivedResults.map((result) => result.id)
    );

  const validStatuses = new Set([
  "matched",
  "not_found",
  "unverifiable",
  "embedded",
]);

const validResults = receivedResults.every(
  (result) =>
    result !== null &&
    typeof result === "object" &&
    typeof result.id === "number" &&
    validStatuses.has(result.status) &&
    (
      result.status !== "embedded" ||
      (
        Array.isArray(result.candidates) &&
        result.candidates.every(
          (candidate) => typeof candidate === "string"
        )
      )
    )
);

if (
  !validResults ||
  receivedIds.size !== batch.length ||
  batch.some((item) => !receivedIds.has(item.id))
) {
  throw new Error(
    "サムネイル確認結果の内容が不正です。"
  );
}

    thumbnailResults.push(...receivedResults);

    // 正常に完了したバッチだけ保存する。
    for (const result of receivedResults) {
      cachedThumbnailById.set(result.id, result);
    }

    checkpoint.thumbnailResults = [
      ...cachedThumbnailById.values(),
    ];

    await saveSharedImportCheckpoint(checkpoint);

    setSharedImportProgress(
      `サムネイル確認中：` +
        `${Math.min(i + batch.length, thumbnailItems.length)} / ` +
        `${thumbnailItems.length}件`
    );
  }

sharedImportStage = "サムネイル画像照合";

setSharedImportProgress(
  "安全性検査の結果を確認しています…"
);

for (const item of thumbnailResults) {
  if (item.status !== "embedded") {
    continue;
  }

  const source = thumbnailItems.find(
    (thumbnailItem) =>
      thumbnailItem.id === item.id,
  );

  if (!source) {
    item.status = "unverifiable";
    continue;
  }

  item.status = await resolveEmbeddedThumbnail(
    source.thumbnailUrl,
    Array.isArray(item.candidates)
      ? item.candidates
      : [],
  );
}

  console.log(
  "THUMBNAIL RESULTS",
  thumbnailResults,
);
thumbnailNotFoundCount = thumbnailResults.filter(
  (item) => item.status === "not_found",
).length;

  thumbnailUnverifiableCount = thumbnailResults.filter(
    (item) => item.status === "unverifiable",
  ).length;
}
sharedImportStage = "安全性検査結果の集計";

if (
  r18Count > 0 ||
  violenceCount > 0 ||
  bugCount > 0 ||
  contentUnverifiableCount > 0 ||
  thumbnailNotFoundCount > 0 ||
  thumbnailUnverifiableCount > 0
) {
  setPendingSharedImport({
    targetGenre,
    safeUrls,
    blockedCount,
    contentResults,
    thumbnailResults,
    r18Count,
    violenceCount,
    bugCount,
    contentUnverifiableCount,
    thumbnailNotFoundCount,
    thumbnailUnverifiableCount,
  });

  return;
}

// 安全確認が完了したメディアだけを承認
const approvedMediaIndexes =
  sharedImportData.version === 2
    ? sharedImportData.links.flatMap(
        (link, index) => {
          if (link?.media_id == null) {
            return [];
          }

          const result = contentResults.find(
            (item) => item.id === index
          );

          if (
            !result ||
            result.r18 !== false ||
            result.violent !== false ||
            result.bug !== false ||
            result.unverifiable !== false
          ) {
            return [];
          }

          return [index];
        }
      )
    : [];

sharedImportStage = "カード登録";

const result = await importClientSharedGenre(
  sharedImportData,
  targetGenre,
  safeUrls,
  [],
  approvedMediaIndexes
);

// カード登録が成功したら検査結果を削除する。
// 削除失敗だけで登録成功を取り消さない。
try {
  await clearSharedImportCheckpoint(fileHash);
} catch (error) {
  console.error(
    "共有ジャンル検査履歴の削除に失敗しました:",
    error
  );
}

const skippedCount =
  sharedImportData.links.length - result.addedLinks;

const excludedHelpCount = sharedImportData.links.filter(
  (link) =>
    typeof link?.url === "string" &&
    link.url.trim() === "/help"
).length;

setSharedImportResult(
  `${result.addedLinks}件取り込み、` +
    `${skippedCount}件を取り込みませんでした。` +
    `（Web Riskブロック：${blockedCount}件、` +
    `アプリ内ヘルプ：${excludedHelpCount}件）`,
);

      const records = await getClientGenreRecords();

      setShareGenres(
        records
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((record) => record.name),
      );

      setSharedImportData(null);
      setSharedImportGenreName("");
    } catch (e) {
      const message =
        e instanceof Error
          ? e.message
          : "共有ジャンルの取り込みに失敗しました。";

      console.error(
        `共有ジャンル取り込み失敗 [${sharedImportStage}]:`,
        e
      );

      setSharedImportError(
        `処理段階：${sharedImportStage}\n${message}`
      );
    } finally {
      setSharedImporting(false);
      setSharedImportProgress("");
    }
  }

  async function finishSharedImport(excludeFlagged: boolean) {
    if (!sharedImportData || !pendingSharedImport) {
      return;
    }

    setSharedImporting(true);
    setSharedImportError("");
    setSharedImportResult("");

    try {
const excludedIndexes = excludeFlagged
  ? Array.from(
      new Set([
        ...pendingSharedImport.contentResults
          .filter((item) => item.r18 || item.violent || item.bug)
          .map((item) => item.id),

...pendingSharedImport.thumbnailResults
  .filter((item) => item.status === "not_found")
  .map((item) => item.id),
      ]),
    )
  : [];

const targetGenre = sharedImportGenreName.trim();

if (!targetGenre) {
  throw new Error("取り込み先ジャンル名を入力してください。");
}

// 警告確認後も、検査済みのメディアだけ承認
const approvedMediaIndexes =
  sharedImportData.version === 2
    ? sharedImportData.links.flatMap(
        (link, index) => {
          if (
            link?.media_id == null ||
            excludedIndexes.includes(index)
          ) {
            return [];
          }

          const check =
            pendingSharedImport.contentResults.find(
              (item) => item.id === index
            );

          if (
            check?.r18 !== false ||
            check.violent !== false ||
            check.bug !== false ||
            check.unverifiable !== false
          ) {
            return [];
          }

          return [index];
        }
      )
    : [];

const result = await importClientSharedGenre(
  sharedImportData,
  targetGenre,
  pendingSharedImport.safeUrls,
  excludedIndexes,
  approvedMediaIndexes
);

// 警告確認後の取り込み成功時も検査履歴を削除。
try {
  const fileHash = await hashSharedImportFile(
    JSON.stringify(sharedImportData)
  );

  await clearSharedImportCheckpoint(fileHash);
} catch (error) {
  console.error(
    "共有ジャンル検査履歴の削除に失敗しました:",
    error
  );
}
const skippedCount =
  sharedImportData.links.length - result.addedLinks;

const excludedHelpCount = sharedImportData.links.filter(
  (link) =>
    typeof link?.url === "string" &&
    link.url.trim() === "/help"
).length;

setSharedImportResult(
  `${result.addedLinks}件取り込み、` +
    `${skippedCount}件を取り込みませんでした。` +
    `（Web Riskブロック：` +
    `${pendingSharedImport.blockedCount}件、` +
    `アプリ内ヘルプ：${excludedHelpCount}件）`,
);

      const records = await getClientGenreRecords();

      setShareGenres(
        records
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((record) => record.name),
      );

      setPendingSharedImport(null);
      setSharedImportData(null);
      setSharedImportGenreName("");
    } catch (e) {
      setSharedImportError(
        e instanceof Error
          ? e.message
          : "共有ジャンルの取り込みに失敗しました。",
      );
    } finally {
      setSharedImporting(false);
    }
  }

  function cancelSharedImport() {
    setPendingSharedImport(null);
    setSharedImportError("");
  }
  
  async function selectImportFile(
  event: React.ChangeEvent<HTMLInputElement>
) {
  const file = event.currentTarget.files?.[0];

  if (
    !file ||
    normalImportControllerRef.current ||
    sharedImporting
  ) {
    return;
  }

  const controller = new AbortController();

  normalImportControllerRef.current = controller;

  setImportData(null);
  setImportError("");
  setImportResult("");
  setImportNotice("");
  setReadingImport(true);
  setImportCancelRequested(false);

  setImportProgress({
    phase: "reading",
    bytesRead: 0,
    totalBytes: file.size,
    linkCount: 0,
    genreCount: 0,
    mediaCount: 0,
  });

  try {
    const summary = await readBackupStream(file, {
      signal: controller.signal,

      onProgress(progress) {
        setImportProgress({
          phase: "reading",
          ...progress,
        });
      },
    });

    setImportData({
      file,
      summary,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      setImportNotice(
        "バックアップの読み込みを中止しました。"
      );
    } else {
      setImportError(
        normalImportErrorMessage(
          error,
          "バックアップファイルを読み込めませんでした。"
        )
      );
    }

    if (normalImportInputRef.current) {
      normalImportInputRef.current.value = "";
    }
  } finally {
    normalImportControllerRef.current = null;
    setReadingImport(false);
    setImportProgress(null);
    setImportCancelRequested(false);
  }
}

  return (
    <main>
      <h1>バックアップ</h1>

<p>
  登録データのエクスポート・インポートを行います。
</p>

<div
  style={{
    display: "flex",
    gap: 8,
    marginTop: 24,
  }}
>
  <button
    type="button"
    className={
      backupTab === "import"
        ? "btn primary"
        : "btn"
    }
    onClick={() => setBackupTab("import")}
    disabled={normalImportBusy || exportProgress !== null}
    style={{ flex: 1 }}
  >
    インポート
  </button>

  <button
    type="button"
    className={
      backupTab === "export"
        ? "btn primary"
        : "btn"
    }
    onClick={() => setBackupTab("export")}
    disabled={normalImportBusy || exportProgress !== null}
    style={{ flex: 1 }}
  >
    エクスポート
  </button>
</div>

{backupTab === "import" && (
  <>
<div className="panel">
  <h2>インポート</h2>

  <p>
    Random LinkのバックアップJSONファイルを選択します。
  </p>

  <div
    className="notice"
    style={{ marginBottom: 12 }}
  >
    <strong>
      ご自身が作成したバックアップのみ取り込んでください。
    </strong>

    <p style={{ marginBottom: 0 }}>
      通常バックアップはデータの復元・端末間移行を目的とした機能です。
      URLや画像・動画の安全性検査は行いません。
    </p>
  </div>


  <input
    ref={normalImportInputRef}
    type="file"
    accept="application/json,.json"
    onChange={selectImportFile}
    disabled={normalImportBusy || sharedImporting}
  />

  {importError && (
    <div className="error" style={{ marginTop: 12 }}>
      {importError}
    </div>
  )}

  {importNotice && (
    <div className="notice" style={{ marginTop: 12 }}>
      {importNotice}
    </div>
  )}

  {importData && (
    <div style={{ marginTop: 16 }}>
      <div
        className="small"
        style={{ overflowWrap: "anywhere" }}
      >
        {importData.file.name}
        {" ／ "}
        {formatBackupSize(importData.file.size)}
      </div>

      <div>
        バックアップ形式：v{importData.summary.version}
      </div>

      <div>
        リンク：{importData.summary.linkCount}件
      </div>

      <div>
        ジャンル：{importData.summary.genreCount}件
      </div>

      {importData.summary.version !== 1 && (
        <div>
          端末メディア：{importData.summary.mediaCount}件
        </div>
      )}

      {!normalImportBusy && (
        <button
          type="button"
          className="btn primary"
          onClick={runImport}
          disabled={sharedImporting}
          style={{ marginTop: 16 }}
        >
          インポートを実行
        </button>
      )}
    </div>
  )}

  {normalImportBusy && importProgress && (
    <div style={{ marginTop: 16 }}>
      <div
        className="notice"
        role="status"
        aria-live="polite"
      >
        <strong>
          {importProgress.phase === "cleanup"
            ? "一時データを削除中..."
            : importCancelRequested
              ? "中止処理中..."
              : importProgress.phase === "reading"
                ? "バックアップを読み込み中..."
                : importProgress.phase === "staging"
                  ? "バックアップを一時保存中..."
                  : "カードを登録中..."}

          {importProgress.phase !== "cleanup" && (
            <> {getImportProgressPercent(importProgress)}%</>
          )}
        </strong>

        <progress
          max={100}
          value={getImportProgressPercent(importProgress)}
          style={{
            width: "100%",
            height: 14,
            marginTop: 12,
            marginBottom: 8,
            accentColor: "#2050dc",
          }}
        />

        {(importProgress.phase === "reading" ||
          importProgress.phase === "staging") && (
          <div className="small">
            読み込み：
            {formatBackupSize(importProgress.bytesRead)}
            {" ／ "}
            {formatBackupSize(importProgress.totalBytes)}

            <div>
              カード：{importProgress.linkCount}件
              {" ／ "}
              メディア：{importProgress.mediaCount}件
            </div>
          </div>
        )}

        {importProgress.phase === "committing" && (
          <div className="small">
            処理件数：
            {importProgress.processedRecords}
            {" ／ "}
            {importProgress.totalRecords}件
          </div>
        )}

        <div
          className="small"
          style={{ marginTop: 8 }}
        >
          処理中は画面を閉じないでください。
        </div>
      </div>

      <button
        type="button"
        className="btn"
        onClick={cancelNormalImport}
        disabled={
          importCancelRequested ||
          importProgress.phase === "cleanup"
        }
        style={{ marginTop: 12 }}
      >
        {readingImport
          ? "読み込みを中止"
          : "インポートを中止"}
      </button>
    </div>
  )}


{importResult && (
  <div
    style={{
      marginTop: 16,
      padding: 16,
      borderRadius: 12,
      background: "#eefaf0",
      border: "1px solid #b7dfbf",
      fontWeight: 700,
    }}
  >
    {importResult}
  </div>
)}
</div>

<div
  className="panel"
  style={{ marginTop: 24 }}
  inert={normalImportBusy}
>
  <h2>共有ジャンルを取り込む</h2>

  <p>
    Random Linkの共有ジャンルJSONファイルを選択します。
  </p>

  <input
    type="file"
    accept="application/json,.json"
    onChange={selectSharedImportFile}
  />

  {sharedImportGenreName.trim() &&
    shareGenres.includes(sharedImportGenreName.trim()) && (
      <div className="error" style={{ marginTop: 12 }}>
        同じ名前のジャンルが既にあります。
        このまま取り込むと既存ジャンルに追加されます。
        別のジャンルとして取り込む場合は、
        ジャンル名を変更してください。
      </div>
    )}

  {sharedImportError && (
    <div className="error" style={{ marginTop: 12 }}>
      {sharedImportError}
    </div>
  )}

  {sharedImportData && (
    <div style={{ marginTop: 16 }}>
      <div>
        元のジャンル名：{sharedImportData.genreName}
      </div>

      <div style={{ marginTop: 8 }}>
        カード数：{sharedImportData.links.length}件
      </div>

      <label style={{ display: "block", marginTop: 16 }}>
        取り込み先ジャンル名

        <input
          type="text"
          value={sharedImportGenreName}
          onChange={(e) =>
            setSharedImportGenreName(e.target.value)
          }
          style={{ display: "block", marginTop: 8 }}
        />
      </label>

      <button
        type="button"
        className="btn primary"
        onClick={() => void runSharedImport()}
        disabled={
          sharedImporting ||
          pendingSharedImport !== null ||
          !sharedImportGenreName.trim()
        }
        style={{ marginTop: 16 }}
      >
        {sharedImporting
          ? "安全性を確認して取り込み中..."
          : "取り込みを実行"}
      </button>

      {sharedImporting && sharedImportProgress && (
        <p
          role="status"
          aria-live="polite"
          className="small"
          style={{ marginTop: 12 }}
        >
          {sharedImportProgress}
        </p>
      )}

      {showSharedImportWarning && (
  <div
    style={{
      marginTop: 16,
      padding: 16,
      borderRadius: 12,
      border: "1px solid #d6b76c",
      background: "#fff8e6",
    }}
  >
    <div style={{ fontWeight: 700 }}>
      共有ジャンルを取り込む前にご確認ください
    </div>

    <div style={{ marginTop: 12 }}>
      共有ジャンルには、外部サイトへのリンクや画像が
      含まれています。
    </div>

    <div style={{ marginTop: 8 }}>
      取り込み時に安全確認を行いますが、
      すべての危険性を検出できるとは限りません。
      内容を確認したうえで取り込んでください。
    </div>

    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 8,
        marginTop: 16,
      }}
    >
      <button
        type="button"
        className="btn primary"
        onClick={acceptSharedImportWarning}
      >
        確認して続ける
      </button>

      <button
        type="button"
        className="btn"
        onClick={cancelSharedImportWarning}
      >
        キャンセル
      </button>
    </div>
  </div>
)}
      
      {pendingSharedImport && (
        <div
          style={{
            marginTop: 16,
            padding: 16,
            borderRadius: 12,
            border: "1px solid #d6b76c",
            background: "#fff8e6",
          }}
        >
          {(pendingSharedImport.r18Count > 0 ||
            pendingSharedImport.violenceCount > 0 ||
            pendingSharedImport.bugCount > 0) && (
            <div style={{ fontWeight: 700 }}>
              有害コンテンツを含む可能性のあるカードが
              検出されました。
            </div>
          )}

          {pendingSharedImport.r18Count > 0 && (
            <div style={{ marginTop: 12 }}>
              R-18：{pendingSharedImport.r18Count}件
            </div>
          )}

          {pendingSharedImport.violenceCount > 0 && (
            <div style={{ marginTop: 4 }}>
              暴力表現：
              {pendingSharedImport.violenceCount}件
            </div>
          )}

          {pendingSharedImport.bugCount > 0 && (
            <div style={{ marginTop: 4 }}>
              虫：{pendingSharedImport.bugCount}件
            </div>
          )}

          {pendingSharedImport.contentUnverifiableCount >
            0 && (
            <div style={{ marginTop: 4 }}>
              コンテンツ確認不能：
              {
                pendingSharedImport.contentUnverifiableCount
              }
              件
            </div>
          )}

          {pendingSharedImport.thumbnailNotFoundCount >
            0 && (
            <div
              style={{
                marginTop: 12,
                fontWeight: 700,
              }}
            >
              サムネイル画像をリンク先で確認できない
              カードがありました。元の所有者が画像を
              差し替えた可能性があります
            </div>
          )}

          {pendingSharedImport.thumbnailNotFoundCount >
            0 && (
            <div style={{ marginTop: 4 }}>
              サムネイル画像未検知：
              {
                pendingSharedImport.thumbnailNotFoundCount
              }
              件
            </div>
          )}

          {pendingSharedImport.thumbnailUnverifiableCount >
            0 && (
            <>
              {pendingSharedImport.thumbnailNotFoundCount ===
                0 && (
                <div
                  style={{
                    marginTop: 12,
                    fontWeight: 700,
                  }}
                >
                  サムネイル画像を確認できないカードが
                  あります。
                </div>
              )}

              <div style={{ marginTop: 4 }}>
                サムネイル確認不能：
                {
                  pendingSharedImport
                    .thumbnailUnverifiableCount
                }
                件
              </div>
            </>
          )}

{sharedImportData?.version === 2 && (
  <div style={{ marginTop: 12 }}>
    <strong>メディアカードの検査内訳</strong>

    {sharedImportData.links.map((link, index) => {
      const mediaId = link.media_id;

      if (mediaId == null) {
        return null;
      }

      const mediaType =
        sharedImportData.media?.find(
          (item) => item.id === mediaId
        )?.mime_type ?? "不明";

      const check =
        pendingSharedImport.contentResults.find(
          (item) => item.id === index
        );

      const issues = check
        ? [
            check.r18 ? "R18" : null,
            check.violent ? "暴力" : null,
            check.bug ? "虫" : null,
            check.unverifiable ? "確認不可" : null,
          ].filter(Boolean)
        : [];

      return (
        <div key={index}>
          No.{index + 1}（{mediaType}）：
          {!check
            ? "検査結果なし"
            : issues.length > 0
              ? issues.join("、")
              : "問題検出なし"}
        </div>
      );
    })}
  </div>
)}

<div style={{ marginTop: 12 }}>
  「除外して取り込む」を選ぶと、
  有害コンテンツ判定またはサムネイル画像未検知の
  カードを除外します。
  「警告付きURLカードも取り込む」では、
  これらのURLカードも取り込み対象になります。
  ただし、Web RiskでブロックされたURL、
  安全性を確認できなかったメディア、
  問題が検出されたメディアは、
  どちらを選んでも取り込みません。
  GIFは最大5フレームの検査結果を使用します。
</div>

{sharedImportData?.links.some(
  (link) => link?.url?.trim() === "/help"
) && (
  <div style={{ marginTop: 12 }}>
    <strong>アプリ内ヘルプの取り扱い</strong>
    <p>
      「/help」はRandom Link内部のヘルプページです。
      共有ジャンルの取り込みでは自動的に除外されます。
    </p>
    <p>
      Web Riskによる危険判定ではありません。
      どちらの取り込み方法を選んでも対象外です。
    </p>
  </div>
)}

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              marginTop: 16,
            }}
          >
            <button
              type="button"
              className="btn primary"
              onClick={() => finishSharedImport(true)}
              disabled={sharedImporting}
            >
              除外して取り込む
            </button>

            <button
              type="button"
              className="btn"
              onClick={() => finishSharedImport(false)}
              disabled={sharedImporting}
            >
              警告付きURLカードも取り込む
            </button>

            <button
              type="button"
              className="btn"
              onClick={cancelSharedImport}
              disabled={sharedImporting}
            >
              キャンセル
            </button>
          </div>
        </div>
      )}
    </div>
  )}
</div>

        {sharedImportResult && (
  <div
    style={{
      marginTop: 16,
      padding: 16,
      borderRadius: 12,
      background: "#eefaf0",
      border: "1px solid #b7dfbf",
      fontWeight: 700,
    }}
  >
    {sharedImportResult}
  </div>
)}

        </>
)}

{backupTab === "export" && (
  <>
    
<div className="panel" style={{ marginBottom: 24 }}>

        <h2>エクスポート</h2>

        <p>
          現在のリンクとジャンルをJSONファイルとして保存します。
        </p>

        <button
          type="button"
          className="btn primary"
          onClick={exportBackup}
          disabled={exportProgress !== null || sharedImporting}
        >
          {exportProgress?.kind === "backup"
            ? "バックアップを書き出し中..."
            : "バックアップを書き出す"}
        </button>

  {exportProgress?.kind === "backup" && (
    <div
      className="notice"
      role="status"
      aria-live="polite"
      style={{ marginTop: 12 }}
    >
      <strong>{exportProgress.message}</strong>

      <progress
        max={100}
        style={{
          width: "100%",
          height: 12,
          marginTop: 12,
          marginBottom: 8,
          accentColor: "#2050dc",
        }}
      />

      <div className="small">
        処理中は画面を閉じないでください。
      </div>
    </div>
  )}

  {exportNotice?.kind === "backup" && (
    <div
      className="small"
      role="status"
      style={{ marginTop: 12 }}
    >
      {exportNotice.message}
    </div>
  )}

</div>

    <div className="panel" style={{ marginTop: 24 }}>
  <h2>ジャンル共有</h2>

  <p>
    選択したジャンルのカードだけを共有用JSONとして保存します。
  </p>

  <label>
    ジャンル

    <select
      value={shareGenre}
      onChange={(e) => setShareGenre(e.target.value)}
      style={{ marginLeft: 8 }}
    >
      {shareGenres.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  </label>

  <button
    type="button"
    className="btn primary"
    onClick={exportSharedGenre}
    disabled={!shareGenre || exportProgress !== null || sharedImporting}
    style={{ marginTop: 16 }}
  >
    {exportProgress?.kind === "shared"
      ? "共有用JSONを書き出し中..."
      : "共有用JSONを書き出す"}
  </button>

  {exportProgress?.kind === "shared" && (
    <div
      className="notice"
      role="status"
      aria-live="polite"
      style={{ marginTop: 12 }}
    >
      <strong>{exportProgress.message}</strong>

      <progress
        max={100}
        style={{
          width: "100%",
          height: 12,
          marginTop: 12,
          marginBottom: 8,
          accentColor: "#2050dc",
        }}
      />

      <div className="small">
        処理中は画面を閉じないでください。
      </div>
    </div>
  )}

  {exportNotice?.kind === "shared" && (
    <div
      className="small"
      role="status"
      style={{ marginTop: 12 }}
    >
      {exportNotice.message}
    </div>
  )}

</div>
      </>
)}
    </main>
  );
}