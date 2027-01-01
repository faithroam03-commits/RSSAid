"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LinkRecord, TextCardStyle } from "@/lib/types";
import {
  deleteClientLink,
  getClientMedia,
  insertClientGenre,
  updateClientLink,
} from "@/lib/client-db";

import { getDisplayImageUrl } from "@/lib/display-image-url";
import VideoThumbnailFrame from "@/components/VideoThumbnailFrame";
import {
  copyVideoFile,
  createVideoThumbnailCandidates,
  MAX_VIDEO_SIZE,
  MAX_VIDEO_DURATION,
  type VideoThumbnailResult,
} from "@/lib/video-thumbnail";

import VideoTrimDialog from "@/components/VideoTrimDialog";
import { readVideoTrimMetadata } from "@/lib/video-trim";
import { downloadThumbnail } from "@/lib/download-thumbnail";
import { useDownloadToast } from "@/components/DownloadToastProvider";

export default function EditLinkForm({
  item,
  genres,
  fromHome = false,
  fromSlideshow = false,
  returnGenre,
}: {
  item: LinkRecord;
  genres: string[];
  fromHome?: boolean;
  fromSlideshow?: boolean;
  returnGenre?: string;
}) {

  const router = useRouter();
  const { showToast } = useDownloadToast();
  const [url, setUrl] = useState(item.url);
  const [title, setTitle] = useState(item.title);
  const [textContent, setTextContent] = useState(
  item.text_content ?? ""
);
  const [displayMode, setDisplayMode] = useState<"image" | "text" | "video">(
  item.display_mode ?? "image"
);
const [useDefaultTextStyle, setUseDefaultTextStyle] = useState(
  item.text_style == null
);
const [textStyle, setTextStyle] = useState<TextCardStyle>(
  item.text_style ?? {}
);
  const [thumbnailUrl, setThumbnailUrl] = useState(item.thumbnail_url || "");
  const [imageFit, setImageFit] = useState<"cover" | "contain">(
  item.image_fit || "cover"
);
  const [genre, setGenre] = useState(item.genre);
  const [showGenreAdd, setShowGenreAdd] = useState(false);
  const [newGenre, setNewGenre] = useState("");
  const [showInAll, setShowInAll] = useState(
  Boolean(item.show_in_all ?? item.enabled)
);

const [showInGenre, setShowInGenre] = useState(
  Boolean(item.show_in_genre ?? item.enabled)
);
  const [candidates, setCandidates] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const downloadRunningRef = useRef(false);

  const [existingVideo, setExistingVideo] =
    useState<File | null>(null);

  const [editTrimSource, setEditTrimSource] =
    useState<File | null>(null);

  const [videoChange, setVideoChange] =
    useState<File | null | undefined>(undefined);

  const [mediaLoading, setMediaLoading] =
    useState(item.media_id != null);

  const [mediaLoadError, setMediaLoadError] =
    useState<string | null>(null);

  const [videoPreparing, setVideoPreparing] =
    useState(false);

  const [videoError, setVideoError] =
    useState<string | null>(null);

  const [videoThumbnailResult, setVideoThumbnailResult] =
    useState<VideoThumbnailResult | null>(null);

  const [videoSelectedIndex, setVideoSelectedIndex] =
    useState<number | null>(null);

  const videoPrepareRef =
    useRef<AbortController | null>(null);

  const activeVideo =
    videoChange === undefined
      ? existingVideo
      : videoChange;

  const canChooseVideo =
    !mediaLoading &&
    (item.media_id == null || existingVideo !== null);

  useEffect(() => {
    let cancelled = false;

    if (item.media_id == null) {
      setMediaLoading(false);
      return;
    }

    async function loadMedia() {
      try {
        const record = await getClientMedia(item.media_id!);

        if (cancelled) return;

        if (!record) {
          setMediaLoadError(
            "登録済みメディアが見つかりませんでした。"
          );
          return;
        }

        if (record.mime_type === "video/mp4") {
          setExistingVideo(
            new File(
              [record.blob],
              record.filename || "video.mp4",
              { type: "video/mp4" }
            )
          );
        }
      } catch {
        if (!cancelled) {
          setMediaLoadError(
            "登録済みメディアを読み込めませんでした。"
          );
        }
      } finally {
        if (!cancelled) {
          setMediaLoading(false);
        }
      }
    }

    void loadMedia();

    return () => {
      cancelled = true;
    };
  }, [item.media_id]);

  useEffect(() => {
    return () => {
      videoPrepareRef.current?.abort();
    };
  }, []);

  function changeThumbnailUrl(value: string) {
    setThumbnailUrl(value);
    setVideoSelectedIndex(null);
  }

  async function prepareEditVideo(
    file: File,
    regenerate = false,
    trimmedFrom?: File
  ) {
    if (
      busy ||
      mediaLoading ||
      videoPrepareRef.current ||
      !canChooseVideo
    ) {
      return;
    }

    const controller = new AbortController();
    videoPrepareRef.current = controller;

    setBusy(true);
    setVideoPreparing(true);
    setError(null);
    setVideoError(null);

    try {
      // 再生中のプレビューを停止してから動画を処理する
      if (activeVideo) {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve());
          });
        });
      }

      if (controller.signal.aborted) return;

      if (!regenerate && !trimmedFrom) {
        const info = await readVideoTrimMetadata(
          file,
          controller.signal
        );

        if (
          controller.signal.aborted ||
          videoPrepareRef.current !== controller
        ) {
          return;
        }

        if (
          file.size > MAX_VIDEO_SIZE ||
          info.duration > MAX_VIDEO_DURATION
        ) {
          setEditTrimSource(file);
          return;
        }
      }

      const source = regenerate
        ? file
        : await copyVideoFile(file);

      if (controller.signal.aborted) return;

      const result =
        await createVideoThumbnailCandidates(
          source,
          controller.signal,
          regenerate
            ? videoThumbnailResult?.positions ?? []
            : []
        );

      if (controller.signal.aborted) return;

      if (!regenerate) {
        setVideoChange(source);

        // 現在の動画を切り直したときは、選択中の表示モードを維持する。
        if (trimmedFrom !== activeVideo) {
          setDisplayMode("video");
        }
      }

      setVideoThumbnailResult(result);
      setCandidates(result.candidates);
      setThumbnailUrl(result.candidates[0]);
      setVideoSelectedIndex(0);

    } catch (error) {
      if (!controller.signal.aborted) {
        const message =
          error instanceof Error
            ? error.message
            : "動画の読み込みに失敗しました。";

        if (regenerate) {
          setVideoError(message);
        } else {
          setError(message);
        }
      }
    } finally {
      if (videoPrepareRef.current === controller) {
        videoPrepareRef.current = null;

        if (!controller.signal.aborted) {
          setBusy(false);
          setVideoPreparing(false);
        }
      }
    }
  }

  function removeSelectedVideo() {
    if (busy || !activeVideo) return;

    if (
      existingVideo &&
      !window.confirm(
        "保存すると登録済みの動画を削除します。カードと静止画は保持されます。"
      )
    ) {
      return;
    }

    setVideoChange(
      existingVideo ? null : undefined
    );

    setDisplayMode((mode) =>
      mode === "video" ? "image" : mode
    );

    setVideoError(null);
    setError(null);
  }

  function restoreRemovedVideo() {
    if (busy || !existingVideo) return;

    setVideoChange(undefined);
    setVideoThumbnailResult(null);
    setCandidates([]);
    changeThumbnailUrl(item.thumbnail_url ?? "");
    setDisplayMode(item.display_mode ?? "image");
    setVideoError(null);
    setError(null);
  }


