"use client";

import { openDB, type DBSchema } from "idb";
import type { TextCardStyle } from "@/lib/types";
import { validateVideoFile } from "@/lib/video-thumbnail";
import { clearSkippedThumbnailHistory } from "@/lib/thumbnail-history";
import {
  MAX_VIDEO_SIZE as MAX_BACKUP_VIDEO_SIZE,
  validateVideoMetadata,
} from "@/lib/video-thumbnail";

interface RandomLinkDB extends DBSchema {
  links: {
    key: number;
    value: {
      id: number;
      url: string;
      title: string;
thumbnail_url: string | null;
image_fit: "cover" | "contain";
text_content?: string | null;
display_mode?: "image" | "text" | "video";
text_style?: TextCardStyle | null;
media_id?: number | null;
genre: string;
enabled: number;
show_in_all?: number;
show_in_genre?: number;
created_at: string;
updated_at: string;
    };
indexes: {
  "by-genre": string;
  "by-enabled": number;
  "by-created-at": string;
  "by-genre-created-at": [string, string];
};
  };

  genres: {
    key: number;
    value: {
      id: number;
      name: string;
      sort_order: number;
    };
    indexes: {
      "by-sort-order": number;
    };
  };

  media: {
    key: number;
    value: {
      id: number;
      blob: Blob;
      filename: string;
      mime_type: string;
      created_at: string;
    };
  };
    linkIdSequence: {
    key: string;
    value: {
      key: string;
      nextId: number;
    };
  };
}

function getClientDb() {
  return openDB<RandomLinkDB>(
  "random-link-db",
  4,
  {
    upgrade(db, oldVersion, _newVersion, transaction) {
        if (oldVersion < 1) {
          const links = db.createObjectStore("links", {
            keyPath: "id",
            autoIncrement: true,
          });

          links.createIndex("by-genre", "genre");
          links.createIndex("by-enabled", "enabled");

          const genres = db.createObjectStore("genres", {
            keyPath: "id",
            autoIncrement: true,
          });

          genres.createIndex("by-sort-order", "sort_order");

          const now = new Date().toISOString();
          const initialId = Date.now();

          genres.add({
            id: initialId,
            name: "New",
            sort_order: 0,
          });

          links.add({
            id: initialId + 1,
            url: "/help",
            title: "Random Linkの使い方",
            thumbnail_url: "/help/random-link-guide.png",
            image_fit: "contain",
            genre: "New",
            enabled: 1,
            created_at: now,
            updated_at: now,
          });
        }

        if (oldVersion < 2) {
          db.createObjectStore("media", {
            keyPath: "id",
            autoIncrement: true,
          });
        }
if (oldVersion < 3) {
  const links = transaction.objectStore("links");

  links.createIndex(
    "by-created-at",
    "created_at"
  );

  links.createIndex(
    "by-genre-created-at",
    ["genre", "created_at"]
  );
}
if (oldVersion < 4) {
  db.createObjectStore("linkIdSequence", {
    keyPath: "key",
  });
}
      },
    }
  );
}

export async function ensureDefaultGenre() {
  const db = await getClientDb();

  const tx = db.transaction("genres", "readwrite");
  const genres = await tx.store.getAll();

  const newGenres = genres
    .filter((item) => item.name === "New")
    .sort(
      (a, b) =>
        a.sort_order - b.sort_order ||
        a.id - b.id
    );

  if (newGenres.length === 0) {
    await tx.store.add({
      id: Date.now(),
      name: "New",
      sort_order: 0,
    });
  } else if (newGenres.length > 1) {
    for (const duplicate of newGenres.slice(1)) {
      await tx.store.delete(duplicate.id);
    }
  }

  await tx.done;
}


export async function getClientGenres(): Promise<string[]> {
  const db = await getClientDb();

  await ensureDefaultGenre();

  const genres = await db.getAll("genres");

  return genres
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    .map((item) => item.name);
}

export async function getClientGenreRecords() {
  const db = await getClientDb();

  await ensureDefaultGenre();

  return db.getAll("genres");
}

export async function addClientLink() {
  const db = await getClientDb();
  const now = new Date().toISOString();

  await db.add("links", {
    id: Date.now(),
    url: "https://example.com/",
    title: "IndexedDBテスト",
    thumbnail_url: null,
    image_fit: "cover",
    genre: "New",
    enabled: 1,
    created_at: now,
    updated_at: now,
  });
}

export async function getClientLinks() {
  const db = await getClientDb();
  return db.getAll("links");
}

export type ClientLinkPageOptions = {
  page: number;
  pageSize?: number;
  genre?: string;
  order?: "newest" | "oldest";
};

export async function getClientLinksPage({
  page,
  pageSize = 50,
  genre,
  order = "newest",
}: ClientLinkPageOptions) {
  const db = await getClientDb();

  const tx = db.transaction("links", "readonly");

  const index = genre
    ? tx.store.index("by-genre-created-at")
    : tx.store.index("by-created-at");

  const range = genre
    ? IDBKeyRange.bound(
        [genre, ""],
        [genre, "\uffff"]
      )
    : undefined;

  const total = await index.count(range);

  const safePage =
    Number.isSafeInteger(page) && page > 0
      ? page
      : 1;

  const safePageSize =
    Number.isSafeInteger(pageSize) && pageSize > 0
      ? Math.min(pageSize, 100)
      : 50;

  const offset = (safePage - 1) * safePageSize;

  const links: Awaited<
    ReturnType<typeof getClientLinks>
  > = [];

  if (offset >= total) {
    await tx.done;
    return { links, total };
  }

  const direction =
    order === "oldest" ? "next" : "prev";

  let cursor = await index.openCursor(
    range,
    direction
  );

  if (cursor && offset > 0) {
    cursor = await cursor.advance(offset);
  }

  while (cursor && links.length < safePageSize) {
    links.push(cursor.value);
    cursor = await cursor.continue();
  }

  await tx.done;

  return {
    links,
    total,
  };
}

