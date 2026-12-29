"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { LinkRecord } from "@/lib/types";
import { openInBrowser } from "@/lib/open-browser";
import TextThumbnail from "@/components/TextThumbnail";
import VideoThumbnailFrame from "@/components/VideoThumbnailFrame";
type GridSize = 1 | 4 | 9 | "Masonry";

export default function RandomGrid({
  items,
  genre,
}: {
  items: LinkRecord[];
  genre?: string;
}) {
  const router = useRouter();
  const [gridSize, setGridSize] = useState<GridSize>(1);
  const [editMode, setEditMode] = useState(false);
  const [failedThumbnailUrls, setFailedThumbnailUrls] =
  useState<Record<number, string>>({});
  useEffect(() => {
  const saved = sessionStorage.getItem("randomLinkHomeEditMode");

  if (saved === "true") {
    setEditMode(true);
    sessionStorage.removeItem("randomLinkHomeEditMode");
  }
}, []);

  useEffect(() => {
    const saved = localStorage.getItem("randomLinkGridSize");

if (saved === "4") {
  setGridSize(4);
} else if (saved === "9") {
  setGridSize(9);
} else if (saved === "Masonry") {
  setGridSize("Masonry");
} else {
  setGridSize(1);
}
  }, []);

  const changeGridSize = () => {
const next: GridSize =
  gridSize === 1 ? 4 :
  gridSize === 4 ? 9 :
  gridSize === 9 ? "Masonry" :
  1;

    setGridSize(next);
    localStorage.setItem("randomLinkGridSize", String(next));
  };

  const refresh = () => {
    const base = genre
      ? `/?genre=${encodeURIComponent(genre)}`
      : "/";

    const separator = genre ? "&" : "?";

    router.push(`${base}${separator}r=${Date.now()}`);
    router.refresh();
  };

const visibleCount = 30;

const visibleItems = items.slice(0, visibleCount);
const cardColumns = [visibleItems];

  return (
    <>
      <div className="randomStage">
        
{visibleItems.length === 0 ? (
  <div className="emptyCard">
  <div className="panel empty">
  表示できるURLがまだありません。
</div>
</div>
) : (
<section className={`randomGrid grid${gridSize}`}>
  {cardColumns.map((column, columnIndex) => (
    <div
      key={columnIndex}
      className={
        gridSize === "Masonry"
          ? "gridMasonryColumn"
          : undefined
      }
      style={
        gridSize === "Masonry"
          ? undefined
          : { display: "contents" }
      }
    >
      {column.map((item) => (
<a
  key={item.id}
  href={item.url}
  className="gridCard"
onClick={(e) => {
  e.preventDefault();
  if (editMode) {
  sessionStorage.setItem("randomLinkHomeEditMode", "true");

  sessionStorage.setItem(
    "randomLinkHomeCardOrder",
    JSON.stringify({
      genre: genre ?? null,
      ids: items.map((link) => link.id),
    })
  );

  router.push(`/admin/${item.id}?from=home`);
  return;
  }
  if (item.url) {
    openInBrowser(item.url);
    return;
  }

  if (item.media_id != null) {
    router.push(`/media/${item.media_id}`);
  }
}}
>

<VideoThumbnailFrame
  className="gridThumbFrame"
  videoClassName="gridThumb"
  enabled={item.display_mode === "video"}
  mediaId={item.media_id}
  imageFit={item.image_fit}
>
  {item.display_mode !== "text" &&
  item.thumbnail_url &&
  failedThumbnailUrls[item.id] !== item.thumbnail_url ? (
    <img
      className="gridThumb"
      src={item.thumbnail_url}
      alt=""
      loading="lazy"
      decoding="async"
      style={{
        objectFit: item.image_fit === "contain" ? "contain" : "cover",
      }}
      onError={() => {
        setFailedThumbnailUrls((prev) => ({
          ...prev,
          [item.id]: item.thumbnail_url ?? "",
        }));
      }}
    />
  ) : (
<TextThumbnail
  title={item.title}
  textContent={item.text_content}
  textStyle={item.text_style}
  className="gridNoThumb"
/>
  )}
</VideoThumbnailFrame>

                <div className="gridCardBody">
                  
                  <div className="gridTitle">{item.title}</div>
                </div>
              </a>
            ))}
          </div>
        ))}
      </section>
      )}
        </div>
<button
  type="button"
  className={`gridEditButton ${editMode ? "active" : ""}`}
  onClick={() => setEditMode(!editMode)}
  aria-label={editMode ? "編集モードを終了" : "編集モードを開始"}
  title={editMode ? "編集モード終了" : "編集モード"}
>
  <svg
    width="25"
    height="25"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M16 5l3 3" />
    <path d="M9 15l-1 4 4-1L21 9a2.12 2.12 0 0 0-3-3z" />
  </svg>
</button>

<button
  className="gridRefreshButton"
  onClick={refresh}
  aria-label="別のページを表示"
>
  ↻ 別のページ
</button>

<button
  className="gridSwitchButton"
  onClick={changeGridSize}
aria-label={
  gridSize === "Masonry"
    ? "現在互い違い表示。表示形式を変更"
    : `現在${gridSize}分割。表示形式を変更`
}
title={
  gridSize === "Masonry"
    ? "互い違い表示"
    : `${gridSize}分割`
}
>
  <span
    className={`gridSwitchIcon gridSwitchIcon${gridSize}`}
    aria-hidden="true"
  >
{Array.from(
  { length: gridSize === "Masonry" ? 3 : gridSize },
  (_, index) => (
      <span key={index} />
    ))}
  </span>
</button>
    </>
  );
}