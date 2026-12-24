
"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import AdminTable from "@/components/AdminTable";
import {
  deleteClientLink,
  getClientGenres,
  getClientLinks,
  getClientLinksPage,
  insertClientGenre,
  updateClientLink,
} from "@/lib/client-db";

import { downloadThumbnail } from "@/lib/download-thumbnail";
import { useDownloadToast } from "@/components/DownloadToastProvider";
import { getDisplayImageUrl } from "@/lib/display-image-url";
import { getWritableDownloadFolder } from "@/lib/download-folder";
import {
  saveThumbnailHistory,
  getThumbnailSaveStates,
  skipThumbnailSaves,
  clearSelectedThumbnailHistory,
} from "@/lib/thumbnail-history";
import { createPortal } from "react-dom";

const BULK_RESULT_STORAGE_KEY =
  "random-link-admin-bulk-result";

type Props = {
  selectedGenre?: string;
  query: string;
  sort: string;
  status: string;
};

export default function AdminClient({
  selectedGenre,
  query,
  sort,
  status,
}: Props) {
  const { showToast } = useDownloadToast();

  const [genres, setGenres] = useState<string[]>([]);
  const [allLinks, setAllLinks] = useState<
    Awaited<ReturnType<typeof getClientLinks>>
  >([]);
  const [loading, setLoading] = useState(true);
const [loadError, setLoadError] = useState("");
const [bulkMode, setBulkMode] = useState(false);
const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
const [bulkGenre, setBulkGenre] = useState("");
const [bulkMessage, setBulkMessage] = useState("");
const [bulkDownloading, setBulkDownloading] = useState(false);
const [bulkDownloadProgress, setBulkDownloadProgress] = useState({
  completed: 0,
  total: 0,
});
const [bulkDownloadSummary, setBulkDownloadSummary] = useState("");
const [bulkDownloadFailures, setBulkDownloadFailures] = useState<
  { id: number; title: string; error: string }[]
>([]);
const bulkDownloadRunning = useRef(false);
const bulkDownloadStopRequested = useRef(false);
const [cancelButtonRightEdge, setCancelButtonRightEdge] =
  useState<number | null>(null);
const [bulkResultLoaded, setBulkResultLoaded] =
  useState(false);

useEffect(() => {
  try {
    const raw = sessionStorage.getItem(
      BULK_RESULT_STORAGE_KEY
    );

    if (raw) {
      const saved = JSON.parse(raw) as {
        summary: string;
        failures: {
          id: number;
          title: string;
          error: string;
        }[];
      };

      if (
        typeof saved.summary === "string" &&
        Array.isArray(saved.failures) &&
        saved.failures.every(
          (item) =>
            item !== null &&
            typeof item === "object" &&
            typeof item.id === "number" &&
            typeof item.title === "string" &&
            typeof item.error === "string"
        )
      ) {
        setBulkDownloadSummary(saved.summary);
        setBulkDownloadFailures(saved.failures);

        // 戻ってきた際に一括操作パネルを開く
        setBulkMode(true);
      }
    }
  } catch (error) {
    console.error(
      "画像保存結果の復元に失敗しました:",
      error
    );
  } finally {
    setBulkResultLoaded(true);
  }
}, []);

useEffect(() => {
  if (!bulkResultLoaded) return;

  try {
    if (
      bulkMode &&
      (bulkDownloadSummary ||
        bulkDownloadFailures.length > 0)
    ) {
      sessionStorage.setItem(
        BULK_RESULT_STORAGE_KEY,
        JSON.stringify({
          summary: bulkDownloadSummary,
          failures: bulkDownloadFailures,
        })
      );
    } else {
      sessionStorage.removeItem(
        BULK_RESULT_STORAGE_KEY
      );
    }
  } catch (error) {
    console.error(
      "画像保存結果の記録に失敗しました:",
      error
    );
  }
}, [
  bulkResultLoaded,
  bulkMode,
  bulkDownloadSummary,
  bulkDownloadFailures,
]);

useEffect(() => {
  setBulkMessage("");
}, [selectedGenre]);

useEffect(() => {
  if (!bulkDownloading) return;

  function updateCancelButtonPosition() {
    const viewport = window.visualViewport;

    const visibleRight =
      (viewport?.offsetLeft ?? 0) +
      (viewport?.width ?? window.innerWidth);

    setCancelButtonRightEdge(
      Math.max(16, visibleRight - 16)
    );
  }

  updateCancelButtonPosition();

  const viewport = window.visualViewport;

  viewport?.addEventListener(
    "resize",
    updateCancelButtonPosition
  );

  viewport?.addEventListener(
    "scroll",
    updateCancelButtonPosition
  );

  window.addEventListener(
    "resize",
    updateCancelButtonPosition
  );

  return () => {
    viewport?.removeEventListener(
      "resize",
      updateCancelButtonPosition
    );

    viewport?.removeEventListener(
      "scroll",
      updateCancelButtonPosition
    );

    window.removeEventListener(
      "resize",
      updateCancelButtonPosition
    );
  };
}, [bulkDownloading]);

  const genreLinks = selectedGenre
    ? allLinks.filter(
        (link) => link.genre === selectedGenre
      )
    : allLinks;

  const filteredLinks = query
    ? genreLinks.filter((link) => {
        const keyword = query.toLowerCase();
      
        return (
          link.title.toLowerCase().includes(keyword) ||
          link.url.toLowerCase().includes(keyword)
        );
      })
    : genreLinks;

  const statusLinks = filteredLinks.filter((link) => {
    if (status === "enabled") {
      return Boolean(link.enabled);
    }

    if (status === "disabled") {
      return !link.enabled;
    }

    return true;
  });

  const links = [...statusLinks].sort((a, b) => {
    if (sort === "oldest") {
      return (
        new Date(a.created_at).getTime() -
        new Date(b.created_at).getTime()
      );
    }

    if (sort === "title") {
      return a.title.localeCompare(
        b.title,
        "ja"
      );
    }

    return (
      new Date(b.created_at).getTime() -
      new Date(a.created_at).getTime()
    );
  });

const PAGE_SIZE = 50;

const [listPage, setListPage] = useState(1);
const [pageTotal, setPageTotal] = useState(0);
const [reloadKey, setReloadKey] = useState(0);
const [loadedRequestKey, setLoadedRequestKey] =
  useState<string | null>(null);

const useIndexedPage =
  !bulkMode &&
  query === "" &&
  status === "all" &&
  (sort === "newest" || sort === "oldest");

const requestedPage = useIndexedPage
  ? listPage
  : 0;
const requestKey = JSON.stringify([
  useIndexedPage,
  requestedPage,
  selectedGenre ?? "",
  query,
  status,
  sort,
]);
const shouldScrollToTop = useRef(false);

function changeListPage(page: number) {
  const params = new URLSearchParams(
    window.location.search
  );

  if (page > 1) {
    params.set("page", String(page));
  } else {
    params.delete("page");
  }

  const search = params.toString();

  window.history.replaceState(
    window.history.state,
    "",
    `/admin${search ? `?${search}` : ""}`
  );

  shouldScrollToTop.current = true;
  setListPage(page);
}

useEffect(() => {
  if (!shouldScrollToTop.current) {
    return;
  }

  shouldScrollToTop.current = false;

  window.scrollTo({
    top: 0,
    behavior: "instant",
  });
}, [listPage]);

const totalCount = useIndexedPage
  ? pageTotal
  : links.length;

const totalPages = Math.max(
  1,
  Math.ceil(totalCount / PAGE_SIZE)
);

const currentPage = Math.min(
  listPage,
  totalPages
);

const pageLinks = useIndexedPage
  ? links.slice(0, PAGE_SIZE)
  : links.slice(
      (currentPage - 1) * PAGE_SIZE,
      currentPage * PAGE_SIZE
    );

useEffect(() => {
  setListPage(1);
}, [selectedGenre, query, status, sort]);

useEffect(() => {
  const pageParam = new URLSearchParams(
    window.location.search
  ).get("page");

  if (pageParam === null) return;

  const savedPage = Number(pageParam);

  if (
    Number.isSafeInteger(savedPage) &&
    savedPage > 0
  ) {
    setListPage(savedPage);
  }
}, []);

useEffect(() => {
  let active = true;

async function load() {
  setLoading(true);
  setLoadError("");

  try {
      const genreItems = await getClientGenres();

      if (useIndexedPage) {
const result = await getClientLinksPage({
  page: requestedPage,
  pageSize: PAGE_SIZE,
  genre: selectedGenre,
  order:
    sort === "oldest"
      ? "oldest"
      : "newest",
});

if (!active) return;

const lastPage = Math.max(
  1,
  Math.ceil(result.total / PAGE_SIZE)
);

if (requestedPage > lastPage) {
  setPageTotal(result.total);
  changeListPage(lastPage);
  return;
}

setAllLinks(result.links);
setPageTotal(result.total);
      } else {
        const linkItems = await getClientLinks();

        if (!active) return;

        setAllLinks(linkItems);
        setPageTotal(linkItems.length);
      }

      setGenres(genreItems);
      setLoadedRequestKey(requestKey);
} catch (error) {
  if (active) {
    console.error(
      "カード一覧の読み込みに失敗しました。",
      error
    );

    setLoadError(
      "カード一覧を読み込めませんでした。" +
      "再読み込みをお試しください。"
    );
  }
} finally {
      if (active) {
        setLoading(false);
      }
    }
  }

  void load();

  return () => {
    active = false;
  };
}, [
  selectedGenre,
  query,
  sort,
  status,
  useIndexedPage,
  requestedPage,
  reloadKey,
  requestKey,
]);

function makeHref(
  genre?: string,
  page?: number
) {
    const search = new URLSearchParams();

    if (genre) {
      search.set("genre", genre);
    }

    if (query) {
      search.set("q", query);
    }

    if (sort !== "newest") {
      search.set("sort", sort);
    }

    if (status !== "all") {
      search.set("status", status);
    }

if (page && page > 1) {
  search.set("page", String(page));
}

    const value = search.toString();

    return value
      ? `/admin?${value}`
      : "/admin";
  }

if (
  loading ||
  (!loadError && loadedRequestKey !== requestKey)
) {
  return (
    <p role="status" className="small">
      カード一覧を読み込んでいます...
    </p>
  );
}

if (loadError) {
  return (
    <div
      role="alert"
      className="panel"
      style={{
        padding: 20,
        marginTop: 20,
      }}
    >
      <p style={{ color: "#b91c1c" }}>
        {loadError}
      </p>

      <button
        type="button"
        className="btn"
        onClick={() =>
          setReloadKey((current) => current + 1)
        }
      >
        再読み込み
      </button>
    </div>
  );
}

async function removeLink(id: number) {
  await deleteClientLink(id);

  setAllLinks((current) =>
    current.filter((item) => item.id !== id)
  );

  if (useIndexedPage) {
    setReloadKey((current) => current + 1);
  }
}

function toggleBulkMode() {
  setBulkMode((current) => {
    if (current) {
      setSelectedIds(new Set());
      setBulkGenre("");
    }

    return !current;
  });
}

function closeBulkMode() {
  setBulkMode(false);
  setSelectedIds(new Set());
  setBulkGenre("");
}

function toggleSelected(id: number) {
  setSelectedIds((current) => {
    const next = new Set(current);

    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }

    return next;
  });
}

