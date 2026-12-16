"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  saveDownloadFolder,
  getDownloadFolder,
  clearDownloadFolder,
} from "@/lib/download-folder";
import {
  getSavedThumbnailCount,
  clearAllThumbnailHistory,
} from "@/lib/thumbnail-history";

const STORAGE_KEY = "randomLinkOpenBrowser";
const AUTO_DOWNLOAD_KEY =
  "randomLinkAutoThumbnailDownload";
const TEXT_BACKGROUND_KEY = "randomLinkTextBackgroundColor";
const TEXT_COLOR_KEY = "randomLinkTextColor";

const textColorOptions = [
  { value: "#888888", label: "グレー（標準）" },
  { value: "#222222", label: "ブラック" },
  { value: "#ffffff", label: "ホワイト" },
  { value: "#ffd700", label: "ゴールド" },
];

const textBackgroundOptions = [
  { value: "#eeeeee", label: "ライトグレー（標準）" },
  { value: "#ffffff", label: "ホワイト" },
  { value: "#253750", label: "ネイビー" },
  { value: "#202124", label: "ブラック" },
  { value: "#f1e4c9", label: "クリーム" },
  { value: "#214f45", label: "グリーン" },
];

const TEXT_FONT_KEY = "randomLinkTextFont";

const textFontOptions = [
  { value: "sans-serif", label: "ゴシック体（標準）" },
  { value: "serif", label: "明朝体" },
  { value: "monospace", label: "等幅フォント" },
];
const TEXT_ALIGN_KEY = "randomLinkTextAlign";

const textAlignOptions = [
  { value: "center", label: "中央揃え（標準）" },
  { value: "left", label: "左揃え" },
];
const browserOptions = [
  { value: "default", label: "端末の標準設定" },
  { value: "chrome", label: "Chrome" },
  { value: "firefox", label: "Firefox" },
  { value: "edge", label: "Edge" },
  { value: "brave", label: "Brave" },
  { value: "vivaldi", label: "Vivaldi" },
  { value: "opera", label: "Opera" },
];

export default function SettingsPage() {
  const [browser, setBrowser] = useState("default");
  const [autoDownload, setAutoDownload] = useState(false);
  const [textBackgroundColor, setTextBackgroundColor] =
  useState("#eeeeee");
  const [textColor, setTextColor] = useState("#888888");
  const [textFont, setTextFont] = useState("sans-serif");
  const [textAlign, setTextAlign] = useState("center");
  const [loaded, setLoaded] = useState(false);
  const [folderTestResult, setFolderTestResult] = useState("");
const [savedThumbnailCount, setSavedThumbnailCount] =
  useState<number | null>(null);

useEffect(() => {
  let cancelled = false;

  async function loadThumbnailCount() {
    try {
      const count = await getSavedThumbnailCount();

      if (!cancelled) {
        setSavedThumbnailCount(count);
      }
    } catch (error) {
      console.error("画像保存履歴の取得に失敗しました:", error);
    }
  }

  void loadThumbnailCount();

  return () => {
    cancelled = true;
  };
}, []);

useEffect(() => {
  const saved = localStorage.getItem(TEXT_BACKGROUND_KEY);

  if (
    saved &&
    textBackgroundOptions.some(
      (option) => option.value === saved
    )
  ) {
    setTextBackgroundColor(saved);
  }

  const savedTextColor =
    localStorage.getItem(TEXT_COLOR_KEY);

  if (
    savedTextColor &&
    textColorOptions.some(
      (option) => option.value === savedTextColor
    )
  ) {
    setTextColor(savedTextColor);
  }

  const savedTextFont =
    localStorage.getItem(TEXT_FONT_KEY);

  if (
    savedTextFont &&
    textFontOptions.some(
      (option) => option.value === savedTextFont
    )
  ) {
    setTextFont(savedTextFont);
  }

  const savedTextAlign =
    localStorage.getItem(TEXT_ALIGN_KEY);

  if (
    savedTextAlign &&
    textAlignOptions.some(
      (option) => option.value === savedTextAlign
    )
  ) {
    setTextAlign(savedTextAlign);
  }
}, []);

  // ブラウザ設定の復元
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);

    if (
      saved &&
      browserOptions.some(
        (option) => option.value === saved
      )
    ) {
      setBrowser(saved);
    }

    setLoaded(true);
  }, []);

  // URL登録時の画像自動保存設定を復元
useEffect(() => {
  const saved = localStorage.getItem(AUTO_DOWNLOAD_KEY);

  setAutoDownload(saved === "true");
}, []);

