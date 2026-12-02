"use client";

import { useState } from "react";
import type { LinkRecord } from "@/lib/types";
import { getDisplayImageUrl } from "@/lib/display-image-url";
import TextThumbnail from "@/components/TextThumbnail";

export default function RandomCard({ item }: { item?: LinkRecord }) {
  const [failedThumbnailUrl, setFailedThumbnailUrl] =
    useState<string | null>(null);

  if (!item) {
    return <div className="panel empty">表示できるURLがまだありません。</div>;
  }

return (
  <section className="hero">
    <article className="card">
      <a
        className="thumb-wrap"
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
      >
{item.display_mode !== "text" &&
item.thumbnail_url &&
failedThumbnailUrl !== item.thumbnail_url ? (
<img
  className="thumb"
  src={getDisplayImageUrl(item.thumbnail_url)}
  alt=""
  referrerPolicy="no-referrer"
  onError={() => {
    setFailedThumbnailUrl(item.thumbnail_url);
  }}
  style={{
    objectFit: item.image_fit === "contain" ? "contain" : "cover",
  }}
/>
        ) : (
<TextThumbnail
  title={item.title}
  textContent={item.text_content}
  textStyle={item.text_style}
  className="no-thumb"
/>
        )}
      </a>

      <div className="card-body">
      <a
  href={item.url}
  target="_blank"
  rel="noopener noreferrer"
  className="cardTitleLink"
>
  <h1 className="card-title">{item.title}</h1>
</a>
      </div>
    </article>
  </section>
);
}