export async function reserveClientLinkId(): Promise<number> {
  const db = await getClientDb();

  const tx = db.transaction(
    ["links", "linkIdSequence"],
    "readwrite"
  );

  const linksStore = tx.objectStore("links");
  const sequenceStore = tx.objectStore("linkIdSequence");

  const latest = await linksStore.openCursor(null, "prev");
  const sequence = await sequenceStore.get("links");

  const latestId =
    typeof latest?.primaryKey === "number"
      ? latest.primaryKey
      : 0;

  const id = Math.max(
    Date.now(),
    latestId + 1,
    sequence?.nextId ?? 0
  );

  await sequenceStore.put({
    key: "links",
    nextId: id + 1,
  });

  await tx.done;

  return id;
}

export type ClientLinkInput = {
  url: string;
  title: string;
  reservedId?: number;
  thumbnailUrl?: string | null;
imageFit?: "cover" | "contain";
textContent?: string | null;
displayMode?: "image" | "text" | "video";
textStyle?: TextCardStyle | null;
  mediaId?: number | null;
  videoFile?: File;
  genre?: string;
  showInAll?: number;
  showInGenre?: number;
};

export async function insertClientLink(
  input: ClientLinkInput
) {
  const videoFile = input.videoFile;

  if (videoFile) {
    validateVideoFile(videoFile);

    if (input.mediaId != null) {
      throw new Error(
        "複数のメディアを同時に指定できません。"
      );
    }

    if (!input.thumbnailUrl?.trim()) {
      throw new Error(
        "動画のサムネイルを選択してください。"
      );
    }
  }

  if (input.displayMode === "video" && !videoFile) {
    throw new Error(
      "登録する動画が選択されていません。"
    );
  }

  const finalGenre = input.genre ?? "New";

  await insertClientGenre(finalGenre);

  const db = await getClientDb();
  const now = new Date().toISOString();

  const tx = db.transaction(
    ["links", "linkIdSequence", "media"],
    "readwrite"
  );

  // トランザクション失敗時の未処理拒否を防止する。
  void tx.done.catch(() => {});

  try {
    const linksStore = tx.objectStore("links");
    const sequenceStore =
      tx.objectStore("linkIdSequence");

    const latest =
      await linksStore.openKeyCursor(null, "prev");

    const sequence = await sequenceStore.get("links");

    const latestId =
      typeof latest?.primaryKey === "number"
        ? latest.primaryKey
        : 0;

    let id: number;

    if (input.reservedId !== undefined) {
      if (
        !Number.isSafeInteger(input.reservedId) ||
        input.reservedId <= 0
      ) {
        throw new Error(
          "予約済みカードIDが正しくありません。"
        );
      }

      const existing =
        await linksStore.get(input.reservedId);

      if (existing) {
        throw new Error(
          "予約済みカードIDはすでに使用されています。"
        );
      }

      id = input.reservedId;
    } else {
      id = Math.max(
        Date.now(),
        latestId + 1,
        sequence?.nextId ?? 0
      );
    }

    await sequenceStore.put({
      key: "links",
      nextId: Math.max(
        sequence?.nextId ?? 0,
        latestId + 1,
        id + 1
      ),
    });

    let mediaId = input.mediaId ?? null;

    if (videoFile) {
      const mediaStore = tx.objectStore("media");

      const latestMedia =
        await mediaStore.openKeyCursor(null, "prev");

      const latestMediaId =
        typeof latestMedia?.primaryKey === "number"
          ? latestMedia.primaryKey
          : 0;

      mediaId = Math.max(
        Date.now(),
        latestMediaId + 1
      );

      await mediaStore.add({
        id: mediaId,
        blob: videoFile.slice(
          0,
          videoFile.size,
          "video/mp4"
        ),
        filename: videoFile.name,
        mime_type: "video/mp4",
        created_at: now,
      });
    }

    const showInAll = input.showInAll ?? 1;
    const showInGenre = input.showInGenre ?? 1;

    await linksStore.add({
      id,
      url: input.url,
      title: input.title,
      thumbnail_url: input.thumbnailUrl ?? null,
      image_fit: input.imageFit ?? "contain",
      text_content: input.textContent ?? null,
      display_mode: input.displayMode ?? "image",
      text_style: input.textStyle ?? null,
      media_id: mediaId,
      genre: finalGenre,
      enabled: showInAll || showInGenre ? 1 : 0,
      show_in_all: showInAll,
      show_in_genre: showInGenre,
      created_at: now,
      updated_at: now,
    });

    await tx.done;

    return id;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // 既に中断されている場合。
    }

    await tx.done.catch(() => {});

    throw error;
  } finally {
    db.close();
  }
}

export async function insertClientGenre(name: string) {
  const trimmedName = name.trim();

  if (!trimmedName) {
    throw new Error("ジャンル名を入力してください。");
  }

  const db = await getClientDb();
  const genres = await db.getAll("genres");

  const existing = genres.find(
    (item) => item.name === trimmedName
  );

  if (existing) {
    return existing.name;
  }

  const maxSortOrder = genres.reduce(
    (max, item) => Math.max(max, item.sort_order),
    0
  );

  await db.add("genres", {
    id: Date.now(),
    name: trimmedName,
    sort_order: maxSortOrder + 1,
  });

  return trimmedName;
}

