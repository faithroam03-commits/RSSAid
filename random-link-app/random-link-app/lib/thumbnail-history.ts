"use client";

import { openDB, type DBSchema } from "idb";

export type SkippedThumbnail = {
  cardId: number;
  thumbnailUrl: string | null;
  skippedAt: string;
};

interface ThumbnailHistoryDB extends DBSchema {
  saved: {
    key: number;
    value: {
      cardId: number;
      savedAt: string;
      filename: string;
    };
  };
  skipped: {
    key: number;
    value: SkippedThumbnail;
  };
}

const DB_NAME = "random-link-thumbnail-history";

function getHistoryDb() {
  return openDB<ThumbnailHistoryDB>(DB_NAME, 2, {
    upgrade(db) {
      if (!db.objectStoreNames.contains("saved")) {
        db.createObjectStore("saved", {
          keyPath: "cardId",
        });
      }

      if (!db.objectStoreNames.contains("skipped")) {
        db.createObjectStore("skipped", {
          keyPath: "cardId",
        });
      }
    },
  });
}

export async function saveThumbnailHistory(
  cardId: number,
  filename: string
): Promise<void> {
  const db = await getHistoryDb();

  try {
    const tx = db.transaction(
      ["saved", "skipped"],
      "readwrite"
    );

    await tx.objectStore("saved").put({
      cardId,
      filename,
      savedAt: new Date().toISOString(),
    });

    await tx.objectStore("skipped").delete(cardId);

    await tx.done;
  } finally {
    db.close();
  }
}

export async function getSavedThumbnailIds():
  Promise<number[]> {
  const db = await getHistoryDb();

  try {
    return await db.getAllKeys("saved");
  } finally {
    db.close();
  }
}

export async function getThumbnailSaveStates() {
  const db = await getHistoryDb();

  try {
    const tx = db.transaction(
      ["saved", "skipped"],
      "readonly"
    );

    const [savedIds, skipped] = await Promise.all([
      tx.objectStore("saved").getAllKeys(),
      tx.objectStore("skipped").getAll(),
    ]);

    await tx.done;

    return {
      savedIds,
      skipped,
    };
  } finally {
    db.close();
  }
}

// 保存済みのカードは保存不要に変更しない。
export async function skipThumbnailSaves(
  targets: {
    cardId: number;
    thumbnailUrl: string | null;
  }[]
): Promise<number[]> {
  const db = await getHistoryDb();

  try {
    const tx = db.transaction(
      ["saved", "skipped"],
      "readwrite"
    );

    const savedStore = tx.objectStore("saved");
    const skippedStore = tx.objectStore("skipped");

    const skippedIds: number[] = [];

    for (const target of targets) {
      const saved = await savedStore.get(target.cardId);

      if (saved) continue;

      await skippedStore.put({
        cardId: target.cardId,
        thumbnailUrl: target.thumbnailUrl,
        skippedAt: new Date().toISOString(),
      });

      skippedIds.push(target.cardId);
    }

    await tx.done;

    return skippedIds;
  } finally {
    db.close();
  }
}

// 保存不要の記録だけを解除する。
export async function clearSkippedThumbnailHistory(
  cardIds: number[]
): Promise<void> {
  const db = await getHistoryDb();

  try {
    const tx = db.transaction("skipped", "readwrite");

    for (const cardId of cardIds) {
      await tx.store.delete(cardId);
    }

    await tx.done;
  } finally {
    db.close();
  }
}

export async function getSavedThumbnailCount():
  Promise<number> {
  const db = await getHistoryDb();

  try {
    return await db.count("saved");
  } finally {
    db.close();
  }
}

// 選択カードの保存済み・保存不要状態を解除する。
export async function clearSelectedThumbnailHistory(
  cardIds: number[]
): Promise<void> {
  const db = await getHistoryDb();

  try {
    const tx = db.transaction(
      ["saved", "skipped"],
      "readwrite"
    );

    for (const cardId of cardIds) {
      await tx.objectStore("saved").delete(cardId);
      await tx.objectStore("skipped").delete(cardId);
    }

    await tx.done;
  } finally {
    db.close();
  }
}

export async function clearAllThumbnailHistory():
  Promise<void> {
  const db = await getHistoryDb();

  try {
    await db.clear("saved");
  } finally {
    db.close();
  }
}