function toggleAllVisible() {
  const visibleIds = pageLinks.map((item) => item.id);
  const allSelected =
    visibleIds.length > 0 &&
    visibleIds.every((id) => selectedIds.has(id));

  setSelectedIds((current) => {
    const next = new Set(current);

    if (allSelected) {
      visibleIds.forEach((id) => next.delete(id));
    } else {
      visibleIds.forEach((id) => next.add(id));
    }

    return next;
  });
}

async function getHandledThumbnailIds(
  candidates: readonly {
    id: number;
    thumbnail_url?: string | null;
  }[]
): Promise<Set<number>> {
  const states = await getThumbnailSaveStates();

  const handledIds = new Set(states.savedIds);

  const skippedById = new Map(
    states.skipped.map(
      (item) => [item.cardId, item]
    )
  );

  for (const link of candidates) {
    const skipped = skippedById.get(link.id);

    if (
      skipped &&
      skipped.thumbnailUrl ===
        (link.thumbnail_url ?? null)
    ) {
      handledIds.add(link.id);
    }
  }

  return handledIds;
}

async function selectUnsavedThumbnails() {
  if (bulkDownloading) return;

  try {
    const handledIds =
      await getHandledThumbnailIds(links);

    const startIndex =
      (currentPage - 1) * PAGE_SIZE;

    const unsaved = links
      .map((link, index) => ({
        link,
        page: Math.floor(index / PAGE_SIZE) + 1,
      }))
      .slice(startIndex)
      .filter(({ link }) => !handledIds.has(link.id))
      .slice(0, 100);

    setSelectedIds(
      new Set(unsaved.map(({ link }) => link.id))
    );

    if (unsaved.length === 0) {
      setBulkMessage(
        "現在のページ以降に未保存のカードはありません。"
      );
      return;
    }

    const pageCounts = new Map<number, number>();

    for (const { page } of unsaved) {
      pageCounts.set(
        page,
        (pageCounts.get(page) ?? 0) + 1
      );
    }

    const pageEntries = [...pageCounts.entries()];

    const pageDetails = pageEntries
      .slice(0, 4)
      .map(
        ([page, count]) =>
          `${page}ページ目：${count}件`
      )
      .join("／");

    const remainingPages =
      pageEntries.length > 4
        ? `／ほか${pageEntries.length - 4}ページ`
        : "";

    setBulkMessage(
      `${currentPage}ページ目から未保存カードを` +
        `${unsaved.length}件選択しました。` +
        `（${pageDetails}${remainingPages}）`
    );
  } catch (error) {
    setBulkMessage(
      `保存履歴の取得に失敗しました：${
        error instanceof Error
          ? error.message
          : "不明なエラー"
      }`
    );
  }
}