export async function renameClientGenre(
  oldName: string,
  newName: string
) {
  const trimmedName = newName.trim();

  if (!trimmedName) {
    throw new Error("ジャンル名を入力してください。");
  }

  if (oldName === "New") {
    throw new Error("New は名前変更できません。");
  }

  const db = await getClientDb();
  const genres = await db.getAll("genres");

  const target = genres.find(
    (item) => item.name === oldName
  );

  if (!target) {
    throw new Error("変更対象のジャンルが見つかりません。");
  }

  if (genres.some(
    (item) => item.name === trimmedName &&
      item.id !== target.id
  )) {
    throw new Error("同じ名前のジャンルが既に存在します。");
  }

  if (oldName === trimmedName) {
    return trimmedName;
  }

  const links = await db.getAll("links");

  const tx = db.transaction(
    ["genres", "links"],
    "readwrite"
  );

  const genreStore = tx.objectStore("genres");
  const linkStore = tx.objectStore("links");
  const updatedAt = new Date().toISOString();

  await genreStore.put({
    ...target,
    name: trimmedName,
  });

  for (const link of links) {
    if (link.genre === oldName) {
      await linkStore.put({
        ...link,
        genre: trimmedName,
        updated_at: updatedAt,
      });
    }
  }

  await tx.done;

  return trimmedName;
}

export type ClientLinkUpdate = {
  url?: string;
  title?: string;
  thumbnailUrl?: string | null;
  imageFit?: "cover" | "contain";
  textContent?: string | null;
  displayMode?: "image" | "text" | "video";
  textStyle?: TextCardStyle | null;
  videoFile?: File | null;
  genre?: string;
  enabled?: number;
  showInAll?: number;
  showInGenre?: number;
};

export async function updateClientLink(
  id: number,
  input: ClientLinkUpdate
) {
  // undefined: 維持、File: 追加・差し替え、null: 削除
  if (input.videoFile) {
    validateVideoFile(input.videoFile);
  }

  const db = await getClientDb();

  try {
    const tx = db.transaction(
      ["links", "media"],
      "readwrite"
    );

    void tx.done.catch(() => {});

    const linksStore = tx.objectStore("links");
    const mediaStore = tx.objectStore("media");

    try {
      const current = await linksStore.get(id);

      if (!current) {
        throw new Error(
          "更新対象のURLが見つかりません。"
        );
      }

      const updated = {
        ...current,
        url: input.url ?? current.url,
        title: input.title ?? current.title,
        thumbnail_url:
          input.thumbnailUrl !== undefined
            ? input.thumbnailUrl
            : current.thumbnail_url,
        image_fit:
          input.imageFit ?? current.image_fit,
        text_content:
          input.textContent !== undefined
            ? input.textContent
            : current.text_content ?? null,
        display_mode:
          input.displayMode ??
          current.display_mode ??
          "image",
        text_style:
          input.textStyle !== undefined
            ? input.textStyle
            : current.text_style ?? null,
        genre: input.genre ?? current.genre,
        enabled: input.enabled ?? current.enabled,
        show_in_all:
          input.showInAll ??
          (input.enabled !== undefined
            ? input.enabled
            : current.show_in_all),
        show_in_genre:
          input.showInGenre ??
          (input.enabled !== undefined
            ? input.enabled
            : current.show_in_genre),
        updated_at: new Date().toISOString(),
      };

      const oldMediaId = current.media_id ?? null;

      const existingMedia =
        oldMediaId !== null &&
        (
          input.videoFile !== undefined ||
          updated.display_mode === "video" ||
          !updated.url.trim()
        )
          ? await mediaStore.get(oldMediaId)
          : undefined;

      if (
        input.videoFile !== undefined &&
        oldMediaId !== null &&
        existingMedia?.mime_type !== "video/mp4"
      ) {
        throw new Error(
          "既存の画像メディアは動画に差し替えできません。"
        );
      }

      // URL付き動画カードのリンク先を維持する
      if (
        (
          input.videoFile ||
          existingMedia?.mime_type === "video/mp4"
        ) &&
        !updated.url.trim()
      ) {
        throw new Error("元のURLを入力してください。");
      }

      if (input.videoFile) {
        if (!updated.thumbnail_url?.trim()) {
          throw new Error(
            "動画のサムネイルを設定してください。"
          );
        }

        const latest = await mediaStore.openKeyCursor(
          null,
          "prev"
        );

        const mediaId = Math.max(
          Date.now(),
          (latest?.primaryKey ?? 0) + 1
        );

        await mediaStore.add({
          id: mediaId,
          blob: input.videoFile.slice(
            0,
            input.videoFile.size,
            "video/mp4"
          ),
          filename: input.videoFile.name,
          mime_type: "video/mp4",
          created_at: updated.updated_at,
        });

        updated.media_id = mediaId;

      } else if (input.videoFile === null) {
        updated.media_id = null;

        if (updated.display_mode === "video") {
          updated.display_mode = "image";
        }
      }

      if (
        updated.display_mode === "video" &&
        !input.videoFile &&
        existingMedia?.mime_type !== "video/mp4"
      ) {
        throw new Error(
          "表示する動画が登録されていません。"
        );
      }

      await linksStore.put(updated);

      // 差し替え・削除した旧動画を整理する。
      // 他のカードが参照している場合は削除しない。
      if (
        input.videoFile !== undefined &&
        oldMediaId !== null &&
        oldMediaId !== updated.media_id &&
        existingMedia?.mime_type === "video/mp4"
      ) {
        let referenced = false;

        let cursor = await linksStore.openCursor();

        while (cursor) {
          if (cursor.value.media_id === oldMediaId) {
            referenced = true;
            break;
          }

          cursor = await cursor.continue();
        }

        if (!referenced) {
          await mediaStore.delete(oldMediaId);
        }
      }

      await tx.done;

      if (
        updated.thumbnail_url !== current.thumbnail_url
      ) {
        try {
          await clearSkippedThumbnailHistory([id]);
        } catch (error) {
          console.warn(
            "保存不要状態の解除に失敗しました:",
            error
          );
        }
      }

      return updated;

    } catch (error) {
      try {
        tx.abort();
      } catch {}

      await tx.done.catch(() => {});
      throw error;
    }

  } finally {
    db.close();
  }
}

