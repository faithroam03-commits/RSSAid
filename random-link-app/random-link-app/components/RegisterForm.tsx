"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  hasClientLinkByUrl,
  insertClientGenre,
  insertClientLink,
  reserveClientLinkId,
} from "@/lib/client-db";

import { getDisplayImageUrl } from "@/lib/display-image-url";
import {
  createVideoThumbnailCandidates,
  copyVideoFile,
  MAX_VIDEO_SIZE,
  MAX_VIDEO_DURATION,
  type VideoThumbnailResult,
} from "@/lib/video-thumbnail";

import VideoTrimDialog from "@/components/VideoTrimDialog";
import { readVideoTrimMetadata } from "@/lib/video-trim";
import { downloadThumbnail } from "@/lib/download-thumbnail";
import { useDownloadToast } from "@/components/DownloadToastProvider";
import { saveThumbnailHistory } from "@/lib/thumbnail-history";
import { getDownloadFolder } from "@/lib/download-folder";

export default function RegisterForm({
  genres,
  initialUrl = "",
  initialTitle = "",
}: {
  genres: string[];
  initialUrl?: string;
  initialTitle?: string;
}) {
  const { showToast } = useDownloadToast();
  const [url, setUrl] = useState(initialUrl);
  const [busy, setBusy] = useState(false);
  const [genre, setGenre] = useState("New");
  const [showInAll, setShowInAll] = useState(true);
  const [showInGenre, setShowInGenre] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [duplicateNotice, setDuplicateNotice] =
  useState<string | null>(null);
  const [metadataNotice, setMetadataNotice] =
  useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(initialTitle);
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [previewReady, setPreviewReady] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [candidates, setCandidates] = useState<string[]>([]);
  const preDownloadRef = useRef<{
  url: string;
  id: number;
  savedFiles: Map<string, string>;
  } | null>(null);
const pendingDownloadRef =
  useRef<Promise<void> | null>(null);
const downloadRunningRef = useRef(false);
 const router = useRouter();
 const autoFetchStarted = useRef(false);
const [imageFit, setImageFit] = useState<"cover" | "contain">("contain");
  const [showGenreAdd, setShowGenreAdd] = useState(false);
  const [newGenre, setNewGenre] = useState("");

  const [selectedVideo, setSelectedVideo] =
    useState<(VideoThumbnailResult & {
      file: File;
      selectedIndex: number;
    }) | null>(null);

  const [videoDisplayMode, setVideoDisplayMode] =
    useState<"video" | "image">("video");

  const [videoPreviewUrl, setVideoPreviewUrl] =
    useState("");

  const [videoProcessing, setVideoProcessing] =
    useState(false);

  const [trimSource, setTrimSource] =
    useState<File | null>(null);

  const [videoError, setVideoError] =
    useState<string | null>(null);

  const videoTaskRef =
    useRef<AbortController | null>(null);

  const previousImageRef = useRef<{
    thumbnail: string;
    candidates: string[];
  } | null>(null);

  const selectedVideoFile = selectedVideo?.file;

  useEffect(() => {
    if (!selectedVideoFile) {
      setVideoPreviewUrl("");
      return;
    }

    const objectUrl =
      URL.createObjectURL(selectedVideoFile);

    setVideoPreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedVideoFile]);

  useEffect(() => {
    return () => {
      videoTaskRef.current?.abort();
      videoTaskRef.current = null;
    };
  }, []);

  function cancelVideoTask() {
    videoTaskRef.current?.abort();
    videoTaskRef.current = null;
    setVideoProcessing(false);
  }

  function resetVideoSelection(
    restorePrevious = false
  ) {
    cancelVideoTask();
    setTrimSource(null);

    if (restorePrevious && previousImageRef.current) {
      setThumbnailUrl(
        previousImageRef.current.thumbnail
      );
      setCandidates(
        previousImageRef.current.candidates
      );
    }

    previousImageRef.current = null;
    setSelectedVideo(null);
    setVideoDisplayMode("video");
    setVideoError(null);
  }

  async function prepareVideo(
    file: File,
    options: {
      fromTrim?: boolean;
      preserveDisplayMode?: boolean;
    } = {}
  ) {
    if (busy || videoTaskRef.current) return;

    const controller = new AbortController();

    videoTaskRef.current = controller;
    setVideoProcessing(true);
    setVideoError(null);

    try {
      // 再生成時はプレビューが画面から
      // 外れるまで待つ。
      if (selectedVideo) {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve());
          });
        });
      }

      if (controller.signal.aborted) return;

      if (
        !options.fromTrim &&
        selectedVideo?.file !== file
      ) {
        const info =
          await readVideoTrimMetadata(
            file,
            controller.signal
          );

        if (
          controller.signal.aborted ||
          videoTaskRef.current !== controller
        ) {
          return;
        }

        if (
          file.size > MAX_VIDEO_SIZE ||
          info.duration > MAX_VIDEO_DURATION
        ) {
          setTrimSource(file);
          return;
        }
      }

      const preparedFile =
        selectedVideo?.file === file
          ? file
          : await copyVideoFile(file);

      if (
        controller.signal.aborted ||
        videoTaskRef.current !== controller
      ) {
        return;
      }

      const result =
        await createVideoThumbnailCandidates(
          preparedFile,
          controller.signal,
          selectedVideo &&
          selectedVideo.file === preparedFile
            ? selectedVideo.positions
            : []
        );

      if (
        controller.signal.aborted ||
        videoTaskRef.current !== controller
      ) {
        return;
      }

      if (!selectedVideo) {
        previousImageRef.current = {
          thumbnail: thumbnailUrl,
          candidates,
        };
      }

      if (
        selectedVideo?.file !== file &&
        !options.preserveDisplayMode
      ) {
        setVideoDisplayMode("video");
      }

      setSelectedVideo({
        ...result,
        file: preparedFile,
        selectedIndex: 0,
      });

      setCandidates(result.candidates);
      setThumbnailUrl(result.candidates[0] ?? "");
      setPreviewReady(true);
    } catch (error) {
      if (
        !controller.signal.aborted &&
        videoTaskRef.current === controller
      ) {
        setVideoError(
          error instanceof Error
            ? error.message
            : "動画の処理に失敗しました。"
        );
      }
    } finally {
      if (videoTaskRef.current === controller) {
        videoTaskRef.current = null;
        setVideoProcessing(false);
      }
    }
  }

  function clearInput() {
  resetVideoSelection();
  setUrl("");
  setTitle("");
  setThumbnailUrl("");
  setCandidates([]);
  setPreviewReady(false);
  setMessage(null);
  setError(null);
  setManualMode(false);
  setDuplicateNotice(null);
  }
  function clearTitle() {
  setTitle("");
  }
  function changeUrl(value: string) {
  resetVideoSelection();
  setUrl(value);
  setTitle("");
  setThumbnailUrl("");
  setCandidates([]);
  setPreviewReady(false);
  setMessage(null);
  setError(null);
  setManualMode(false);
  setDuplicateNotice(null);
  }