async function selectCurrentPageUnsavedThumbnails() {
  if (bulkDownloading) return;

  try {
    const handledIds =
      await getHandledThumbnailIds(pageLinks);

    const unsavedIds = pageLinks
      .filter((link) => !handledIds.has(link.id))
      .map((link) => link.id);

    // 現在のページの未保存カードだけを選択する。
    setSelectedIds(new Set(unsavedIds));

    if (unsavedIds.length === 0) {
      setBulkMessage(
        `${currentPage}ページ目に未保存のカードはありません。`
      );
      return;
    }

    setBulkMessage(
      `${currentPage}ページ目の未保存カードを` +
        `${unsavedIds.length}件選択しました。`
    );
  } catch (error) {
    setBulkMessage(
      `保存履歴の取得に失敗しました：${
        error instanceof Error
          ? error.message
          : "不明なエラー"
      }`
    );
  }
}

async function markSelectedFailuresAsSkipped() {
  if (bulkDownloading) return;

  const failedIds = new Set(
    bulkDownloadFailures.map((item) => item.id)
  );

  const targets = allLinks.filter(
    (link) =>
      selectedIds.has(link.id) &&
      failedIds.has(link.id)
  );

  if (targets.length === 0) {
    setBulkMessage(
      "保存不要にする失敗カードを選択してください。"
    );
    return;
  }

  const confirmed = window.confirm(
    targets.length + "件を保存不要にしますか？\n\n" +
    "今後、未保存カードの一括選択から除外します。\n" +
    "カードや画像ファイルは削除されません。"
  );

  if (!confirmed) return;

  try {
    const skippedIds = await skipThumbnailSaves(
      targets.map((link) => ({
        cardId: link.id,
        thumbnailUrl: link.thumbnail_url ?? null,
      }))
    );

    if (skippedIds.length === 0) {
      setBulkMessage(
        "保存不要にできる未保存カードはありません。"
      );
      return;
    }

    const processed = new Set(skippedIds);

    setBulkDownloadFailures((previous) =>
      previous.filter(
        (item) => !processed.has(item.id)
      )
    );

    setSelectedIds((previous) => {
      const next = new Set(previous);

      for (const id of processed) {
        next.delete(id);
      }

      return next;
    });

    setBulkMessage(
      skippedIds.length +
      "件を保存不要として記録しました。"
    );
  } catch (error) {
    setBulkMessage(
      "保存不要の記録に失敗しました：" +
      (
        error instanceof Error
          ? error.message
          : "不明なエラー"
      )
    );
  }
}

