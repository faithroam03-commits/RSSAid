"use client";

import { openDB, type DBSchema } from "idb";

export type SharedUrlCheck = {
  url: string;
  safe: boolean;
  threatTypes: string[];
};

export type SharedContentCheck = {
  id: number;
  r18: boolean;
  violent: boolean;
  bug: boolean;
  unverifiable: boolean;
};

export type SharedThumbnailCheck = {
  id: number;
  status:
    | "matched"
    | "not_found"
    | "unverifiable"
    | "embedded";
  candidates?: string[];
};

export type SharedImportCheckpoint = {
  fileHash: string;
  createdAt: number;
  urlResults: SharedUrlCheck[];
  contentResults: SharedContentCheck[];
  thumbnailResults: SharedThumbnailCheck[];
};

interface CheckpointDB extends DBSchema {
  checkpoints: {
    key: string;
    value: SharedImportCheckpoint;
  };
}

const DB_NAME = "random-link-shared-import-checkpoints";
const CHECKPOINT_VERSION = 1;
const TTL_MS = 24 * 60 * 60 * 1000;

function openCheckpointDB() {
  return openDB<CheckpointDB>(
    DB_NAME,
    CHECKPOINT_VERSION,
    {
      upgrade(db) {
        if (!db.objectStoreNames.contains("checkpoints")) {
          db.createObjectStore("checkpoints", {
            keyPath: "fileHash",
          });
        }
      },
    }
  );
}

export async function hashSharedImportFile(
  text: string
): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function createSharedImportCheckpoint(
  fileHash: string
): SharedImportCheckpoint {
  return {
    fileHash,
    createdAt: Date.now(),
    urlResults: [],
    contentResults: [],
    thumbnailResults: [],
  };
}

export async function loadSharedImportCheckpoint(
  fileHash: string
): Promise<SharedImportCheckpoint | null> {
  const db = await openCheckpointDB();

  try {
    const checkpoint =
      await db.get("checkpoints", fileHash);

    if (!checkpoint) {
      return null;
    }

    if (
      !Number.isFinite(checkpoint.createdAt) ||
      checkpoint.createdAt > Date.now() ||
      Date.now() - checkpoint.createdAt >= TTL_MS
    ) {
      await db.delete("checkpoints", fileHash);
      return null;
    }

    if (
      !Array.isArray(checkpoint.urlResults) ||
      !Array.isArray(checkpoint.contentResults) ||
      !Array.isArray(checkpoint.thumbnailResults)
    ) {
      await db.delete("checkpoints", fileHash);
      return null;
    }

    return checkpoint;
  } finally {
    db.close();
  }
}

export async function saveSharedImportCheckpoint(
  checkpoint: SharedImportCheckpoint
): Promise<void> {
  const db = await openCheckpointDB();

  try {
    await db.put("checkpoints", checkpoint);
  } finally {
    db.close();
  }
}

export async function clearSharedImportCheckpoint(
  fileHash: string
): Promise<void> {
  const db = await openCheckpointDB();

  try {
    await db.delete("checkpoints", fileHash);
  } finally {
    db.close();
  }
}