export async function deleteClientLink(id: number) {
  const db = await getClientDb();

  const tx = db.transaction(
    ["links", "media"],
    "readwrite"
  );

  const current = await tx.objectStore("links").get(id);

  if (!current) {
    tx.abort();
    throw new Error("削除対象のURLが見つかりません。");
  }

  await tx.objectStore("links").delete(id);

  if (current.media_id != null) {
    const mediaId = current.media_id;
    let referenced = false;

    // 他のカードが利用しているメディアは削除しない。
    const linksStore = tx.objectStore("links");
    let cursor = await linksStore.openCursor();

    while (cursor) {
      if (cursor.value.media_id === mediaId) {
        referenced = true;
        break;
      }

      cursor = await cursor.continue();
    }

    if (!referenced) {
      await tx.objectStore("media").delete(mediaId);
    }
  }

  await tx.done;

  // 削除済みカードの保存不要記録を残さない。
  try {
    await clearSkippedThumbnailHistory([id]);
  } catch (error) {
    console.warn(
      "削除したカードの保存不要記録の解除に失敗しました:",
      error
    );
  }
}
export async function deleteClientGenre(name: string) {
  const trimmedName = name.trim();

  if (!trimmedName) {
    throw new Error("ジャンル名が指定されていません。");
  }

  if (trimmedName === "New") {
    throw new Error("New は削除できません。");
  }

  const db = await getClientDb();

  const genres = await db.getAll("genres");
  const target = genres.find(
    (item) => item.name === trimmedName
  );

  if (!target) {
    throw new Error("削除対象のジャンルが見つかりません。");
  }

  const links = await db.getAll("links");

  const tx = db.transaction(
    ["links", "genres"],
    "readwrite"
  );

  for (const link of links) {
    if (link.genre === trimmedName) {
      await tx.objectStore("links").put({
        ...link,
        genre: "New",
        updated_at: new Date().toISOString(),
      });
    }
  }

  await tx.objectStore("genres").delete(target.id);

  await tx.done;
}

export async function moveClientGenre(
  name: string,
  direction: "up" | "down"
) {
  if (name === "New") {
    throw new Error("New は移動できません。");
  }

  const db = await getClientDb();
  const genres = await db.getAll("genres");

  const sorted = genres.sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      a.id - b.id
  );

  const index = sorted.findIndex(
    (item) => item.name === name
  );

  if (index === -1) {
    throw new Error("移動対象のジャンルが見つかりません。");
  }

  const targetIndex =
    direction === "up"
      ? index - 1
      : index + 1;

  if (
    targetIndex < 0 ||
    targetIndex >= sorted.length
  ) {
    return;
  }

  const target = sorted[index];
  const other = sorted[targetIndex];

  if (other.name === "New") {
    return;
  }

  const tx = db.transaction(
    "genres",
    "readwrite"
  );

  await tx.store.put({
    ...target,
    sort_order: other.sort_order,
  });

  await tx.store.put({
    ...other,
    sort_order: target.sort_order,
  });

  await tx.done;
}

export async function reorderClientGenres(
  names: string[]
) {
  const db = await getClientDb();
  const genres = await db.getAll("genres");

  const sorted = [...genres].sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      a.id - b.id
  );

  const currentNames = sorted.map(
    (item) => item.name
  );

  if (
    names.length !== currentNames.length ||
    names[0] !== "New" ||
    new Set(names).size !== names.length ||
    names.some((name) => !currentNames.includes(name))
  ) {
    throw new Error("ジャンルの並び順が不正です。");
  }

  const tx = db.transaction("genres", "readwrite");

  for (const [index, name] of names.entries()) {
    const genre = genres.find(
      (item) => item.name === name
    );

    if (!genre) {
      tx.abort();
      throw new Error("ジャンルが見つかりません。");
    }

    await tx.store.put({
      ...genre,
      sort_order: index,
    });
  }

  await tx.done;
}

export async function getClientLink(id: number) {
  const db = await getClientDb();
  return db.get("links", id);
}

export async function getClientLinksByIds(
  ids: number[]
) {
  const db = await getClientDb();

  try {
    const tx = db.transaction("links", "readonly");

    const [links] = await Promise.all([
      Promise.all(
        ids.map((id) => tx.store.get(id))
      ),
      tx.done,
    ]);

    return links.filter(
      (link): link is RandomLinkDB["links"]["value"] =>
        link !== undefined
    );
  } finally {
    db.close();
  }
}

export async function getRandomClientLinks(
  count: number,
  genre?: string
) {
  const db = await getClientDb();

  const allLinks =
    genre && genre !== "ALL"
      ? await db.getAllFromIndex(
          "links",
          "by-genre",
          genre
        )
      : await db.getAll("links");

const filtered = allLinks.filter((item) => {
  if (genre && genre !== "ALL") {
    return (
      item.genre === genre &&
      (item.show_in_genre ?? item.enabled) === 1
    );
  }

  return (item.show_in_all ?? item.enabled) === 1;
});

  for (let i = filtered.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [filtered[i], filtered[j]] = [
      filtered[j],
      filtered[i],
    ];
  }

  return filtered.slice(0, count);
}

export async function hasClientLinkByUrl(url: string) {
  const db = await getClientDb();
  const links = await db.getAll("links");

  return links.some((item) => item.url === url);
}
export type ClientSharedGenreData = {
  version: 1 | 2;
  genreName: string;
  exportedAt?: string;

  links: Array<{
    url: string;
    title: string;
    thumbnail_url: string | null;
    image_fit: "cover" | "contain";
    text_content?: string | null;
    display_mode?: "image" | "text" | "video";
    text_style?: TextCardStyle | null;
    media_id?: number | null;
    show_in_all?: number;
    show_in_genre?: number;
  }>;

  media?: Array<{
    id: number;
    data: string;
    filename: string;
    mime_type: string;
    created_at: string;
  }>;
};
function isSharedVideoMimeType(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (
      /^\s*video\//i.test(value) ||
      /^\s*application\/mp4\s*$/i.test(value)
    )
  );
}