async function resetSelectedThumbnailHistory() {
  if (bulkDownloading || selectedIds.size === 0) {
    return;
  }

  try {
    const states = await getThumbnailSaveStates();

    const handledIds = new Set([
      ...states.savedIds,
      ...states.skipped.map((item) => item.cardId),
    ]);

    const targetIds = [...selectedIds].filter(
      (id) => handledIds.has(id)
    );

    if (targetIds.length === 0) {
      setBulkMessage(
        "選択したカードに保存済み・保存不要の記録はありません。"
      );
      return;
    }

    const confirmed = window.confirm(
      `選択したカードのうち、${targetIds.length}件の画像保存状態（保存済み・保存不要）を解除しますか？\n\n` +
      "端末に保存した画像ファイルは削除されません。"
    );

    if (!confirmed) return;

    await clearSelectedThumbnailHistory(targetIds);

    setBulkMessage(
      `${targetIds.length}件の画像保存状態を解除しました。`
    );
  } catch (error) {
    setBulkMessage(
      `画像保存状態の解除に失敗しました：${
        error instanceof Error
          ? error.message
          : "不明なエラー"
      }`
    );
  }
}

async function downloadSelectedImages() {
  if (bulkDownloadRunning.current) {
    return;
  }

  if (selectedIds.size === 0) {
    return;
  }

if (selectedIds.size > 100) {
  alert(
    "画像保存は一度に100件までです。\n" +
    "選択件数を減らしてください。"
  );
  return;
}

  const targets = allLinks.filter((link) =>
    selectedIds.has(link.id)
  );

  if (targets.length === 0) {
    return;
  }

  const confirmed = confirm(
    `選択した${targets.length}件の画像を保存しますか？\n\n` +
    "複数の画像を保存すると、端末のストレージ容量を消費します。\n" +
    "Chromeから複数ダウンロードの許可を求められる場合があります。"
  );

  if (!confirmed) {
    return;
  }

  try {
    await getWritableDownloadFolder();
  } catch (error) {
    alert(
      error instanceof Error
        ? error.message
        : "保存先フォルダを確認できませんでした。"
    );
    return;
  }

  bulkDownloadRunning.current = true;
  bulkDownloadStopRequested.current = false;
  setBulkDownloading(true);

  setBulkDownloadSummary("");
  setBulkDownloadFailures([]);
  setBulkDownloadProgress({
    completed: 0,
    total: targets.length,
  });

let requested = 0;
let folderSaved = 0;
let failed = 0;
  let completed = 0;
  let stopped = false;

  const failedLinks: {
  id: number;
  title: string;
  error: string;
  }[] = [];

  try {
    for (let i = 0; i < targets.length; i++) {
    if (bulkDownloadStopRequested.current) {
    stopped = true;
    break;
    }

  const link = targets[i];

const result = await downloadThumbnail(
  getDisplayImageUrl(link.thumbnail_url),
  link.title,
  link.id,
  undefined,
  selectedGenre || "ALL"
);

if (result.ok) {
  requested++;

  if (result.saveMethod === "folder") {
    folderSaved++;
  }

  try {
    await saveThumbnailHistory(
      link.id,
      `RL_${selectedGenre || "ALL"}_ID${link.id}`
    );
  } catch (error) {
    console.error(
      "画像保存履歴の記録に失敗しました:",
      link.id,
      error
    );
  }
} else {
  failed++;

  failedLinks.push({
    id: link.id,
    title: link.title,
    error: result.error,
  });
}

completed = i + 1;

setBulkDownloadProgress({
  completed: i + 1,
  total: targets.length,
});
    }

if (stopped) {
  const remaining = targets.slice(completed);

  setSelectedIds(
    new Set(remaining.map((link) => link.id))
  );

  setBulkDownloadSummary(
    `保存を中断しました。` +
    `処理済み：${completed}件 / ` +
`フォルダ保存完了：${folderSaved}件 / ` +
`取得成功：${requested}件 / ` +
    `取得失敗：${failed}件 / ` +
    `未処理：${remaining.length}件（自動選択済み）`
  );
} else {
  setBulkDownloadSummary(
`フォルダ保存完了：${folderSaved}件 / ` +
`取得成功：${requested}件 / ` +
    `取得失敗：${failed}件`
  );
}

setBulkDownloadFailures(failedLinks);
if (stopped) {
  showToast("info", "画像保存を中断しました");
} else if (failed > 0) {
  showToast(
    "error",
    `画像保存：${requested}件成功・${failed}件失敗`
  );
} else if (folderSaved === requested) {
  showToast(
    "success",
    `画像を${folderSaved}件保存しました`
  );
} else {
  showToast(
    "info",
    `${requested}件のダウンロードを開始しました`
  );
}
} catch (error) {
  setBulkDownloadSummary(
    "画像保存処理を中断しました：" +
    (error instanceof Error
      ? error.message
      : "不明なエラー")
  );

  showToast(
    "error",
    "画像保存処理でエラーが発生しました"
  );
} finally {
    bulkDownloadRunning.current = false;
    setBulkDownloading(false);
  }
}