async function uploadThumbnail(
  e: React.ChangeEvent<HTMLInputElement>
) {
  const input = e.currentTarget;
  const file = input.files?.[0];

  if (
    !file ||
    busy ||
    mediaLoading ||
    videoPrepareRef.current
  ) {
    return;
  }

  setBusy(true);
  setError(null);

  let imageUrl: string | null = null;

  try {
    if (!file.type.startsWith("image/")) {
      throw new Error(
        "画像ファイルを選択してください。"
      );
    }

    // GIFは従来どおり変換せず保存する
    if (file.type === "image/gif") {
      if (file.size > 20 * 1024 * 1024) {
        throw new Error(
          "GIF画像は20MB以下のファイルを選択してください。"
        );
      }

      const dataUrl = await new Promise<string>(
        (resolve, reject) => {
          const reader = new FileReader();

          reader.onload = () => {
            if (typeof reader.result === "string") {
              resolve(reader.result);
            } else {
              reject(new Error(
                "GIF画像の読み込みに失敗しました。"
              ));
            }
          };

          reader.onerror = () => {
            reject(new Error(
              "GIF画像の読み込みに失敗しました。"
            ));
          };

          reader.readAsDataURL(file);
        }
      );

      changeThumbnailUrl(dataUrl);
      return;
    }

    imageUrl = URL.createObjectURL(file);

    const img = await new Promise<HTMLImageElement>(
      (resolve, reject) => {
        const image = new Image();

        image.onload = () => resolve(image);
        image.onerror = () => reject(
          new Error("画像を読み込めませんでした。")
        );

        image.src = imageUrl!;
      }
    );

    const scale = Math.min(
      1,
      1200 / img.width,
      1200 / img.height
    );

    const canvas = document.createElement("canvas");

    canvas.width = Math.max(
      1,
      Math.round(img.width * scale)
    );

    canvas.height = Math.max(
      1,
      Math.round(img.height * scale)
    );

    const ctx = canvas.getContext("2d");

    if (!ctx) {
      throw new Error("画像の処理に失敗しました。");
    }

    ctx.drawImage(
      img,
      0,
      0,
      canvas.width,
      canvas.height
    );

    changeThumbnailUrl(
      canvas.toDataURL("image/jpeg", 0.82)
    );

  } catch (error) {
    setError(
      error instanceof Error
        ? error.message
        : "画像の読み込みに失敗しました。"
    );
  } finally {
    if (imageUrl) {
      URL.revokeObjectURL(imageUrl);
    }

    input.value = "";
    setBusy(false);
  }
}