function isSharedVideoDataUrl(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^\s*data:(?:video\/|application\/mp4[;,])/i.test(value)
  );
}

// ジャンル共有では動画本体を受け付けない。
export function assertSharedGenreNoVideo(
  data: ClientSharedGenreData
): void {
  const containsVideoCard = data.links.some(
    (link) =>
      link?.display_mode === "video" ||
      isSharedVideoDataUrl(link?.thumbnail_url)
  );

  const containsVideoMedia =
    Array.isArray(data.media) &&
    data.media.some(
      (item) =>
        isSharedVideoMimeType(item?.mime_type) ||
        isSharedVideoDataUrl(item?.data)
    );

  if (containsVideoCard || containsVideoMedia) {
    throw new Error(
      "共有ジャンルに動画データが含まれています。" +
      "MP4本体はジャンル共有の対象外です。"
    );
  }
}

export async function exportClientGenre(
  genreName: string
): Promise<
  ClientSharedGenreData & {
    omittedVideoCount: number;
  }
> {
  const db = await getClientDb();

  try {
    const links = (
      await db.getAllFromIndex(
        "links",
        "by-genre",
        genreName
      )
    ).sort(
      (a, b) =>
        new Date(b.created_at).getTime() -
        new Date(a.created_at).getTime()
    );

    const mediaIds = [
      ...new Set(
        links
          .map((link) => link.media_id)
          .filter(
            (id): id is number =>
              typeof id === "number"
          )
      ),
    ];

    const media: NonNullable<
      ClientSharedGenreData["media"]
    > = [];

    const videoMediaIds = new Set<number>();

    for (const mediaId of mediaIds) {
      const record = await db.get(
        "media",
        mediaId
      );

      if (!record) {
        throw new Error(
          "メディアID " + mediaId +
          " のデータが見つかりません。"
        );
      }

      // MP4はBase64変換せず共有対象から除外する。
      if (
        isSharedVideoMimeType(record.mime_type) ||
        isSharedVideoMimeType(record.blob.type)
      ) {
        videoMediaIds.add(mediaId);
        continue;
      }

      // 通常画像・GIFは従来どおり書き出す。
      const data = await new Promise<string>(
        (resolve, reject) => {
          const reader = new FileReader();

          reader.onload = () => {
            if (typeof reader.result !== "string") {
              reject(
                new Error(
                  "画像の変換に失敗しました。"
                )
              );
              return;
            }

            resolve(reader.result);
          };

          reader.onerror = () => {
            reject(
              new Error(
                "画像の読み込みに失敗しました。"
              )
            );
          };

          reader.readAsDataURL(record.blob);
        }
      );

      media.push({
        id: record.id,
        data,
        filename: record.filename,
        mime_type: record.mime_type,
        created_at: record.created_at,
      });
    }

    const omittedVideoCount = links.filter(
      (link) =>
        link.display_mode === "video" ||
        (
          link.media_id != null &&
          videoMediaIds.has(link.media_id)
        )
    ).length;

    const data: ClientSharedGenreData = {
      version: 2,
      genreName,
      exportedAt: new Date().toISOString(),

      links: links.map((link) => ({
        url: link.url,
        title: link.title,
        thumbnail_url: link.thumbnail_url,
        image_fit: link.image_fit,
        text_content: link.text_content ?? null,

        // 動画表示は画像表示にする。
        // テキスト表示の設定は維持する。
        display_mode:
          link.display_mode === "text"
            ? "text"
            : "image",

        text_style: link.text_style ?? null,

        // 除外した動画への参照も書き出さない。
        media_id:
          link.media_id != null &&
          videoMediaIds.has(link.media_id)
            ? null
            : link.media_id ?? null,

        show_in_all:
          link.show_in_all ?? link.enabled,

        show_in_genre:
          link.show_in_genre ?? link.enabled,
      })),

      media,
    };

    assertSharedGenreNoVideo(data);

    return {
      ...data,
      omittedVideoCount,
    };

  } finally {
    db.close();
  }
}

async function prepareSharedGenreMedia(
  data: ClientSharedGenreData
) {
  if (data.version !== 2) {
    return [];
  }

  if (!Array.isArray(data.media)) {
    throw new Error(
      "共有ジャンルのメディアデータがありません。"
    );
  }

  const seenIds = new Set<number>();

  const prepared: Array<{
    oldId: number;
    blob: Blob;
    filename: string;
    mimeType: string;
    createdAt: string;
  }> = [];

  for (const item of data.media) {
    if (
      !item ||
      !Number.isSafeInteger(item.id) ||
      seenIds.has(item.id) ||
      typeof item.data !== "string" ||
      !/^data:image\/(?:png|jpeg|gif|webp);base64,/.test(
        item.data
      ) ||
      typeof item.filename !== "string" ||
      !item.filename.trim()
    ) {
      throw new Error(
        "共有ジャンルの画像データが不正です。"
      );
    }

    seenIds.add(item.id);

    const response = await fetch(item.data);
    const blob = await response.blob();

    prepared.push({
      oldId: item.id,
      blob,
      filename: item.filename,
      mimeType: blob.type,
      createdAt:
        typeof item.created_at === "string"
          ? item.created_at
          : new Date().toISOString(),
    });
  }

  return prepared;
}