async function uploadThumbnail(
  e: React.ChangeEvent<HTMLInputElement>
) {
  const file = e.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    setError("画像ファイルを選択してください。");
    return;
  }

  setError(null);

  // GIFはアニメーションを維持するため変換せず保存する
  if (file.type === "image/gif") {
    const maxGifSize = 20 * 1024 * 1024;

    if (file.size > maxGifSize) {
      setError("GIF画像は20MB以下のファイルを選択してください。");
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      if (typeof reader.result !== "string") {
        setError("GIF画像の読み込みに失敗しました。");
        return;
      }

      setThumbnailUrl(reader.result);
      setPreviewReady(true);
    };

    reader.onerror = () => {
      setError("GIF画像の読み込みに失敗しました。");
    };

    reader.readAsDataURL(file);
    return;
  }

  try {
    const imageUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      const maxSize = 1200;

      let width = img.width;
      let height = img.height;

      if (width > maxSize || height > maxSize) {
        const scale = Math.min(
          maxSize / width,
          maxSize / height
        );

        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");

      if (!ctx) {
        URL.revokeObjectURL(imageUrl);
        setError("画像の処理に失敗しました。");
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL(
        "image/jpeg",
        0.82
      );

      setThumbnailUrl(dataUrl);
      setPreviewReady(true);

      URL.revokeObjectURL(imageUrl);
    };

    img.onerror = () => {
      URL.revokeObjectURL(imageUrl);
      setError("画像を読み込めませんでした。");
    };

    img.src = imageUrl;
  } catch {
    setError("画像の読み込みに失敗しました。");
  }
}
  