function getReturnPath() {
if (fromSlideshow) return "/slideshow";

if (!fromHome) {
  const currentParams = new URLSearchParams(
    window.location.search
  );

  const params = new URLSearchParams();

  const genreParam =
    returnGenre || currentParams.get("genre");

  if (genreParam) {
    params.set("genre", genreParam);
  }

  for (const key of [
    "q",
    "sort",
    "status",
    "page",
  ]) {
    const value = currentParams.get(key);

    if (value) {
      params.set(key, value);
    }
  }

  const search = params.toString();

  return search
    ? `/admin?${search}`
    : "/admin";
}

  const savedOrder = sessionStorage.getItem(
    "randomLinkHomeCardOrder"
  );

  if (savedOrder) {
    try {
      const saved = JSON.parse(savedOrder);
      if (typeof saved.genre === "string" && saved.genre) {
        return `/?genre=${encodeURIComponent(saved.genre)}`;
      }
    } catch {
      // 保存情報が不正な場合はALLへ戻る
    }
  }

  return "/";
}

async function removeLink() {
  if (busy) return;

  if (!window.confirm("このカードを削除しますか？")) {
    return;
  }

  setBusy(true);
  setError(null);

  try {
    await deleteClientLink(item.id);
    router.push(getReturnPath());
  } catch (e) {
    setError(
      e instanceof Error
        ? e.message
        : "カードの削除に失敗しました。"
    );
  } finally {
    setBusy(false);
  }
}

async function save(e: FormEvent) {
  e.preventDefault();

  if (busy || mediaLoading || videoPrepareRef.current || editTrimSource) {
    return;
  }

  setBusy(true);
  setMsg(null);
  setError(null);

  try {
    // URLがある場合は保存直前にWeb Riskチェック
    if (url.trim()) {
      const safetyRes = await fetch("/api/check-url", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ url }),
      });

      const safetyData = await safetyRes.json();

      if (!safetyRes.ok) {
        throw new Error(
          safetyData.error || "URLの安全性を確認できませんでした。"
        );
      }
    }

    let finalGenre = genre;
    const name = newGenre.trim();

    if (showGenreAdd) {
      if (!name) {
        throw new Error("ジャンル名を入力してください。");
      }

      await insertClientGenre(name);
      finalGenre = name;
    }

await updateClientLink(item.id, {
  url,
  title,
  textContent,
  displayMode,
  videoFile: videoChange,
  textStyle: useDefaultTextStyle ? null : textStyle,
  thumbnailUrl,
  imageFit,
      genre: finalGenre,
      enabled: showInAll || showInGenre ? 1 : 0,
showInAll: showInAll ? 1 : 0,
showInGenre: showInGenre ? 1 : 0,
    });