export async function importClientSharedGenre(
  data: ClientSharedGenreData,
  genreName: string,
  safeUrls: string[],
  excludedIndexes: number[] = [],
  approvedMediaIndexes: number[] = []
) {
  if (
    !data ||
    (data.version !== 1 && data.version !== 2) ||
    !Array.isArray(data.links) ||
    (data.version === 2 && !Array.isArray(data.media))
  ) {
    throw new Error(
      "対応していない共有ジャンルファイルです。"
    );
  }

  assertSharedGenreNoVideo(data);

  const targetGenre = genreName.trim();

  if (!targetGenre) {
    throw new Error(
      "取り込み先ジャンル名を入力してください。"
    );
  }

  const safeUrlSet = new Set(safeUrls);
  const excludedIndexSet = new Set(excludedIndexes);
  const approvedMediaIndexSet = new Set(
  approvedMediaIndexes
);

  // データベースへの書き込み前に画像を変換
  const preparedMedia =
    await prepareSharedGenreMedia(data);

  const mediaByOldId = new Map(
    preparedMedia.map((item) => [item.oldId, item])
  );

  // 取り込み対象のカードを確定
  const selectedLinks = data.links.filter(
    (link, index) => {
      if (
        excludedIndexSet.has(index) ||
        !link ||
        typeof link.url !== "string" ||
        typeof link.title !== "string"
      ) {
        return false;
      }

      const url = link.url.trim();

      if (data.version === 2 && link.media_id != null) {
        if (
          !Number.isSafeInteger(link.media_id) ||
          !mediaByOldId.has(link.media_id)
        ) {
          throw new Error(
            "カードに対応するメディアがありません。"
          );
        }

        // メディアカードは明示的に承認されたものだけ登録
return (
  approvedMediaIndexSet.has(index) &&
  (!url || safeUrlSet.has(url))
);
      }

      return Boolean(url) && safeUrlSet.has(url);
    }
  );

  const db = await getClientDb();

  // ジャンル・カード・メディアを一括保存
  const tx = db.transaction(
    ["links", "genres", "media", "linkIdSequence"],
    "readwrite"
  );

  void tx.done.catch(() => {});

  try {
    const linksStore = tx.objectStore("links");
    const genresStore = tx.objectStore("genres");
    const mediaStore = tx.objectStore("media");
    const sequenceStore =
      tx.objectStore("linkIdSequence");

    const latestLink =
      await linksStore.openKeyCursor(null, "prev");

    const latestMedia =
      await mediaStore.openKeyCursor(null, "prev");

    const existingGenres =
      await genresStore.getAll();

    const sequence =
      await sequenceStore.get("links");

    let nextId = Math.max(
      Date.now(),
      (latestLink?.primaryKey ?? 0) + 1,
      (latestMedia?.primaryKey ?? 0) + 1,
      sequence?.nextId ?? 0,
      existingGenres.reduce(
        (max, item) => Math.max(max, item.id + 1),
        0
      )
    );

    let addedGenre = false;

    if (
      !existingGenres.some(
        (item) => item.name === targetGenre
      )
    ) {
      const maxSortOrder = existingGenres.reduce(
        (max, item) =>
          Math.max(max, item.sort_order),
        0
      );

      await genresStore.add({
        id: nextId++,
        name: targetGenre,
        sort_order: maxSortOrder + 1,
      });

      addedGenre = true;
    }

    // 旧メディアIDと新メディアIDの対応表
    const mediaIdMap = new Map<number, number>();

    for (const link of selectedLinks) {
      if (
        data.version !== 2 ||
        link.media_id == null ||
        mediaIdMap.has(link.media_id)
      ) {
        continue;
      }

      const record = mediaByOldId.get(link.media_id);

      if (!record) {
        throw new Error(
          "メディアデータが見つかりません。"
        );
      }

      const newId = nextId++;

      await mediaStore.add({
        id: newId,
        blob: record.blob,
        filename: record.filename,
        mime_type: record.mimeType,
        created_at: record.createdAt,
      });

      mediaIdMap.set(link.media_id, newId);
    }

const nowMs = Date.now();
const now = new Date(nowMs).toISOString();

for (const [index, link] of selectedLinks.entries()) {
      const showInAll =
        data.version === 2 && link.show_in_all === 0
          ? 0
          : 1;

      const showInGenre =
        data.version === 2 && link.show_in_genre === 0
          ? 0
          : 1;

      await linksStore.add({
        id: nextId++,
        url: link.url.trim(),
        title: link.title,
        thumbnail_url:
          typeof link.thumbnail_url === "string"
            ? link.thumbnail_url
            : null,
        image_fit:
          link.image_fit === "contain"
            ? "contain"
            : "cover",
        text_content:
          typeof link.text_content === "string"
            ? link.text_content
            : null,
        display_mode:
          link.display_mode === "text"
            ? "text"
            : "image",
        text_style: normalizeBackupTextStyle(link.text_style),
        media_id:
          data.version === 2 && link.media_id != null
            ? mediaIdMap.get(link.media_id) ?? null
            : null,
        genre: targetGenre,
        enabled:
          showInAll === 1 || showInGenre === 1
            ? 1
            : 0,
        show_in_all: showInAll,
        show_in_genre: showInGenre,
created_at: new Date(nowMs - index).toISOString(),
updated_at: now,
      });
    }

    await sequenceStore.put({
      key: "links",
      nextId,
    });

    await tx.done;

    return {
      addedLinks: selectedLinks.length,
      addedGenre,
    };
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // 既に中断されている場合
    }

    await tx.done.catch(() => {});
    throw error;
  } finally {
    db.close();
  }
}

export type ClientBackupData = {
  version: 1 | 2 | 3;
  exportedAt?: string;
  textCardSettings?: TextCardStyle;
  links: Array<{
    id: number;
    url: string;
    title: string;
    thumbnail_url: string | null;
    image_fit: "cover" | "contain";
    text_content?: string | null;
    display_mode?: "image" | "text" | "video";
    text_style?: TextCardStyle | null;
    media_id?: number | null;
    genre: string;
    enabled: number;
    show_in_all?: number;
    show_in_genre?: number;
    created_at: string;
    updated_at: string;
  }>;
  genres: Array<{
    id: number;
    name: string;
    sort_order: number;
  }>;
  media?: Array<{
    id: number;
    data: string;
    filename: string;
    mime_type: string;
    created_at: string;
  }>;
};