function changeAutoDownload(value: boolean) {
  setAutoDownload(value);

  localStorage.setItem(
    AUTO_DOWNLOAD_KEY,
    String(value)
  );
}

  // 保存先フォルダの復元
  useEffect(() => {
    let cancelled = false;

    async function restoreFolder() {
      try {
        const folder = await getDownloadFolder();

        if (cancelled || !folder) return;

        setFolderTestResult(
          `保存先フォルダ：${folder.name}`
        );
      } catch (error) {
        if (!cancelled) {
          setFolderTestResult(
            `保存先の復元に失敗しました：${
              error instanceof Error
                ? error.message
                : "不明なエラー"
            }`
          );
        }
      }
    }

    void restoreFolder();

    return () => {
      cancelled = true;
    };
  }, []);

  function changeBrowser(value: string) {
    setBrowser(value);
    localStorage.setItem(STORAGE_KEY, value);
  }

  async function testFolderPicker() {
    type PickerWindow = Window & {
      showDirectoryPicker?: (options?: {
        mode?: "read" | "readwrite";
      }) => Promise<FileSystemDirectoryHandle>;
    };

    const pickerWindow = window as PickerWindow;

    if (!pickerWindow.showDirectoryPicker) {
      setFolderTestResult(
        "このブラウザはフォルダ選択に対応していません。"
      );
      return;
    }

    try {
      const folder = await pickerWindow.showDirectoryPicker({
        mode: "readwrite",
      });

await saveDownloadFolder(folder);



      setFolderTestResult(
        `フォルダ選択成功：${folder.name}`
      );
    } catch (error) {
      if (
        error instanceof DOMException &&
        error.name === "AbortError"
      ) {
        setFolderTestResult(
          "フォルダ選択をキャンセルしました。"
        );
      } else {
        setFolderTestResult(
          `フォルダ選択失敗：${
            error instanceof Error
              ? error.message
              : "不明なエラー"
          }`
        );
      }
    }
  }

async function resetDownloadFolder() {
  if (!window.confirm(
    "画像の保存先設定を解除しますか？\n保存済みの画像は削除されません。"
  )) {
    return;
  }

  try {
    await clearDownloadFolder();

    setFolderTestResult(
      "保存先の設定を解除しました。"
    );
  } catch (error) {
    setFolderTestResult(
      `設定の解除に失敗しました：${
        error instanceof Error
          ? error.message
          : "不明なエラー"
      }`
    );
  }
}