setMsg("保存しました。");
router.push(getReturnPath());
  } catch (e) {
    setError(
      e instanceof Error ? e.message : "保存に失敗しました。"
    );
  } finally {
    setBusy(false);
  }
}

  async function scanImages() {
    setBusy(true); setMsg(null); setError(null);
    try {
      
      const res = await fetch("/api/scan-images", {
  method: "POST",
  headers: {
    "content-type": "application/json",
  },
  body: JSON.stringify({
    url,
  }),
});
      
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "画像取得に失敗しました。");
      setCandidates(data.images || []);
      setVideoThumbnailResult(null);
      setVideoSelectedIndex(null);
      if (data.title && !title) setTitle(data.title);
    } catch (e) {
      setError(e instanceof Error ? e.message : "画像取得に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="panel form" onSubmit={save}>

<label>
  URL

  <div style={{ display: "flex", gap: 8 }}>
    <input
      type="url"
      required={
        item.media_id == null ||
        existingVideo !== null ||
        activeVideo !== null ||
        item.display_mode === "video"
      }
      value={url}
      onChange={(e) => setUrl(e.target.value)}
      style={{ flex: 1 }}
    />

    {url && (
      <button
        type="button"
        className="btn"
        onClick={() => setUrl("")}
        aria-label="URLを削除"
      >
        ×
      </button>
    )}
  </div>
</label>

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
        onClick={() => setTitle("")}
        aria-label="タイトルを削除"
      >
        ×
      </button>
    )}
  </div>
</label>
        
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
            e.currentTarget
              .closest("details")
              ?.removeAttribute("open");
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
                e.currentTarget
                  .closest("details")
                  ?.removeAttribute("open");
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
  ＋ 新規ジャンル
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
        ? `ジャンル「${newGenre.trim()}」を新規作成して保存`
        : "ジャンル名を入力してください"}
    </div>
  </div>
)}
        
<div style={{ display: "grid", gap: 12 }}>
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

<fieldset
  style={{
    border: "1px solid #cfd4dc",
    borderRadius: 10,
    padding: "12px",
    margin: 0,
  }}
>
  <legend style={{ fontWeight: 700 }}>
    カードの表示
  </legend>

  <div
    style={{
      display: "flex",
      gap: 20,
      flexWrap: "wrap",
    }}
  >
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
      }}
    >
      <input
        type="radio"
        name="card-display-mode"
        checked={displayMode === "image"}
        onChange={() => setDisplayMode("image")}
        disabled={busy}
        style={{ width: "auto", margin: 0 }}
      />
      画像表示
    </label>

    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
      }}
    >
      <input
        type="radio"
        name="card-display-mode"
        checked={displayMode === "text"}
        onChange={() => setDisplayMode("text")}
        disabled={busy}
        style={{ width: "auto", margin: 0 }}
      />
      テキスト表示
    </label>
    {activeVideo && (
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        <input
          type="radio"
          name="card-display-mode"
          checked={displayMode === "video"}
          onChange={() => setDisplayMode("video")}
          disabled={busy || mediaLoading}
          style={{ width: "auto", margin: 0 }}
        />
        動画表示
      </label>
    )}
  </div>

  <div className="small" style={{ marginTop: 8 }}>
    動画を読み込めない場合は静止画を表示します。
    画像もない場合はテキストを表示します。
  </div>
</fieldset>
<div
  style={{
    display: displayMode === "text" ? "block" : "none",
  }}
>
  <label htmlFor="text-content">
    テキスト表示設定
  </label>

  <label
    style={{
      display: "flex",
      alignItems: "center",
      gap: 8,
      marginTop: 12,
      marginBottom: 12,
    }}
  >
    <input
      type="checkbox"
      checked={useDefaultTextStyle}
      onChange={(e) =>
        setUseDefaultTextStyle(e.target.checked)
      }
      style={{
        width: "auto",
        margin: 0,
      }}
    />
    全体の標準設定を使用
  </label>

<div
  style={{
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: 12,
  }}
>

{!useDefaultTextStyle && (
  <div style={{ marginBottom: 12 }}>
    <label>
      背景色
      <select
        value={textStyle.backgroundColor ?? ""}
        onChange={(e) =>
          setTextStyle((prev) => ({
            ...prev,
            backgroundColor: e.target.value || undefined,
          }))
        }
      >
        <option value="">標準設定</option>
        <option value="#eeeeee">ライトグレー</option>
        <option value="#ffffff">ホワイト</option>
        <option value="#253750">ネイビー</option>
        <option value="#202124">ブラック</option>
        <option value="#f1e4c9">クリーム</option>
        <option value="#214f45">グリーン</option>
      </select>
    </label>
  </div>
)}