function normalizeBackupTextStyle(
  value: unknown
): TextCardStyle | null {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const source = value as Record<string, unknown>;
  const result: TextCardStyle = {};

  const backgroundColors = [
    "#eeeeee",
    "#ffffff",
    "#253750",
    "#202124",
    "#f1e4c9",
    "#214f45",
  ];

  const textColors = [
    "#888888",
    "#222222",
    "#ffffff",
    "#ffd700",
  ];

  if (
    typeof source.backgroundColor === "string" &&
    backgroundColors.includes(source.backgroundColor)
  ) {
    result.backgroundColor = source.backgroundColor;
  }

  if (
    typeof source.color === "string" &&
    textColors.includes(source.color)
  ) {
    result.color = source.color;
  }

  if (
    source.fontFamily === "sans-serif" ||
    source.fontFamily === "serif" ||
    source.fontFamily === "monospace"
  ) {
    result.fontFamily = source.fontFamily;
  }

  if (
    source.textAlign === "center" ||
    source.textAlign === "left"
  ) {
    result.textAlign = source.textAlign;
  }

  return result;
}
export async function importClientBackup(data: ClientBackupData) {
  if (
    !data ||
    (
      data.version !== 1 &&
      data.version !== 2 &&
      data.version !== 3
    ) ||
    !Array.isArray(data.links) ||
    !Array.isArray(data.genres) ||
    (data.version !== 1 && !Array.isArray(data.media))
  ) {
    throw new Error("対応していないバックアップファイルです。");
  }

  // IndexedDBトランザクション開始前にメディアを検証・変換する。
  const preparedMedia: Array<{
    oldId: number;
    blob: Blob;
    filename: string;
    mimeType: string;
    createdAt: string;
  }> = [];

  const mediaMimeById = new Map<number, string>();

  if (data.version !== 1) {
    const seenIds = new Set<number>();

    for (const item of data.media ?? []) {
      if (
        !item ||
        !Number.isSafeInteger(item.id) ||
        seenIds.has(item.id) ||
        typeof item.data !== "string" ||
        typeof item.filename !== "string"
      ) {
        throw new Error(
          "バックアップ内のメディアデータが不正です。"
        );
      }

      const isImage =
        /^data:image\/(?:png|jpeg|gif|webp);base64,/.test(
          item.data
        );

      const videoPrefix = "data:video/mp4;base64,";
      const isVideo = item.data.startsWith(videoPrefix);

      if (!isImage && !isVideo) {
        throw new Error(
          "対応していないメディア形式です。"
        );
      }

      if (isVideo) {
        if (
          data.version !== 3 ||
          item.mime_type !== "video/mp4"
        ) {
          throw new Error(
            "バックアップ内の動画形式が不正です。"
          );
        }

        const maxBase64Length =
          Math.ceil(MAX_BACKUP_VIDEO_SIZE / 3) * 4;

        if (
          item.data.length - videoPrefix.length >
          maxBase64Length
        ) {
          throw new Error(
            "20MBを超える動画が含まれています。"
          );
        }
      } else if (item.mime_type === "video/mp4") {
        throw new Error(
          "メディアの種類が一致しません。"
        );
      }

      const response = await fetch(item.data);

      if (!response.ok) {
        throw new Error(
          "メディアの読み込みに失敗しました。"
        );
      }

      const blob = await response.blob();

      if (isVideo) {
        if (blob.type !== "video/mp4") {
          throw new Error(
            "バックアップ内の動画形式が不正です。"
          );
        }

        try {
          await validateVideoMetadata(
            new File(
              [blob],
              item.filename,
              { type: "video/mp4" }
            )
          );
        } catch (error) {
          throw new Error(
            item.filename + "：" +
            (
              error instanceof Error
                ? error.message
                : "動画を検証できませんでした。"
            )
          );
        }
      }

      seenIds.add(item.id);
      mediaMimeById.set(item.id, blob.type);

      preparedMedia.push({
        oldId: item.id,
        blob,
        filename: item.filename,
        mimeType: blob.type,
        createdAt:
          typeof item.created_at === "string"
            ? item.created_at
            : new Date().toISOString(),
      });
    }
  }

  // カードとメディアの対応関係を登録前に確認する。
  for (const link of data.links) {
    if (!link || typeof link !== "object") {
      throw new Error(
        "バックアップ内のカードが不正です。"
      );
    }

    const mediaMime =
      data.version !== 1 && link.media_id != null
        ? mediaMimeById.get(link.media_id)
        : undefined;

    if (
      data.version !== 1 &&
      link.media_id != null &&
      !mediaMime
    ) {
      throw new Error(
        "カードに対応するメディアがありません。"
      );
    }

    if (
      link.display_mode === "video" &&
      mediaMime !== "video/mp4"
    ) {
      throw new Error(
        "動画表示カードに対応するMP4がありません。"
      );
    }

    if (
      mediaMime === "video/mp4" &&
      (
        typeof link.url !== "string" ||
        !link.url.trim() ||
        typeof link.title !== "string"
      )
    ) {
      throw new Error(
        "動画カードのURLまたはタイトルが不正です。"
      );
    }
  }

  const db = await getClientDb();

  const tx = db.transaction(
    ["links", "genres", "media", "linkIdSequence"],
    "readwrite"
  );

  void tx.done.catch(() => {});

  try {
    const linksStore = tx.objectStore("links");
    const genresStore = tx.objectStore("genres");
    const mediaStore = tx.objectStore("media");
    const sequenceStore =
      tx.objectStore("linkIdSequence");

    const latestLink =
      await linksStore.openKeyCursor(null, "prev");

    const latestMedia =
      await mediaStore.openKeyCursor(null, "prev");

    const existingGenres =
      await genresStore.getAll();

    const sequence =
      await sequenceStore.get("links");

    let nextId = Math.max(
      Date.now(),
      (latestLink?.primaryKey ?? 0) + 1,
      (latestMedia?.primaryKey ?? 0) + 1,
      sequence?.nextId ?? 0,
      existingGenres.reduce(
        (max, item) => Math.max(max, item.id + 1),
        0
      )
    );

    const genreNames = new Set(
      existingGenres.map((item) => item.name)
    );

    const maxSortOrder = existingGenres.reduce(
      (max, item) => Math.max(max, item.sort_order),
      0
    );

    let addedGenres = 0;
    let addedLinks = 0;
    let addedMedia = 0;

    for (const genre of [...data.genres].sort(
      (a, b) => a.sort_order - b.sort_order
    )) {
      if (
        typeof genre.name !== "string" ||
        !genre.name.trim() ||
        genreNames.has(genre.name.trim())
      ) {
        continue;
      }

      await genresStore.add({
        id: nextId++,
        name: genre.name.trim(),
        sort_order: maxSortOrder + addedGenres + 1,
      });

      genreNames.add(genre.name.trim());
      addedGenres++;
    }

    if (!genreNames.has("New")) {
      await genresStore.add({
        id: nextId++,
        name: "New",
        sort_order: 0,
      });

      genreNames.add("New");
      addedGenres++;
    }

    // 画像の旧IDと新IDの対応表。
    const mediaIdMap = new Map<number, number>();

    for (const item of preparedMedia) {
      const newId = nextId++;

      await mediaStore.add({
        id: newId,
        blob: item.blob,
        filename: item.filename,
        mime_type: item.mimeType,
        created_at: item.createdAt,
      });

      mediaIdMap.set(item.oldId, newId);
      addedMedia++;
    }

    for (const link of data.links) {
if (
  typeof link.url !== "string" ||
  typeof link.title !== "string" ||
  (!link.url.trim() &&
    !(data.version !== 1 && link.media_id != null))
) {
  continue;
}

      const genre =
        typeof link.genre === "string" &&
        genreNames.has(link.genre)
          ? link.genre
          : "New";

      let mediaId: number | null = null;

      if (data.version !== 1 && link.media_id != null) {
        mediaId = mediaIdMap.get(link.media_id) ?? null;

        if (mediaId === null) {
          throw new Error(
            "カードに対応する画像がバックアップ内にありません。"
          );
        }
      }
      // 旧バックアップはenabledから表示設定を復元
      const showInAll =
        (link.show_in_all ?? link.enabled) === 0
          ? 0
          : 1;

      const showInGenre =
        (link.show_in_genre ?? link.enabled) === 0
          ? 0
          : 1;

      await linksStore.add({
        id: nextId++,
        url: link.url,
        title: link.title,
        thumbnail_url:
          typeof link.thumbnail_url === "string"
            ? link.thumbnail_url
            : null,
        image_fit:
          link.image_fit === "contain"
            ? "contain"
            : "cover",
        text_content:
          typeof link.text_content === "string"
            ? link.text_content
            : null,
        display_mode:
          link.display_mode === "video"
            ? "video"
            : link.display_mode === "text"
              ? "text"
              : "image",
text_style: normalizeBackupTextStyle(link.text_style),
        media_id: mediaId,
        genre,
        enabled:
          showInAll === 1 || showInGenre === 1
            ? 1
            : 0,
        show_in_all: showInAll,
        show_in_genre: showInGenre,
        created_at:
          typeof link.created_at === "string"
            ? link.created_at
            : new Date().toISOString(),
        updated_at:
          typeof link.updated_at === "string"
            ? link.updated_at
            : new Date().toISOString(),
      });

      addedLinks++;
    }

    await sequenceStore.put({
      key: "links",
      nextId,
    });

    await tx.done;

    return {
      addedLinks,
      addedGenres,
      addedMedia,
    };
  } catch (error) {
    try {
      tx.abort();
    } catch {}

    await tx.done.catch(() => {});
    throw error;
  } finally {
    db.close();
  }
}

