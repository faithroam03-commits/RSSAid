import {
  JSONParser,
  TokenType,
} from "@streamparser/json";

export type BackupVersion = 1 | 2 | 3;

export type BackupStreamKind =
  | "links"
  | "genres"
  | "media";

export type BackupStreamRecord = {
  kind: BackupStreamKind;
  index: number;
  value: Record<string, unknown>;
};

export type BackupStreamProgress = {
  bytesRead: number;
  totalBytes: number;
  linkCount: number;
  genreCount: number;
  mediaCount: number;
};

export type BackupStreamSummary = {
  version: BackupVersion;
  exportedAt?: string;
  textCardSettings?: Record<string, unknown>;
  linkCount: number;
  genreCount: number;
  mediaCount: number;
};

type Options = {
  signal?: AbortSignal;
  onRecord?: (
    record: BackupStreamRecord
  ) => void | Promise<void>;
  onProgress?: (
    progress: BackupStreamProgress
  ) => void;
};

const CHUNK_SIZE = 64 * 1024;

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException(
      "読み込みを中止しました。",
      "AbortError"
    );
  }
}

export async function readBackupStream(
  file: Blob,
  options: Options = {}
): Promise<BackupStreamSummary> {
  const { signal, onRecord, onProgress } = options;

  checkAbort(signal);

  let version: BackupVersion | undefined;
  let exportedAt: string | undefined;
  let textCardSettings:
    | Record<string, unknown>
    | undefined;

  const counts = {
    linkCount: 0,
    genreCount: 0,
    mediaCount: 0,
  };

  const seenKeys = new Set<string>();

  let depth = 0;
  let rootStarted = false;
  let rootClosed = false;
  let currentKey = "";

  let rootState:
    | "key"
    | "colon"
    | "value"
    | "after" = "key";

  const queue: BackupStreamRecord[] = [];

  const parser = new JSONParser({
    paths: [
      "$.exportedAt",
      "$.textCardSettings",
      "$.links.*",
      "$.genres.*",
      "$.media.*",
    ],
    keepStack: false,
    stringBufferSize: CHUNK_SIZE,
  });

  parser.onToken = ({ token, value }) => {
    if (rootClosed) {
      throw new Error(
        "JSONの末尾に不正なデータがあります。"
      );
    }

    if (!rootStarted) {
      if (token !== TokenType.LEFT_BRACE) {
        throw new Error(
          "バックアップ形式が不正です。"
        );
      }

      rootStarted = true;
      depth = 1;
      return;
    }

    if (depth === 1) {
      if (
        rootState === "key" &&
        token === TokenType.STRING &&
        typeof value === "string"
      ) {
        currentKey = value;

        if (seenKeys.has(currentKey)) {
          throw new Error(
            "バックアップ内に重複した項目があります。"
          );
        }

        seenKeys.add(currentKey);

        if (currentKey === "genreName") {
          throw new Error(
            "共有ジャンルファイルです。" +
            "共有ジャンルの取り込みから選択してください。"
          );
        }

        rootState = "colon";
        return;
      }

      if (
        rootState === "colon" &&
        token === TokenType.COLON
      ) {
        rootState = "value";
        return;
      }

      if (rootState === "value") {
        if (
          currentKey === "links" ||
          currentKey === "genres" ||
          currentKey === "media"
        ) {
          if (token !== TokenType.LEFT_BRACKET) {
            throw new Error(
              "バックアップの配列データが不正です。"
            );
          }
        }

        if (currentKey === "version") {
          if (
            token !== TokenType.NUMBER ||
            (value !== 1 &&
              value !== 2 &&
              value !== 3)
          ) {
            throw new Error(
              "対応していないバックアップ形式です。"
            );
          }

          version = value;
        }

        rootState = "after";
      } else if (token === TokenType.COMMA) {
        rootState = "key";
      }
    }

    if (
      token === TokenType.LEFT_BRACE ||
      token === TokenType.LEFT_BRACKET
    ) {
      depth++;
    } else if (
      token === TokenType.RIGHT_BRACE ||
      token === TokenType.RIGHT_BRACKET
    ) {
      depth--;

      if (depth === 0) {
        rootClosed = true;
      }
    }
  };

  parser.onValue = ({ key, value, stack }) => {
    if (stack.length === 1) {
      if (
        key === "exportedAt" &&
        typeof value === "string"
      ) {
        exportedAt = value;
      }

      if (
        key === "textCardSettings" &&
        isRecord(value)
      ) {
        textCardSettings = value;
      }

      return;
    }

    const kind = stack[1]?.key;

    if (
      kind !== "links" &&
      kind !== "genres" &&
      kind !== "media"
    ) {
      return;
    }

    if (
      typeof key !== "number" ||
      !isRecord(value)
    ) {
      throw new Error(
        "バックアップ内の登録データが不正です。"
      );
    }

    if (kind === "links") {
      counts.linkCount++;
    } else if (kind === "genres") {
      counts.genreCount++;
    } else {
      counts.mediaCount++;
    }

    if (onRecord) {
      queue.push({
        kind,
        index: key,
        value,
      });
    }
  };

  const reader = file.stream().getReader();

  let bytesRead = 0;
  let lastReport = 0;

  function report() {
    onProgress?.({
      bytesRead,
      totalBytes: file.size,
      ...counts,
    });
  }

  function cancelReader() {
    void reader.cancel().catch(() => {});
  }

  signal?.addEventListener(
    "abort",
    cancelReader,
    { once: true }
  );

  try {
    report();

    while (true) {
      checkAbort(signal);

      const { value, done } =
        await reader.read();

      checkAbort(signal);

      if (done) break;

      for (
        let offset = 0;
        offset < value.length;
        offset += CHUNK_SIZE
      ) {
        checkAbort(signal);

        const chunk = value.subarray(
          offset,
          offset + CHUNK_SIZE
        );

        if (parser.isEnded) {
          // JSON終了後は空白文字だけ許可する。
          for (const byte of chunk) {
            if (
              byte !== 9 &&
              byte !== 10 &&
              byte !== 13 &&
              byte !== 32
            ) {
              throw new Error(
                "JSONの末尾に不正なデータがあります。"
              );
            }
          }
        } else {
          parser.write(chunk);
        }

        if (onRecord) {
          for (const record of queue) {
            checkAbort(signal);
            await onRecord(record);
          }

          queue.length = 0;
        }

        bytesRead += chunk.length;

        if (Date.now() - lastReport >= 100) {
          report();
          lastReport = Date.now();

          // 画面更新と中断操作を受け付ける。
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
          });
        }
      }
    }

    checkAbort(signal);

    if (!parser.isEnded) {
      parser.end();
    }

    if (
      !rootClosed ||
      version === undefined ||
      !seenKeys.has("links") ||
      !seenKeys.has("genres") ||
      (version !== 1 && !seenKeys.has("media"))
    ) {
      throw new Error(
        "バックアップに必要な項目がありません。"
      );
    }

    report();

    return {
      version,
      exportedAt,
      textCardSettings,
      ...counts,
    };
  } finally {
    queue.length = 0;

    signal?.removeEventListener(
      "abort",
      cancelReader
    );

    try {
      await reader.cancel();
    } catch {
      // 既に終了している場合は処理不要。
    }

    reader.releaseLock();
  }
}