async function createBulkGenre() {
  if (bulkDownloading) return;

  const input = window.prompt(
    "新しいジャンル名を入力してください。"
  );

  if (input === null) return;

  const name = input.trim();

  if (!name) {
    alert("ジャンル名を入力してください。");
    return;
  }

  const alreadyExists = genres.includes(name);

  try {
    const genreName = await insertClientGenre(name);

    const updatedGenres = await getClientGenres();

    setGenres(updatedGenres);
    setBulkGenre(genreName);

    setBulkMessage(
      alreadyExists
        ? `既存のジャンル「${genreName}」を選択しました。`
        : `ジャンル「${genreName}」を作成しました。`
    );
  } catch (error) {
    alert(
      `ジャンルの作成に失敗しました：${
        error instanceof Error
          ? error.message
          : "不明なエラー"
      }`
    );
  }
}

async function moveSelectedLinks() {
  if (!bulkGenre || selectedIds.size === 0) {
    return;
  }

  const movedCount = selectedIds.size;
  setBulkMessage("");

  try {
    await Promise.all(
      [...selectedIds].map((id) =>
        updateClientLink(id, { genre: bulkGenre })
      )
    );

    setAllLinks((current) =>
      current.map((item) =>
        selectedIds.has(item.id)
          ? { ...item, genre: bulkGenre }
          : item
      )
    );

    setSelectedIds(new Set());
    setBulkGenre("");
    setBulkMessage(`${movedCount}件のジャンルを変更しました。`);
  } catch {
    setBulkMessage("");
    alert("ジャンル移動に失敗しました。");
  }
}