async function fetchMetadata() {
  if (videoTaskRef.current) return;
  resetVideoSelection(true);
  
  if (!url.trim()) {
    setError("URLを入力してください。");
    return;
  }

  const alreadyRegistered = await hasClientLinkByUrl(url.trim());

setDuplicateNotice(
  alreadyRegistered
    ? "※既に登録されているURLです。新規カードとして登録されます"
    : null
);
  
setBusy(true);
setError(null);
setMessage(null);
setMetadataNotice([]);

  try {
    const res = await fetch("/api/scan-images", {
    method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ url }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(
        data.error || "ページ情報の取得に失敗しました。"
      );
    }

const nextTitle = data.title || "";
const nextThumbnailUrl = data.thumbnailUrl || "";
const nextCandidates = data.images || [];

setUrl(data.url || url);
if (nextTitle.trim()) {
  setTitle(nextTitle);
}
setThumbnailUrl(nextThumbnailUrl);
setCandidates(nextCandidates);

const notices: string[] = [];

if (!nextTitle.trim()) {
  notices.push(
    initialTitle.trim()
      ? "ページからタイトルを取得できなかったため、共有機能で取得したタイトルを入力しました"
      : "タイトルを取得できませんでした"
  );
}

if (
  !nextThumbnailUrl &&
  nextCandidates.length === 0
) {
  notices.push("サムネイルを取得できませんでした");
}

setMetadataNotice(notices);
setPreviewReady(true);
} catch (e) {
  const message =
    e instanceof Error
      ? e.message
      : "ページ情報の取得に失敗しました。";

  const isNetworkError =
    message === "fetch failed" ||
    message.includes("ENOTFOUND") ||
    message.includes("ECONNREFUSED") ||
    message.includes("ETIMEDOUT");

  setError(
  isNetworkError
    ? "ページ情報を取得できませんでした。URLを確認してください。"
    : message
);

if (!title.trim()) {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, "");
    setTitle(hostname);
  } catch {
    setTitle(url);
  }
}

setManualMode(true);
} finally {
  setBusy(false);
}
}
  useEffect(() => {
  if (!initialUrl || autoFetchStarted.current) {
    return;
  }

  autoFetchStarted.current = true;
  void fetchMetadata();
}, [initialUrl]);
  