async function resetThumbnailHistory() {
  if (
    !window.confirm(
      "すべての画像保存履歴を解除しますか？\n\n" +
      "保存済みカードはすべて未保存扱いになります。\n" +
      "端末に保存した画像ファイルは削除されません。"
    )
  ) {
    return;
  }

  try {
    await clearAllThumbnailHistory();

    setSavedThumbnailCount(0);

    alert("すべての画像保存履歴を解除しました。");
  } catch (error) {
    alert(
      `画像保存履歴の解除に失敗しました：${
        error instanceof Error
          ? error.message
          : "不明なエラー"
      }`
    );
  }
}

  return (
    <main className="container">
      <h1>設定</h1>

      <section className="panel form">
        <label>
          リンクを開くブラウザ

          <select
            value={browser}
            onChange={(e) =>
              changeBrowser(e.target.value)
            }
            style={{
              visibility: loaded ? "visible" : "hidden",
            }}
          >
  
            {browserOptions.map((option) => (
              <option
                key={option.value}
                value={option.value}
              >
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <div className="small">
          登録したカードを開くときに使用します。
        </div>
      </section>

<section className="panel form">
  <h2>テキストカードの標準設定</h2>

<div
    style={{
      display: "grid",
      gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
      gap: 12,
    }}
  >
  <label>
    背景色
    <select
      value={textBackgroundColor}
      onChange={(e) => {
        const value = e.target.value;
        setTextBackgroundColor(value);
        localStorage.setItem(TEXT_BACKGROUND_KEY, value);
      }}
      style={{
        visibility: loaded ? "visible" : "hidden",
      }}
    >
      {textBackgroundOptions.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </label>

<label>
  文字色
  <select
    value={textColor}
    onChange={(e) => {
      const value = e.target.value;
      setTextColor(value);
      localStorage.setItem(TEXT_COLOR_KEY, value);
    }}
  >
    {textColorOptions.map((option) => (
      <option key={option.value} value={option.value}>
        {option.label}
      </option>
    ))}
  </select>
</label>

<label>
  フォント
  <select
    value={textFont}
    onChange={(e) => {
      const value = e.target.value;
      setTextFont(value);
      localStorage.setItem(TEXT_FONT_KEY, value);
    }}
  >
    {textFontOptions.map((option) => (
      <option key={option.value} value={option.value}>
        {option.label}
      </option>
    ))}
  </select>
</label>

<label>
  文字配置
  <select
    value={textAlign}
    onChange={(e) => {
      const value = e.target.value;
      setTextAlign(value);
      localStorage.setItem(TEXT_ALIGN_KEY, value);
    }}
  >
    {textAlignOptions.map((option) => (
      <option key={option.value} value={option.value}>
        {option.label}
      </option>
    ))}
  </select>
</label>

  </div>
<div
  style={{
    height: 90,
    backgroundColor: textBackgroundColor,
    color: textColor,
    fontFamily: textFont,
    border: "1px solid #cfd4dc",
    borderRadius: 10,
    display: "flex",
    alignItems: "center",
    justifyContent:
      textAlign === "left" ? "flex-start" : "center",
    textAlign: textAlign === "left" ? "left" : "center",
    padding: "0 12px",
    boxSizing: "border-box",
    fontWeight: 700,
  }}
>
  テキストカードのプレビュー
</div>

  <p className="small">
    テキストカードに共通で使用する背景色です。
    個別設定があるカードでは、そちらを優先します。
  </p>
</section>

      <section className="panel form">
        <h2>画像の保存先</h2>

        <button
          type="button"
          className="btn"
          onClick={testFolderPicker}
        >
          保存先フォルダを選択
        </button>

<button
  type="button"
  className="btn"
  onClick={resetDownloadFolder}
  style={{ marginTop: 12 }}
>
  保存先設定を解除
</button>

        {folderTestResult && (
          <p className="small" role="status">
            {folderTestResult}
          </p>
        )}

<p className="small">
  サムネイル画像の保存先フォルダを指定できます。
  保存先を指定していない場合は、
  ブラウザ標準のダウンロード先に保存します。
</p>
      </section>

<section className="panel form">
  <h2>画像の自動ダウンロード</h2>

<label
  style={{
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    marginTop: 20,
    cursor: "pointer",
  }}
>
  <span
    style={{
      fontWeight: 700,
      fontSize: 18,
      lineHeight: 1.5,
    }}
  >
    URL登録時に画像を自動保存する
  </span>

  <span
    style={{
      position: "relative",
      display: "inline-flex",
      alignItems: "center",
      flexShrink: 0,
    }}
  >
    <input
      type="checkbox"
      checked={autoDownload}
      onChange={(e) =>
      changeAutoDownload(e.target.checked)
}
      style={{
        position: "absolute",
        opacity: 0,
        width: 1,
        height: 1,
        margin: 0,
        pointerEvents: "none",
      }}
    />

    <span
      aria-hidden="true"
      style={{
        width: 64,
        height: 36,
        borderRadius: 9999,
        background: autoDownload ? "#b8ece7" : "#d1d5db",
        display: "inline-flex",
        alignItems: "center",
        padding: 4,
        boxSizing: "border-box",
        transition: "background 0.2s ease",
      }}
    >
      <span
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          background: autoDownload ? "#0b5c57" : "#ffffff",
          color: autoDownload ? "#dff7f4" : "#6b7280",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 18,
          fontWeight: 700,
          transform: autoDownload
            ? "translateX(28px)"
            : "translateX(0)",
          transition: "transform 0.2s ease, background 0.2s ease",
          boxShadow: "0 1px 3px rgba(0, 0, 0, 0.18)",
        }}
      >
        {autoDownload ? "✓" : ""}
      </span>
    </span>
  </span>
</label>

<p className="small">
  ONにすると、URL登録時に選択中のサムネイル画像を
  1枚だけ自動保存します。
</p>

<p className="small">
  自動保存には保存先フォルダの設定が必要です。
  画像を保存できない場合でも、URL登録は続行します。
</p>
</section>

<section className="panel form">
  <h2>画像保存履歴の管理</h2>

  <p className="small">
    保存済みカード：
    {savedThumbnailCount === null
      ? "読み込み中"
      : `${savedThumbnailCount}件`}
  </p>
<button
  type="button"
  className="btn danger"
  onClick={resetThumbnailHistory}
  style={{ marginTop: 12 }}
>
  全カードの保存履歴を解除
</button>
  <p className="small">
    画像の保存履歴を管理します。
    保存先フォルダを変更しても履歴は維持されます。
  </p>
</section>

<Link
  href="/help"
  className="panel"
  style={{
    display: "block",
    fontWeight: 700,
    color: "inherit",
    textDecoration: "none",
  }}
>
  使い方
</Link>

<Link
  href="/backup"
  className="panel"
  style={{
    display: "block",
    fontWeight: 700,
    color: "inherit",
    textDecoration: "none",
  }}
>
  バックアップ
</Link>
    </main>
);
}