{!useDefaultTextStyle && (
  <div style={{ marginBottom: 12 }}>
    <label>
      文字色
      <select
        value={textStyle.color ?? ""}
        onChange={(e) =>
          setTextStyle((prev) => ({
            ...prev,
            color: e.target.value || undefined,
          }))
        }
      >
        <option value="">
          標準設定
        </option>
        <option value="#888888">グレー</option>
        <option value="#222222">ブラック</option>
        <option value="#ffffff">ホワイト</option>
        <option value="#ffd700">ゴールド</option>
      </select>
    </label>
  </div>
)}

{!useDefaultTextStyle && (
  <div style={{ marginBottom: 12 }}>
    <label>
      フォント
      <select
        value={textStyle.fontFamily ?? ""}
        onChange={(e) =>
          setTextStyle((prev) => ({
            ...prev,
            fontFamily: (
              e.target.value || undefined
            ) as TextCardStyle["fontFamily"],
          }))
        }
      >
        <option value="">
          標準設定
        </option>
        <option value="sans-serif">
          ゴシック体
        </option>
        <option value="serif">
          明朝体
        </option>
        <option value="monospace">
          等幅フォント
        </option>
      </select>
    </label>
  </div>
)}

{!useDefaultTextStyle && (
  <div style={{ marginBottom: 12 }}>
    <label>
      文字配置
      <select
        value={textStyle.textAlign ?? ""}
        onChange={(e) =>
          setTextStyle((prev) => ({
            ...prev,
            textAlign: (
              e.target.value || undefined
            ) as TextCardStyle["textAlign"],
          }))
        }
      >
        <option value="">
          標準設定
        </option>
        <option value="center">
          中央揃え
        </option>
        <option value="left">
          左揃え
        </option>
      </select>
    </label>
  </div>
)}
</div>

  <div className="small" style={{ marginBottom: 8 }}>
    テキストカードに表示する文字列（改行可能）
  </div>

  <textarea
    id="text-content"
    value={textContent}
    onChange={(e) => setTextContent(e.target.value)}
    rows={4}
    placeholder="未入力の場合は通常のタイトルを表示"
    style={{
      width: "100%",
      boxSizing: "border-box",
      resize: "vertical",
    }}
  />
</div>