async function deleteSelectedLinks() {
  if (selectedIds.size === 0) {
    return;
  }

  if (
    !confirm(
      `選択した${selectedIds.size}件を削除しますか？`
    )
  ) {
    return;
  }

  try {
    await Promise.all(
      [...selectedIds].map((id) =>
        deleteClientLink(id)
      )
    );

    setAllLinks((current) =>
      current.filter(
        (item) => !selectedIds.has(item.id)
      )
    );

    setSelectedIds(new Set());
  } catch {
    alert("一括削除に失敗しました。");
  }
}
  
  return (
    <>
      <h1>カードメンテナンス</h1>

      <nav className="genreTabs">
<Link
  href={makeHref()}
  onClick={closeBulkMode}
  className={`genreTab ${
    !selectedGenre ? "active" : ""
  }`}
>
          ALL
        </Link>

        {genres.map((genre) => (
<Link
  key={genre}
  href={makeHref(genre)}
  onClick={closeBulkMode}
  className={`genreTab ${
              selectedGenre === genre
                ? "active"
                : ""
            }`}
          >
            {genre}
          </Link>
        ))}
      </nav>

      <form
        action="/admin"
        method="get"
        className="adminSearch"
      >
        {selectedGenre && (
          <input
            type="hidden"
            name="genre"
            value={selectedGenre}
          />
        )}

        <input
          type="search"
          name="q"
          defaultValue={query}
          placeholder="タイトル・URLを検索"
        />

        <button
          type="submit"
          className="btn"
        >
          検索
        </button>

        {query && (
          <Link
            href={
              selectedGenre
                ? `/admin?genre=${encodeURIComponent(
                    selectedGenre
                  )}`
                : "/admin"
            }
            className="btn"
          >
            解除
          </Link>
        )}
      </form>

      <form
        action="/admin"
        method="get"
        className="adminFilters"
      >
        {selectedGenre && (
          <input
            type="hidden"
            name="genre"
            value={selectedGenre}
          />
        )}

        {query && (
          <input
            type="hidden"
            name="q"
            value={query}
          />
        )}

        <div className="adminFilterItem">
          <label>
            並び順
            <select
              name="sort"
              defaultValue={sort}
            >
              <option value="newest">
                新しい順
              </option>
              <option value="oldest">
                古い順
              </option>
              <option value="title">
                タイトル順
              </option>
            </select>
          </label>
        </div>

        <div className="adminFilterItem">
          <label>
            状態
            <select
              name="status"
              defaultValue={status}
            >
              <option value="all">
                すべて
              </option>
              <option value="enabled">
                有効のみ
              </option>
              <option value="disabled">
                無効のみ
              </option>
            </select>
          </label>
        </div>

        <button
          type="submit"
          className="btn adminFilterApply"
        >
          適用
        </button>
      </form>

<div className="adminBulkHeader">

  <p className="small">
    現在 {totalCount} 件表示対象があります。
  </p>

  <button
    type="button"
    className="btn adminBulkToggle"
    onClick={toggleBulkMode}
  >
    一括操作
  </button>
</div>

{bulkMode && (
  <div className="panel adminBulkPanel">

    {/* カード管理 */}
    <section style={{ marginBottom: 24 }}>
      <h3 style={{ marginTop: 0, marginBottom: 12 }}>
        カード管理
      </h3>

      <div className="adminBulkRow">
        <button
          type="button"
          className="btn"
          onClick={toggleAllVisible}
          disabled={!links.length}
        >
          ☑ すべて選択
        </button>

        <span className="small">
          {selectedIds.size}件選択中
        </span>
      </div>

      <div className="actions" style={{ marginTop: 12 }}>
<div
  style={{
    display: "flex",
    gap: 8,
    alignItems: "stretch",
    width: "100%",
  }}
>
  <select
    value={bulkGenre}
    onChange={(event) =>
      setBulkGenre(event.target.value)
    }
    style={{
      flex: "1 1 0",
      minWidth: 0,
      width: "auto",
    }}
  >
    <option value="">移動先ジャンル</option>

    {genres.map((genre) => (
      <option key={genre} value={genre}>
        {genre}
      </option>
    ))}
  </select>

  <button
    type="button"
    className="btn"
    onClick={createBulkGenre}
    disabled={bulkDownloading}
    style={{
      flexShrink: 0,
      whiteSpace: "nowrap",
      padding: "8px 12px",
    }}
  >
    ＋ 新規
  </button>
</div>
        <button
          type="button"
          className="btn primary primary-when-enabled"
          onClick={moveSelectedLinks}
          disabled={!bulkGenre || selectedIds.size === 0}
        >
          ジャンル移動
        </button>

        <button
          type="button"
          className="btn danger"
          onClick={deleteSelectedLinks}
          disabled={selectedIds.size === 0}
        >
          削除
        </button>
      </div>
    </section>

    <hr
      style={{
        border: 0,
        borderTop: "1px solid #d1d5db",
        margin: "20px 0",
      }}
    />

    {/* 画像の一括保存 */}
    <section>
      <h3 style={{ marginTop: 0, marginBottom: 12 }}>
        画像の一括保存
      </h3>

      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={selectUnsavedThumbnails}
          disabled={!links.length || bulkDownloading}
        >
          未保存を100件選択
        </button>

        <button
          type="button"
          className="btn"
          onClick={selectCurrentPageUnsavedThumbnails}
          disabled={!pageLinks.length || bulkDownloading}
        >
          このページの未保存を選択
        </button>

        <button
          type="button"
          className="btn primary primary-when-enabled"
          onClick={downloadSelectedImages}
          disabled={
            selectedIds.size === 0 || bulkDownloading
          }
        >
          {bulkDownloading ? "画像保存中..." : "画像保存"}
        </button>
<button
  type="button"
  className="btn danger"
  onClick={resetSelectedThumbnailHistory}
  disabled={
    selectedIds.size === 0 || bulkDownloading
  }
>
  選択カードの保存状態を解除
</button>
      </div>
    </section>

    {bulkDownloading && (
      <p role="status" className="small">
        画像保存中：
        {bulkDownloadProgress.completed} /
        {bulkDownloadProgress.total} 件
      </p>
    )}

    {bulkDownloadSummary && (
      <p role="status" className="small">
        {bulkDownloadSummary}
      </p>
    )}

{bulkDownloadFailures.length > 0 && (
<details
  open
  style={{ marginTop: 12 }}
>
    <summary
      style={{
        cursor: "pointer",
        fontWeight: 600,
      }}
    >
      保存失敗したカード
      （{bulkDownloadFailures.length}件）
    </summary>

<button
  type="button"
  className="btn"
  style={{ marginTop: 12 }}
  disabled={bulkDownloading}
  onClick={() => {
    setSelectedIds(
      new Set(
        bulkDownloadFailures.map((item) => item.id)
      )
    );
  }}
>
  失敗したカードだけ選択
</button>

<button
  type="button"
  className="btn primary primary-when-enabled"
  style={{ marginTop: 12 }}
  disabled={
    bulkDownloading ||
    !bulkDownloadFailures.some(
      (item) => selectedIds.has(item.id)
    )
  }
  onClick={markSelectedFailuresAsSkipped}
>
  選択カードを保存不要にする
</button>

    <ul style={{ paddingLeft: 20 }}>
      {bulkDownloadFailures.map((failedLink) => (
        <li
          key={failedLink.id}
          style={{ marginTop: 12 }}
        >
<Link
  href={
    selectedGenre
      ? `/admin/${failedLink.id}?genre=${encodeURIComponent(selectedGenre)}`
      : `/admin/${failedLink.id}`
  }
  style={{
    color: "#2563eb",
    textDecoration: "underline",
    fontWeight: 600,
  }}
>
  {failedLink.title}
</Link>

          <div className="small">
            カードID：{failedLink.id}
          </div>

          <div className="small">
            {failedLink.error}
          </div>
        </li>
      ))}
    </ul>
  </details>
)}

    {bulkMessage && (
      <p
        role="status"
        style={{
          marginTop: 16,
          marginBottom: 0,
          color: "#16803c",
          fontWeight: 600,
        }}
      >
        ✓ {bulkMessage}
      </p>
    )}
  </div>
)}

{totalCount > 0 && (
  <div
    style={{
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: 12,
      marginTop: 20,
      marginBottom: 20,
    }}
  >
    <div className="small">
全{totalCount}件中、
{(currentPage - 1) * PAGE_SIZE + 1}
〜
{Math.min(
  currentPage * PAGE_SIZE,
  totalCount
)}
件を表示
    </div>

<div
  style={{
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 8,
  }}
>
  <button
    type="button"
    className="btn"
    disabled={currentPage <= 1}
    onClick={() => changeListPage(1)}
    aria-label="最初のページへ"
    title="最初のページへ"
  >
    «
  </button>

  <button
    type="button"
    className="btn"
    disabled={currentPage <= 1}
    onClick={() =>
      changeListPage(currentPage - 1)
    }
  >
    前へ
  </button>

  <span>
    {currentPage} / {totalPages} ページ
  </span>

  <button
    type="button"
    className="btn"
    disabled={currentPage >= totalPages}
    onClick={() =>
      changeListPage(currentPage + 1)
    }
  >
    次へ
  </button>

  <button
    type="button"
    className="btn"
    disabled={currentPage >= totalPages}
    onClick={() =>
      changeListPage(totalPages)
    }
    aria-label="最後のページへ"
    title="最後のページへ"
  >
    »
  </button>
</div>
  </div>
)}

<AdminTable
  links={pageLinks}
  editQuery={
    makeHref(
      selectedGenre,
      currentPage
    ).split("?")[1] ?? ""
  }
  onDelete={removeLink}
  bulkMode={bulkMode}
  selectedIds={selectedIds}
  onToggleSelected={toggleSelected}
/>

{totalCount > 0 && (
  <div
    style={{
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: 12,
      marginTop: 20,
      marginBottom: 24,
    }}
  >
    <div className="small">
      全{links.length}件中、
      {(currentPage - 1) * PAGE_SIZE + 1}
      〜
      {Math.min(
        currentPage * PAGE_SIZE,
        links.length
      )}
      件を表示
    </div>

<div
  style={{
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 8,
  }}
>
  <button
    type="button"
    className="btn"
    disabled={currentPage <= 1}
    onClick={() => changeListPage(1)}
    aria-label="最初のページへ"
    title="最初のページへ"
  >
    «
  </button>

  <button
    type="button"
    className="btn"
    disabled={currentPage <= 1}
    onClick={() =>
      changeListPage(currentPage - 1)
    }
  >
    前へ
  </button>

  <span>
    {currentPage} / {totalPages} ページ
  </span>

  <button
    type="button"
    className="btn"
    disabled={currentPage >= totalPages}
    onClick={() =>
      changeListPage(currentPage + 1)
    }
  >
    次へ
  </button>

  <button
    type="button"
    className="btn"
    disabled={currentPage >= totalPages}
    onClick={() =>
      changeListPage(totalPages)
    }
    aria-label="最後のページへ"
    title="最後のページへ"
  >
    »
  </button>
</div>
  </div>
)}

{bulkMode &&
  bulkDownloading &&
  typeof document !== "undefined" &&
  createPortal(
    <button
      type="button"
      onClick={() => {
        bulkDownloadStopRequested.current = true;
      }}
      style={{
position: "fixed",
left:
  cancelButtonRightEdge === null
    ? "calc(100vw - 16px)"
    : `${cancelButtonRightEdge}px`,
right: "auto",
transform: "translateX(-100%)",
bottom: "calc(24px + env(safe-area-inset-bottom, 0px))",
        zIndex: 10000,
maxWidth: "calc(100vw - 32px)",
width: "max-content",
whiteSpace: "nowrap",
boxSizing: "border-box",
        padding: "12px 18px",
        backgroundColor: "#b91c1c",
        color: "#ffffff",
        border: "1px solid #991b1b",
        borderRadius: "999px",
        fontSize: "14px",
        fontWeight: 700,
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.3)",
        cursor: "pointer",
      }}
    >
      保存を中断
    </button>,
    document.body
  )}
    </>
  );
}