export type ClientMediaInput = {
  blob: Blob;
  filename: string;
  mimeType: string;
};

export async function insertClientMedia(
  input: ClientMediaInput
) {
  const db = await getClientDb();

  const buffer = await input.blob.arrayBuffer();

  const safeBlob = new Blob([buffer], {
    type: input.mimeType || input.blob.type,
  });

  const id = Date.now();

  await db.add("media", {
    id,
    blob: safeBlob,
    filename: input.filename,
    mime_type: input.mimeType,
    created_at: new Date().toISOString(),
  });

  return id;
}

export async function getClientMedia(id: number) {
  const db = await getClientDb();

  try {
    return await db.get("media", id);
  } finally {
    db.close();
  }
}

export async function deleteClientMedia(id: number) {
  const db = await getClientDb();
  await db.delete("media", id);
}

export async function* exportClientMediaBackup():
  AsyncGenerator<
    NonNullable<ClientBackupData["media"]>[number]
  > {
  const db = await getClientDb();

  try {
    const ids = await db.getAllKeys("media");

    for (const id of ids) {
      const record = await db.get("media", id);

      if (!record) {
        throw new Error(
          "書き出し中にメディアが見つからなくなりました。"
        );
      }

      const data = await new Promise<string>(
        (resolve, reject) => {
          const reader = new FileReader();

          reader.onload = () => {
            if (typeof reader.result !== "string") {
              reject(new Error(
                "メディアの変換に失敗しました。"
              ));
              return;
            }

            resolve(reader.result);
          };

          reader.onerror = () => {
            reject(new Error(
              "メディアの読み込みに失敗しました。"
            ));
          };

          reader.readAsDataURL(record.blob);
        }
      );

      yield {
        id: record.id,
        data,
        filename: record.filename,
        mime_type: record.mime_type,
        created_at: record.created_at,
      };
    }
  } finally {
    db.close();
  }
}