{(thumbnailUrl || activeVideo) && (
  <div>
    <div className="small">現在のサムネイル</div>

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
      <VideoThumbnailFrame
        enabled={
          displayMode === "video" &&
          activeVideo !== null &&
          !busy &&
          !videoPreparing &&
          !editTrimSource
        }
        localFile={activeVideo}
        frameStyle={{
          width: "100%",
          height: "100%",
        }}
        imageFit={imageFit}
      >
      {thumbnailUrl && (
      <img
        src={getDisplayImageUrl(thumbnailUrl)}
        alt=""
        referrerPolicy="no-referrer"
        style={{
          width: "100%",
          height: "100%",
          objectFit: imageFit === "contain" ? "contain" : "cover",
          display: "block",
        }}
      />
      )}
      </VideoThumbnailFrame>

      <button
        type="button"
        disabled={busy || !thumbnailUrl}
        aria-label="サムネイルをダウンロード"
        title="画像を保存"
onClick={async () => {
  if (downloadRunningRef.current) {
    return;
  }

  downloadRunningRef.current = true;
  showToast("loading", "画像を保存中…");

  try {
const candidateNumber =
  videoSelectedIndex !== null
    ? videoSelectedIndex + 1
    : Math.max(
        1,
        candidates.findIndex(
          (src) => src === thumbnailUrl
        ) + 1
      );

    const result = await downloadThumbnail(
      getDisplayImageUrl(thumbnailUrl),
      title || "thumbnail",
      item.id,
      candidateNumber
    );

    if (!result.ok) {
      console.error("画像保存失敗:", result.error);
      showToast("error", "画像を保存できませんでした");
      return;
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
<div className="actions">
  <button
    className="btn primary"
    disabled={busy || mediaLoading}
  >
    保存
  </button>

<a
  className="btn"
  href={item.url}
  target="_blank"
  rel="noopener noreferrer"
>
  元URLを開く
</a>
  
  <button
    type="button"
    className="btn"
    onClick={scanImages}
    disabled={busy}
  >
    URLから画像候補を取得
  </button>

  <label className="btn">
    端末から画像を選択
    <input
      type="file"
      accept="image/*"
      onChange={uploadThumbnail}
      disabled={busy || mediaLoading}
      style={{ display: "none" }}
    />
  </label>

  {canChooseVideo && (
    <label className="btn">
      端末から動画を選択
      <input
        type="file"
        accept="video/mp4,.mp4"
        disabled={busy || mediaLoading}
        onChange={async (e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];

          if (file) {
            await prepareEditVideo(file);
          }

          input.value = "";
        }}
        style={{ display: "none" }}
      />
    </label>
  )}

</div>

{editTrimSource && (
  <VideoTrimDialog
    source={editTrimSource}
    onCancel={() => setEditTrimSource(null)}
    onApply={(result) => {
      const original = editTrimSource;
      setEditTrimSource(null);
      void prepareEditVideo(result.file, false, original);
    }}
  />
)}

{mediaLoading && (
  <div className="small">
    メディアを確認中…
  </div>
)}

{mediaLoadError && (
  <div className="error">{mediaLoadError}</div>
)}

{activeVideo && (
  <div style={{ display: "grid", gap: 12 }}>
    <div className="small">
      {activeVideo.name}
      <div>
        {(activeVideo.size / 1024 / 1024).toFixed(2)}MB
        {videoThumbnailResult &&
          (
            " ／ " +
            videoThumbnailResult.duration.toFixed(1) +
            "秒 ／ " +
            videoThumbnailResult.width +
            "×" +
            videoThumbnailResult.height
          )}
      </div>
    </div>

    {videoChange instanceof File && (
      <div className="small">
        新しい動画は保存時に反映されます。
      </div>
    )}

    <div>
      <button
        type="button"
        className="btn"
        disabled={busy || mediaLoading}
        style={{ marginRight: 8, marginBottom: 8 }}
        onClick={() => {
          setVideoError(null);
          setEditTrimSource(activeVideo);
        }}
      >
        動画をトリミング
      </button>

      <button
        type="button"
        className="btn"
        disabled={busy || mediaLoading}
        onClick={() => {
          void prepareEditVideo(activeVideo, true);
        }}
      >
        {videoPreparing
          ? "作成中…"
          : "動画からサムネイル候補作成"}
      </button>

      {videoError && (
        <div className="error">{videoError}</div>
      )}
    </div>

    <div>
      <button
        type="button"
        className="btn danger"
        disabled={busy}
        onClick={removeSelectedVideo}
      >
        動画を削除
      </button>
    </div>
  </div>
)}

{videoChange === null && existingVideo && (
  <div>
    <div className="notice">
      保存時に動画を削除します。
      カードと静止画は保持されます。
    </div>

    <button
      type="button"
      className="btn"
      disabled={busy}
      onClick={restoreRemovedVideo}
    >
      動画削除を取り消す
    </button>
  </div>
)}

{videoPreparing && (
  <div className="small">
    動画からサムネイルを生成中…
  </div>
)}

        {error && <div className="error">{error}</div>}
        
  <label>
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
        
        
      {candidates.length > 0 && (
        <section style={{marginTop:20}}>
          <h2>画像候補</h2>
          <p className="small">画像を押すとサムネイルURL欄へセットします。最後に「保存」を押してください。</p>
          {videoThumbnailResult && (
            <p className="small">
              取得位置：
              {videoThumbnailResult.positions
                .map((position) => position.toFixed(1) + "秒")
                .join(" ／ ")}
            </p>
          )}

          <div className="image-grid">
            {candidates.map((src, index) => (
             <button
                key={index}
                className={
                  (
                    videoThumbnailResult
                      ? videoSelectedIndex === index
                      : thumbnailUrl === src
                  )
                    ? "image-choice selected"
                    : "image-choice"
                }
                type="button"
                disabled={busy}
                onClick={() => {
                  setThumbnailUrl(src);
                  setVideoSelectedIndex(
                    videoThumbnailResult ? index : null
                  );
                }}
              >
                <img src={getDisplayImageUrl(src)} alt="" referrerPolicy="no-referrer" />
              </button>
            ))}
          </div>
        </section>
      )}



        {msg && <div className="notice">{msg}</div>}
      </form>

<div style={{ marginTop: 24, textAlign: "center" }}>
  <button
    type="button"
    className="btn danger"
    onClick={removeLink}
    disabled={busy}
  >
    このカードを削除
  </button>
</div>

    </>
  );
}