async function submit(e: FormEvent) {
  e.preventDefault();

  if (busy || videoTaskRef.current || trimSource) {
    return;
  }
setBusy(true);
setError(null);
setMessage(null);
setMetadataNotice([]);

try {
// 登録直前はページ取得を行わず、Web Riskだけを確認する。
// ページ側が403などでメタデータ取得を拒否していても、
// Web Riskで安全なら登録できるようにする。
const safetyRes = await fetch("/api/check-urls", {
  method: "POST",
  headers: {
    "content-type": "application/json",
  },
  body: JSON.stringify({ urls: [url] }),
});

const safetyData = await safetyRes.json();

if (!safetyRes.ok) {
  throw new Error(
    safetyData.error || "URLの安全性を確認できません。"
  );
}

const safetyResult = safetyData.results?.[0];

if (!safetyResult?.safe) {
  throw new Error(
    "安全でない可能性があるURLのため登録できません。"
  );
}

  let finalGenre = genre;
  const name = newGenre.trim();

  if (showGenreAdd && name) {
    await insertClientGenre(name);
    finalGenre = name;
  }

// 画像保存中なら完了を待ってからカードを登録する。
// 画像保存に失敗してもURL登録は続行する。
const pendingDownload = pendingDownloadRef.current;

if (pendingDownload) {
  await pendingDownload;
}

const reservedId =
  preDownloadRef.current?.url === url
    ? preDownloadRef.current.id
    : undefined;

const insertedId = await insertClientLink({
  reservedId,
  url,
  title,
  thumbnailUrl,
  imageFit,
  videoFile: selectedVideo?.file,
  displayMode: selectedVideo
    ? videoDisplayMode
    : undefined,
  genre: finalGenre,
  showInAll: showInAll ? 1 : 0,
  showInGenre: showInGenre ? 1 : 0,
});

const downloaded = preDownloadRef.current;

if (
  downloaded?.url === url &&
  downloaded.id === insertedId
) {
  const savedFileName =
    downloaded.savedFiles.get(thumbnailUrl);

  if (savedFileName) {
    try {
      await saveThumbnailHistory(
        insertedId,
        savedFileName
      );
    } catch (error) {
      console.error(
        "画像保存履歴の記録に失敗しました:",
        error
      );
    }
  }
}

// 手動保存済みの画像は自動保存で重複させない。
const alreadySaved =
  downloaded?.url === url &&
  downloaded.id === insertedId &&
  downloaded.savedFiles.has(thumbnailUrl);

// 設定がONの場合のみ自動保存する。
const autoDownloadEnabled =
  localStorage.getItem(
    "randomLinkAutoThumbnailDownload"
  ) === "true";

if (
  autoDownloadEnabled &&
  thumbnailUrl.trim() &&
  !alreadySaved
) {
  try {
    const folder = await getDownloadFolder();

    if (folder) {
      const candidateNumber = selectedVideo
    ? selectedVideo.selectedIndex + 1
    : Math.max(
        1,
        candidates.findIndex(
          (src) => src === thumbnailUrl
        ) + 1
      );

      const result = await downloadThumbnail(
        getDisplayImageUrl(thumbnailUrl),
        title || "thumbnail",
        insertedId,
        candidateNumber
      );

      if (result.ok && result.saveMethod === "folder") {
        try {
          await saveThumbnailHistory(
            insertedId,
            result.fileName
          );

          showToast(
            "success",
            "サムネイルを自動保存しました"
          );
        } catch (error) {
          console.error(
            "自動保存履歴の記録に失敗しました:",
            error
          );
        }
      } else {
        console.warn(
          "サムネイルの自動保存に失敗しました:",
          result.ok
            ? "フォルダに保存されませんでした"
            : result.error
        );
      }
    } else {
      console.info(
        "保存先フォルダが未設定のため自動保存をスキップしました。"
      );
    }
  } catch (error) {
    console.error(
      "サムネイルの自動保存でエラーが発生しました:",
      error
    );
  }
}

preDownloadRef.current = null;

setMessage(`「${title}」を${finalGenre}に追加しました。`);

router.push(`/?genre=${encodeURIComponent(finalGenre)}`);
     
} catch (e) {
  const message =
    e instanceof Error
      ? e.message
      : "ページ情報の取得に失敗しました。";

  const isNetworkError =
    message === "fetch failed" ||
    message.includes("ENOTFOUND") ||
    message.includes("ECONNREFUSED") ||
    message.includes("ETIMEDOUT");

  setError(
    isNetworkError
      ? "ページ情報を取得できませんでした。URLを確認してください。"
      : message
  );

} finally {
  setBusy(false);
}  
}
  return (
    <form className="panel form" onSubmit={submit}>
      <label>
        登録するURL

        <div style={{ display: "flex", gap: 8 }}>
  <input
    type="url"
    required
    placeholder="https://example.com/..."
    value={url}
    onChange={(e) => changeUrl(e.target.value)}
    style={{ flex: 1 }}
  />

  {url && (
    <button
      type="button"
      className="btn"
      onClick={clearInput}
      aria-label="入力を削除"
    >
      ×
    </button>
  )}
</div>
        
      </label>

<button
  type="button"
  className={`btn ${previewReady ? "" : "primary"}`}
  disabled={busy || videoProcessing}
  onClick={fetchMetadata}
>
  {busy ? "情報を取得中..." : "情報を取得"}
</button>

{metadataNotice.map((notice) => (
  <div className="notice" key={notice}>
    {notice}
  </div>
))}

{duplicateNotice && (
  <div className="small" style={{ marginTop: 8 }}>
    {duplicateNotice}
  </div>
)}
      
{error && !previewReady && (
  <div className="error">
    <div>{error}</div>

    {error !== "安全でない可能性があるURLのため登録できません。" && (
      <div style={{ marginTop: 8 }}>
        画像取得に失敗しました。URLのみ登録しますか？
        <br />
        もしくは、端末から画像を選択して下さい。
      </div>
    )}
  </div>
)}
      
{(previewReady || manualMode) && (
  <div className="panel" style={{ marginTop: 20 }}>

<label>
  タイトル

  <div style={{ display: "flex", gap: 8 }}>
    <input
      type="text"
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      style={{ flex: 1 }}
    />

    {title && (
      <button
        type="button"
        className="btn"
        onClick={clearTitle}
        aria-label="タイトルを削除"
      >
        ×
      </button>
    )}
  </div>
</label>
  

{thumbnailUrl && (
  <div style={{ marginTop: 16 }}>
    <div className="small">
      {selectedVideo
        ? videoDisplayMode === "video"
          ? "動画プレビュー"
          : "選択したサムネイル"
        : "取得したサムネイル"}
    </div>

    <div
      style={{
        position: "relative",
        width: "100%",
        height: 240,
        overflow: "hidden",
        background: "#eee",
        marginTop: 8,
      }}
    >
      {selectedVideo &&
      videoDisplayMode === "video" &&
      videoPreviewUrl &&
      !videoProcessing &&
      !trimSource ? (
        <video
          src={videoPreviewUrl}
          autoPlay
          muted
          loop
          playsInline
          onError={() => {
            setVideoDisplayMode("image");
            setVideoError(
              "動画プレビューを再生できませんでした。"
            );
          }}
          style={{
            width: "100%",
            height: "100%",
            objectFit: imageFit,
            display: "block",
          }}
        />
      ) : (
      <img
        src={getDisplayImageUrl(thumbnailUrl)}
        alt=""
        style={{
          width: "100%",
          height: "100%",
          objectFit: imageFit === "contain" ? "contain" : "cover",
          display: "block",
        }}
      />
      )}

      <button
        type="button"
        aria-label="サムネイルをダウンロード"
        title="画像を保存"
onClick={async () => {
  if (downloadRunningRef.current) {
    return;
  }

downloadRunningRef.current = true;

let finishDownload: () => void = () => {};

const pendingDownload = new Promise<void>((resolve) => {
  finishDownload = resolve;
});

pendingDownloadRef.current = pendingDownload;

showToast("loading", "画像を保存中…");

  try {
const candidateNumber = selectedVideo
    ? selectedVideo.selectedIndex + 1
    : Math.max(
        1,
        candidates.findIndex(
          (src) => src === thumbnailUrl
        ) + 1
      );

if (preDownloadRef.current?.url !== url) {
  preDownloadRef.current = {
    url,
    id: await reserveClientLinkId(),
    savedFiles: new Map(),
  };
}

    const result = await downloadThumbnail(
      getDisplayImageUrl(thumbnailUrl),
      title || "thumbnail",
      preDownloadRef.current.id,
      candidateNumber
    );

    if (!result.ok) {
      console.error("画像保存失敗:", result.error);
      showToast("error", "画像を保存できませんでした");
      return;
    }

if (
  result.saveMethod === "folder" &&
  preDownloadRef.current?.url === url
) {
  preDownloadRef.current.savedFiles.set(
    thumbnailUrl,
    result.fileName
  );
}
    if (result.saveMethod === "folder") {
      showToast("success", "画像を保存しました");
    } else {
      showToast("info", "ダウンロードを開始しました");
    }
  } catch (error) {
    console.error("画像保存中のエラー:", error);
    showToast("error", "画像を保存できませんでした");
  } finally {
  downloadRunningRef.current = false;

  if (pendingDownloadRef.current === pendingDownload) {
    pendingDownloadRef.current = null;
  }

  finishDownload();
  }
}}
        style={{
          position: "absolute",
          right: 8,
          bottom: 8,
          width: 36,
          height: 36,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "rgba(0, 0, 0, 0.65)",
          color: "#fff",
          border: "none",
          borderRadius: 6,
          cursor: "pointer",
          fontSize: 22,
          zIndex: 1,
        }}
      >
        <svg
          width="22"
          height="22"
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
<div className="actions" style={{ marginTop: 16 }}>
  <button
    type="submit"
    className="btn primary"
    disabled={busy || videoProcessing}
  >
    URLを登録
  </button>

  {/^[\s]*https?:\/\/\S+[\s]*$/i.test(url) && (
    <a
      className="btn"
      href={url.trim()}
      target="_blank"
      rel="noopener noreferrer"
    >
      元URLを開く
    </a>
  )}
</div>

    {error && <div className="error">{error}</div>}

<div style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%", marginTop: 16 }}>

{!showGenreAdd && (
  <label>
    ジャンル

    <details className="genreSelect">
      <summary>{genre || "選択してください"}</summary>

      <div className="genreSelectList">
        <button
          type="button"
          onClick={(e) => {
            setGenre("New");
            e.currentTarget.closest("details")?.removeAttribute("open");
          }}
        >
          New
        </button>

        {genres
          .filter((g) => g !== "New")
          .map((g) => (
            <button
              key={g}
              type="button"
              onClick={(e) => {
                setGenre(g);
                e.currentTarget.closest("details")?.removeAttribute("open");
              }}
            >
              {g}
            </button>
          ))}
      </div>
    </details>
  </label>
)}

<button
  type="button"
  onClick={() => {
  if (showGenreAdd) {
    setNewGenre("");
  }
  setShowGenreAdd(!showGenreAdd);
}}
>
  {showGenreAdd
    ? "← 既存ジャンルに戻る"
    : "＋ 新規ジャンル"}
</button>

{showGenreAdd && (
  <div>
    <input
      type="text"
      value={newGenre}
      onChange={(e) => setNewGenre(e.target.value)}
      placeholder="ジャンル名"
    />

<div className="small">
  {newGenre.trim()
    ? `ジャンル「${newGenre.trim()}」を新規作成して登録`
    : "ジャンル名を入力してください"}
</div>
  </div>
)}

</div>

<div style={{ display: "grid", gap: 12, marginTop: 16 }}>
  <label
    style={{
      display: "flex",
      alignItems: "center",
      gap: 8,
    }}
  >
    <input
      type="checkbox"
      checked={showInAll}
      onChange={(e) => setShowInAll(e.target.checked)}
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
      checked={showInGenre}
      onChange={(e) => setShowInGenre(e.target.checked)}
    />
    ジャンルタブに表示する
  </label>
</div>

<label style={{ marginTop: 16 }}>
  サムネイルの大きさ:
  <select
    value={imageFit}
    onChange={(e) =>
      setImageFit(e.target.value as "cover" | "contain")
    }
  >
    <option value="contain">全体を表示</option>
    <option value="cover">中心を優先</option>
  </select>
</label>
        
  <label className="btn" style={{ marginTop: 16 }}>
  端末から画像を選択
  <input
    type="file"
    accept="image/*"
    onChange={uploadThumbnail}
    disabled={
      busy ||
      videoProcessing ||
      selectedVideo !== null
    }
    style={{ display: "none" }}
  />
</label>
        

<label
  className="btn"
  style={{ marginTop: 16 }}
>
  端末から動画を選択
  <input
    type="file"
    accept="video/mp4,.mp4"
    disabled={busy || videoProcessing}
    onChange={(e) => {
      const input = e.currentTarget;
      const file = input.files?.[0];

      if (file) {
        void prepareVideo(file).finally(() => {
          if (input.files?.[0] === file) {
            input.value = "";
          }
        });
      }
    }}
    style={{ display: "none" }}
  />
</label>

{trimSource && (
  <VideoTrimDialog
    source={trimSource}
    onCancel={() => {
      setTrimSource(null);
    }}
    onApply={(result) => {
      const preserveDisplayMode =
        selectedVideo?.file === trimSource;

      setTrimSource(null);

      void prepareVideo(
        result.file,
        {
          fromTrim: true,
          preserveDisplayMode,
        }
      );
    }}
  />
)}

{videoProcessing && (
  <div style={{ marginTop: 12 }}>
    <p className="small" role="status">
      動画情報・サムネイルを取得中...
    </p>
    <button
      type="button"
      className="btn"
      onClick={cancelVideoTask}
    >
      処理を中止
    </button>
  </div>
)}

{videoError && (
  <div className="error" role="alert">
    {videoError}
  </div>
)}

{selectedVideo && (
  <div style={{ marginTop: 16 }}>
    <p className="small">
      {selectedVideo.file.name}
      <br />
      {selectedVideo.duration.toFixed(1)}秒
      ／
      {(selectedVideo.file.size / 1024 / 1024).toFixed(2)}MB
      ／
      {selectedVideo.width}×{selectedVideo.height}
    </p>

    <div style={{ display: "grid", gap: 8 }}>
      <label style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}>
        <input
          type="radio"
          name="videoDisplayMode"
          style={{
            width: "auto",
            flexShrink: 0,
            margin: 0,
          }}
          checked={videoDisplayMode === "video"}
          disabled={busy || videoProcessing}
          onChange={() => setVideoDisplayMode("video")}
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
          name="videoDisplayMode"
          style={{
            width: "auto",
            flexShrink: 0,
            margin: 0,
          }}
          checked={videoDisplayMode === "image"}
          disabled={busy || videoProcessing}
          onChange={() => setVideoDisplayMode("image")}
        />
        静止画サムネイル表示
      </label>
    </div>

    <div className="actions">
      <button
        type="button"
        className="btn"
        disabled={busy || videoProcessing}
        onClick={() => {
          setVideoError(null);
          setTrimSource(selectedVideo.file);
        }}
      >
        動画をトリミング
      </button>

      <button
        type="button"
        className="btn danger"
        disabled={busy || videoProcessing}
        onClick={() => resetVideoSelection(true)}
      >
        動画選択を解除
      </button>
    </div>


  </div>
)}

{candidates.length > 0 && (
  <div style={{ marginTop: 20 }}>
    <h2>画像候補</h2>

    {selectedVideo && (
      <p className="small">
        取得位置：
        {selectedVideo.positions
          .map((position) => position.toFixed(1) + "秒")
          .join(" ／ ")}
      </p>
    )}

    <div className="image-grid">
      {candidates.map((src, index) => (
        <button
          key={index}
          type="button"
          className={
            (selectedVideo
              ? selectedVideo.selectedIndex === index
              : thumbnailUrl === src)
            ? "image-choice selected"
            : "image-choice"
          }
          disabled={busy || videoProcessing}
          onClick={() => {
            setThumbnailUrl(src);

            setSelectedVideo((current) =>
              current
                ? {
                    ...current,
                    selectedIndex: index,
                  }
                : current
            );
          }}
        >
          <img
            src={getDisplayImageUrl(src)}
            alt=""
            referrerPolicy="no-referrer"
          />
        </button>
      ))}
    </div>

    {selectedVideo && (
      <div className="actions" style={{ marginTop: 16 }}>
        <button
          type="button"
          className="btn"
          disabled={busy || videoProcessing}
          onClick={() => {
            void prepareVideo(selectedVideo.file);
          }}
        >
          {videoProcessing
            ? "サムネイル候補を再生成中..."
            : "サムネイル候補を再生成"}
        </button>
      </div>
    )}
  </div>
)}
    
  </div>
)}

 {message && <div className="notice">{message}</div>}

    </form>
  );
}
