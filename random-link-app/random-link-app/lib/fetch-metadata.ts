import {
  parseMetadataHtml,
  htmlAttr,
  htmlText,
} from "./metadata-html";
import dns from "node:dns/promises";
import net from "node:net";

const MAX_HTML_BYTES = 2_000_000;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 5;

function isPrivateIPv4(ip: string) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some(Number.isNaN)) return false;
  return (
    p[0] === 10 ||
    p[0] === 127 ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    p[0] === 0
  );
}

function isPrivateIPv6(ip: string) {
  const x = ip.toLowerCase();
  return (
    x === "::1" ||
    x === "::" ||
    x.startsWith("fc") ||
    x.startsWith("fd") ||
    x.startsWith("fe8") ||
    x.startsWith("fe9") ||
    x.startsWith("fea") ||
    x.startsWith("feb")
  );
}

export async function assertSafeUrl(
  raw: string,
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("URLの形式が正しくありません。");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("http / https のURLのみ登録できます。");
  }

  if (url.username || url.password) {
    throw new Error("認証情報を含むURLは登録できません。");
  }

  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new Error("localhost は登録できません。");
  }

  if (net.isIP(hostname)) {
    if (isPrivateIPv4(hostname) || isPrivateIPv6(hostname)) {
      throw new Error("プライベートIPは登録できません。");
    }
  } else {
const addresses: string[] = [];

try {
  addresses.push(...(await dns.resolve4(hostname)));
} catch {}

try {
  addresses.push(...(await dns.resolve6(hostname)));
} catch {}

if (!addresses.length) {
  throw new Error("ホスト名を解決できません。");
}

for (const address of addresses) {
  if (isPrivateIPv4(address) || isPrivateIPv6(address)) {
    throw new Error(
      "プライベートネットワークを指すURLは登録できません。"
    );
  }
}
  }
  return url;
}

function absoluteUrl(value: string | undefined, base: URL): string | null {
  if (!value) return null;
  try {
    const u = new URL(value, base);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

type BilibiliMetadata = {
  title: string;
  thumbnailUrl: string;
};

function getBilibiliBvid(url: URL): string | null {
  const hostname = url.hostname.toLowerCase();

  if (
    hostname !== "www.bilibili.com" &&
    hostname !== "m.bilibili.com" &&
    hostname !== "bilibili.com"
  ) {
    return null;
  }

  const match = url.pathname.match(
    /\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/i,
  );

  return match?.[1] ?? null;
}

async function fetchBilibiliMetadata(
  bvid: string,
): Promise<BilibiliMetadata | null> {
  const apiUrl = new URL(
    "https://api.bilibili.com/x/web-interface/view",
  );

  apiUrl.searchParams.set("bvid", bvid);

  // APIの接続先も通常URLと同様にSSRFチェックする。
  await assertSafeUrl(apiUrl.toString());

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const res = await fetch(apiUrl, {
      signal: controller.signal,
      headers: {
        "user-agent":
          "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
        referer: `https://www.bilibili.com/video/${bvid}/`,
        accept: "application/json",
      },
    });

if (!res.ok) {
  return null;
}

    const json = (await res.json()) as {
      code?: number;
      data?: {
        title?: string;
        pic?: string;
      };
    };

    if (
      json.code !== 0 ||
      !json.data ||
      typeof json.data.title !== "string" ||
      typeof json.data.pic !== "string"
    ) {
      return null;
    }

    const title = json.data.title.trim();
    const thumbnailUrl = json.data.pic.trim();

    if (!title || !thumbnailUrl) {
      return null;
    }

    return {
      title,
      thumbnailUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type YouTubeMetadata = {
  title: string;
  thumbnailUrl: string;
  imageCandidates: string[];
};

function getYouTubeVideoId(url: URL): string | null {
  const hostname = url.hostname.toLowerCase();
  let videoId: string | null = null;

  if (
    hostname === "youtube.com" ||
    hostname === "www.youtube.com" ||
    hostname === "m.youtube.com"
  ) {
    if (url.pathname === "/watch") {
      videoId = url.searchParams.get("v");
    } else {
      const match = url.pathname.match(
        /^\/(?:shorts|live)\/([0-9A-Za-z_-]{11})(?:\/|$)/,
      );
      videoId = match?.[1] ?? null;
    }
  } else if (
    hostname === "youtu.be" ||
    hostname === "www.youtu.be"
  ) {
    const match = url.pathname.match(
      /^\/([0-9A-Za-z_-]{11})(?:\/|$)/,
    );
    videoId = match?.[1] ?? null;
  }

  if (!videoId || !/^[0-9A-Za-z_-]{11}$/.test(videoId)) {
    return null;
  }

  return videoId;
}

function getYouTubeChannelHandle(
  url: URL,
): string | null {
  const hostname = url.hostname.toLowerCase();

  if (
    hostname !== "youtube.com" &&
    hostname !== "www.youtube.com" &&
    hostname !== "m.youtube.com"
  ) {
    return null;
  }

  const match = url.pathname.match(
    /^\/@([^/]+)\/?$/,
  );

  if (!match) {
    return null;
  }

  const handle = decodeURIComponent(match[1]).trim();

  return handle || null;
}

async function fetchYouTubeMetadata(
  videoId: string,
): Promise<YouTubeMetadata | null> {
  const apiKey = process.env.RL_YOUTUBE_API;

  if (!apiKey) {
    return null;
  }

  const apiUrl = new URL(
    "https://www.googleapis.com/youtube/v3/videos",
  );

  apiUrl.searchParams.set("part", "snippet");
  apiUrl.searchParams.set("id", videoId);
  apiUrl.searchParams.set("key", apiKey);

  await assertSafeUrl(apiUrl.toString());

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const res = await fetch(apiUrl, {
      signal: controller.signal,
      headers: {
        accept: "application/json",
      },
    });

    if (!res.ok) {
      return null;
    }

    const json = (await res.json()) as {
      items?: Array<{
        snippet?: {
          title?: string;
          thumbnails?: Record<
            string,
            {
              url?: string;
              width?: number;
              height?: number;
            }
          >;
        };
      }>;
    };

    const snippet = json.items?.[0]?.snippet;

    if (!snippet || typeof snippet.title !== "string") {
      return null;
    }

    const title = snippet.title.trim();

    if (!title) {
      return null;
    }

    const thumbnails = Object.values(
      snippet.thumbnails ?? {},
    )
      .filter(
        (
          item,
        ): item is {
          url: string;
          width?: number;
          height?: number;
        } =>
          typeof item.url === "string" &&
          item.url.trim().length > 0,
      )
      .sort(
        (a, b) =>
          (b.width ?? 0) * (b.height ?? 0) -
          (a.width ?? 0) * (a.height ?? 0),
      );

    const imageCandidates = [
      ...new Set(
        thumbnails.map((item) => item.url.trim()),
      ),
    ];

    const thumbnailUrl = imageCandidates[0] ?? "";

    return {
      title,
      thumbnailUrl,
      imageCandidates,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYouTubeChannelMetadata(
  handle: string,
): Promise<YouTubeMetadata | null> {
  const apiKey = process.env.RL_YOUTUBE_API;

  if (!apiKey) {
    return null;
  }

  const apiUrl = new URL(
    "https://www.googleapis.com/youtube/v3/channels",
  );

  apiUrl.searchParams.set("part", "snippet");
  apiUrl.searchParams.set("forHandle", handle);
  apiUrl.searchParams.set("key", apiKey);

  await assertSafeUrl(apiUrl.toString());

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const res = await fetch(apiUrl, {
      signal: controller.signal,
      headers: {
        accept: "application/json",
      },
    });

    if (!res.ok) {
      return null;
    }

    const json = (await res.json()) as {
      items?: Array<{
        snippet?: {
          title?: string;
          thumbnails?: Record<
            string,
            {
              url?: string;
              width?: number;
              height?: number;
            }
          >;
        };
      }>;
    };

    const snippet = json.items?.[0]?.snippet;

    if (!snippet || typeof snippet.title !== "string") {
      return null;
    }

    const title = snippet.title.trim();

    if (!title) {
      return null;
    }

    const thumbnails = Object.values(
      snippet.thumbnails ?? {},
    )
      .filter(
        (
          item,
        ): item is {
          url: string;
          width?: number;
          height?: number;
        } =>
          typeof item.url === "string" &&
          item.url.trim().length > 0,
      )
      .sort(
        (a, b) =>
          (b.width ?? 0) * (b.height ?? 0) -
          (a.width ?? 0) * (a.height ?? 0),
      );

    const imageCandidates = [
      ...new Set(
        thumbnails.map((item) => item.url.trim()),
      ),
    ];

    return {
      title,
      thumbnailUrl: imageCandidates[0] ?? "",
      imageCandidates,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFrameImageCandidates(
  frameUrl: string,
  redirectCount = 0,
): Promise<string[]> {
  const safeUrl = await assertSafeUrl(frameUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(safeUrl, {
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "user-agent": "RandomLinkApp/0.1 (+personal bookmark preview)",
      },
    });

    // frameのリダイレクト先も再度SSRFチェックする。
    if (res.status >= 300 && res.status < 400) {
      if (redirectCount >= MAX_REDIRECTS) {
        return [];
      }

      const location = res.headers.get("location");

      if (!location) {
        return [];
      }

      const next = new URL(location, safeUrl).toString();

      await assertSafeUrl(next);

      return fetchFrameImageCandidates(
        next,
        redirectCount + 1,
      );
    }

    if (!res.ok) {
      return [];
    }

    const contentType = res.headers.get("content-type") || "";

    if (
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      return [];
    }

    const reader = res.body?.getReader();

    if (!reader) {
      return [];
    }

    let total = 0;
    const chunks: Uint8Array[] = [];

    while (true) {
      const { value, done } = await reader.read();

      if (done) break;

      if (value) {
        total += value.byteLength;

        if (total > MAX_HTML_BYTES) {
          await reader.cancel();
          return [];
        }

        chunks.push(value);
      }
    }

    const bytes = new Uint8Array(total);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    // frame内では画像URLの抽出だけが目的なので、
    // HTMLタグを認識できればよい。
    const html = new TextDecoder("latin1").decode(bytes);
    const page = parseMetadataHtml(html);

    const candidates = new Set<string>();

    for (const el of page.elements("img")) {
      if (candidates.size >= 30) break;

      const values = [
        htmlAttr(el, "src"),
        htmlAttr(el, "data-src"),
        htmlAttr(el, "data-lazy-src"),
        htmlAttr(el, "data-original"),
      ];

      for (const value of values) {
        if (candidates.size >= 30) break;

        const abs = absoluteUrl(
          value?.trim(),
          safeUrl,
        );

        if (abs) {
          candidates.add(abs);
        }
      }
    }

    return [...candidates];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function isDmmUrl(url: URL): boolean {
  const hostname = url.hostname.toLowerCase();

  return (
    hostname === "dmm.co.jp" ||
    hostname.endsWith(".dmm.co.jp")
  );
}

function getEbookJapanMetadataUrl(
  url: URL,
): URL | null {
  const hostname = url.hostname.toLowerCase();

  if (hostname !== "ebookjapan.yahoo.co.jp") {
    return null;
  }

  const match = url.pathname.match(
    /^\/books\/all\/(\d+)\/?$/,
  );

  if (!match) {
    return null;
  }

  const metadataUrl = new URL(url.toString());
  metadataUrl.pathname = `/books/${match[1]}/`;

  return metadataUrl;
}

function getXPostUrl(url: URL): string | null {
  const hosts = [
    "x.com",
    "www.x.com",
    "twitter.com",
    "www.twitter.com",
    "mobile.twitter.com",
  ];

  if (!hosts.includes(url.hostname.toLowerCase()) || url.port) {
    return null;
  }

  const match = url.pathname.match(
    /^\/([a-zA-Z0-9_]{1,15})\/status\/([0-9]+)(?:\/(?:video|photo)\/[0-9]+)?\/?$/,
  );

  if (!match) return null;

  return "https://x.com/" + match[1] + "/status/" + match[2];
}

async function fetchXPostTitle(
  postUrl: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const apiUrl = new URL("https://publish.x.com/oembed");
    apiUrl.searchParams.set("url", postUrl);
    apiUrl.searchParams.set("omit_script", "true");

    await assertSafeUrl(apiUrl.toString());

    const res = await fetch(apiUrl, {
      redirect: "manual",
      signal: controller.signal,
      headers: {
        accept: "application/json",
      },
    });

    if (
      !res.ok ||
      !(res.headers.get("content-type") || "")
        .toLowerCase()
        .includes("application/json")
    ) {
      await res.body?.cancel();
      return null;
    }

    const reader = res.body?.getReader();
    if (!reader) return null;

    const decoder = new TextDecoder();
    let total = 0;
    let text = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      total += value.byteLength;

      if (total > 128_000) {
        await reader.cancel();
        return null;
      }

      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();

    const json = JSON.parse(text);

    if (typeof json?.html !== "string") return null;

    return parseMetadataHtml(json.html).tweetTitle();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeXThumbnailUrl(
  value: unknown,
): string | null {
  if (typeof value !== "string") return null;

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "pbs.twimg.com" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    if (
      !/^\/(?:media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(
        url.pathname,
      )
    ) {
      return null;
    }

    url.hash = "";

    return url.toString();
  } catch {
    return null;
  }
}

async function fetchXPostImages(
  postUrl: string,
): Promise<string[]> {
  const postId = postUrl.split("/").pop() || "";

  if (!/^[0-9]{2,20}$/.test(postId)) {
    return [];
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const apiUrl = new URL(
      "https://api.fxtwitter.com/2/status/" + postId,
    );

    await assertSafeUrl(apiUrl.toString());

    const res = await fetch(apiUrl, {
      redirect: "manual",
      signal: controller.signal,
      headers: {
        accept: "application/json",
        "user-agent": "RandomLinkApp/0.1 (+personal bookmark preview)",
      },
    });

    if (
      !res.ok ||
      !(res.headers.get("content-type") || "")
        .toLowerCase()
        .includes("application/json")
    ) {
      await res.body?.cancel();
      return [];
    }

    const reader = res.body?.getReader();
    if (!reader) return [];

    const decoder = new TextDecoder();
    let total = 0;
    let text = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      total += value.byteLength;

      if (total > 512_000) {
        await reader.cancel();
        return [];
      }

      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();

    const json = JSON.parse(text) as {
      code?: unknown;
      status?: {
        id?: unknown;
        media?: {
          all?: unknown;
          photos?: unknown;
          videos?: unknown;
        };
      };
    };

    if (
      json?.code !== 200 ||
      json.status?.id !== postId
    ) {
      return [];
    }

    const media = json.status.media;

    if (!media) return [];

    const items = [
      ...(Array.isArray(media.all) ? media.all : []),
      ...(Array.isArray(media.photos) ? media.photos : []),
      ...(Array.isArray(media.videos) ? media.videos : []),
    ];

    const candidates = new Set<string>();

    for (const item of items) {
      if (candidates.size >= 30) break;

      if (!item || typeof item !== "object") continue;

      let imageUrl: string | null = null;

      if (item.type === "photo") {
        imageUrl = normalizeXThumbnailUrl(item.url);
      } else if (item.type === "video") {
        imageUrl = normalizeXThumbnailUrl(
          item.thumbnail_url,
        );
      } else if (item.type === "gif") {
        imageUrl =
          normalizeXThumbnailUrl(item.thumbnail_url) ||
          normalizeXThumbnailUrl(item.url);
      }

      if (imageUrl) {
        candidates.add(imageUrl);
      }
    }

    return [...candidates];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function getPixivArtworkId(url: URL): string | null {
  if (
    !["pixiv.net", "www.pixiv.net"].includes(
      url.hostname.toLowerCase(),
    ) ||
    url.port
  ) {
    return null;
  }

  const match = url.pathname.match(
    /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?artworks\/([0-9]{1,20})\/?$/i,
  );

  return match?.[1] ?? null;
}

async function fetchPixivArtworkTitle(
  artworkId: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const embedUrl = new URL(
      "https://embed.pixiv.net/oembed_iframe.php",
    );

    embedUrl.searchParams.set("type", "illust");
    embedUrl.searchParams.set("id", artworkId);

    const apiUrl = new URL(
      "https://api.microlink.io",
    );

    apiUrl.searchParams.set("url", embedUrl.toString());
    apiUrl.searchParams.set("data.artworkTitle.selector", "a.title");
    apiUrl.searchParams.set("data.artworkTitle.attr", "text");

    await assertSafeUrl(apiUrl.toString());

    const res = await fetch(apiUrl, {
      redirect: "manual",
      signal: controller.signal,
      headers: {
        accept: "application/json",
        "user-agent": "RandomLinkApp/0.1 (+personal bookmark preview)",
      },
    });

    if (
      !res.ok ||
      !(res.headers.get("content-type") || "")
        .toLowerCase()
        .includes("application/json")
    ) {
      await res.body?.cancel();
      return null;
    }

    const reader = res.body?.getReader();
    if (!reader) return null;

    const decoder = new TextDecoder();
    let total = 0;
    let text = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      total += value.byteLength;

      if (total > 128_000) {
        await reader.cancel();
        return null;
      }

      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();

    const json = JSON.parse(text) as {
      status?: unknown;
      data?: {
        artworkTitle?: unknown;
      };
    };

    if (
      json?.status !== "success" ||
      typeof json.data?.artworkTitle !== "string"
    ) {
      return null;
    }

    const title = json.data.artworkTitle
      .replace(/\s+/g, " ")
      .trim();

    return title ? title.slice(0, 300) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function probePixivCatImage(
  imageUrl: URL,
  signal: AbortSignal,
): Promise<{
  isImage: boolean;
  location: string | null;
}> {
  const res = await fetch(imageUrl, {
    redirect: "manual",
    signal,
    headers: {
      accept: "image/*",
      "user-agent": "RandomLinkApp/0.1 (+personal bookmark preview)",
    },
  });

  const contentType = (
    res.headers.get("content-type") || ""
  ).split(";")[0].trim().toLowerCase();

  const isImage =
    res.ok &&
    [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/avif",
    ].includes(contentType);

  const location =
    res.status >= 300 && res.status < 400
      ? res.headers.get("location")
      : null;

  try {
    await res.body?.cancel();
  } catch {}

  return { isImage, location };
}

async function fetchPixivArtworkImages(
  artworkId: string,
): Promise<string[]> {
  if (!/^[0-9]{1,20}$/.test(artworkId)) {
    return [];
  }

  const candidates: string[] = [];
  const maxImages = 10;

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const rootUrl = new URL(
      "https://pixiv.cat/" + artworkId + ".jpg",
    );

    await assertSafeUrl(rootUrl.toString());

    const first = await probePixivCatImage(
      rootUrl,
      controller.signal,
    );

    if (first.isImage) {
      return [rootUrl.toString()];
    }

    if (!first.location) {
      return [];
    }

    const firstNumberedUrl = new URL(
      "https://pixiv.cat/" + artworkId + "-1.jpg",
    );

    const redirectedUrl = new URL(
      first.location,
      rootUrl,
    );

    // 同じ作品の1枚目への転送のみ許可する。
    if (
      redirectedUrl.toString() !==
      firstNumberedUrl.toString()
    ) {
      return [];
    }

    for (let index = 1; index <= maxImages; index++) {
      const imageUrl = new URL(
        "https://pixiv.cat/" +
          artworkId + "-" + index + ".jpg",
      );

      const result = await probePixivCatImage(
        imageUrl,
        controller.signal,
      );

      if (!result.isImage) {
        break;
      }

      candidates.push(imageUrl.toString());
    }

    return candidates;
  } catch {
    // 途中で失敗しても取得済みの候補は保持する。
    return candidates;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPageMetadata(rawUrl: string, redirectCount = 0) {
  const initialUrl = await assertSafeUrl(rawUrl);
  const xPostUrl = getXPostUrl(initialUrl);
  const pixivArtworkId = getPixivArtworkId(initialUrl);

  async function fetchXFallback() {
    if (!xPostUrl) return null;

    const [title, imageCandidates] = await Promise.all([
      fetchXPostTitle(xPostUrl),
      fetchXPostImages(xPostUrl),
    ]);

    if (!title && imageCandidates.length === 0) {
      return null;
    }

    return {
      finalUrl: initialUrl.toString(),
      title: title || initialUrl.hostname,
      thumbnailUrl: imageCandidates[0] || "",
      imageCandidates,
    };
  }

    const youtubeVideoId = getYouTubeVideoId(initialUrl);

  if (youtubeVideoId) {
    const youtubeMetadata =
      await fetchYouTubeMetadata(youtubeVideoId);

    if (youtubeMetadata) {
      return {
        finalUrl: initialUrl.toString(),
        title: youtubeMetadata.title.slice(0, 300),
        thumbnailUrl: youtubeMetadata.thumbnailUrl,
        imageCandidates: youtubeMetadata.imageCandidates,
      };
    }
  }

    const youtubeChannelHandle =
    getYouTubeChannelHandle(initialUrl);

  if (youtubeChannelHandle) {
    const youtubeChannelMetadata =
      await fetchYouTubeChannelMetadata(
        youtubeChannelHandle,
      );

    if (youtubeChannelMetadata) {
      return {
        finalUrl: initialUrl.toString(),
        title: youtubeChannelMetadata.title.slice(0, 300),
        thumbnailUrl:
          youtubeChannelMetadata.thumbnailUrl,
        imageCandidates:
          youtubeChannelMetadata.imageCandidates,
      };
    }
  }

  const bilibiliBvid = getBilibiliBvid(initialUrl);

if (bilibiliBvid) {
  const bilibiliMetadata =
    await fetchBilibiliMetadata(bilibiliBvid);

  if (bilibiliMetadata) {
    return {
      finalUrl: initialUrl.toString(),
      title: bilibiliMetadata.title.slice(0, 300),
      thumbnailUrl: bilibiliMetadata.thumbnailUrl,
      imageCandidates: [
        bilibiliMetadata.thumbnailUrl,
      ],
    };
  }

  return {
    finalUrl: initialUrl.toString(),
    title: "",
    thumbnailUrl: "",
    imageCandidates: [],
  };
}

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {
      "user-agent":
        "RandomLinkApp/0.1 (+personal bookmark preview)",
    };

    if (isDmmUrl(initialUrl)) {
      headers.cookie = "age_check_done=1";
    }
    if (
      initialUrl.hostname === "pixiv.net" ||
      initialUrl.hostname.endsWith(".pixiv.net")
    ) {
      headers["user-agent"] =
        "Mozilla/5.0 (Linux; Android 10; Mobile) AppleWebKit/537.36 " +
        "Chrome/140.0.0.0 Mobile Safari/537.36";
      headers.referer = "https://www.pixiv.net/";
    }

const ebookJapanMetadataUrl =
  getEbookJapanMetadataUrl(initialUrl);

const fetchUrl =
  ebookJapanMetadataUrl ?? initialUrl;

if (ebookJapanMetadataUrl) {
  await assertSafeUrl(fetchUrl.toString());
}

const res = await fetch(fetchUrl, {
  redirect: "manual",
  signal: controller.signal,
  headers,
});

    // Redirect先も再検証してSSRFを防ぐ
if (res.status >= 300 && res.status < 400) {
  if (redirectCount >= MAX_REDIRECTS) {
    throw new Error("リダイレクト回数が多すぎます。");
  }

  const location = res.headers.get("location");
  if (!location) throw new Error("リダイレクト先を取得できません。");

  const next = new URL(location, fetchUrl).toString();
  await assertSafeUrl(next);

  return fetchPageMetadata(next, redirectCount + 1);
}
    
    if (!res.ok) {
      if (
        xPostUrl &&
        (res.status === 403 || res.status >= 500)
      ) {
        try {
          await res.body?.cancel();
        } catch {}

        const fallback = await fetchXFallback();
        if (fallback) return fallback;
      }

      if (pixivArtworkId && res.status === 403) {
        try {
          await res.body?.cancel();
        } catch {}

        const [pixivTitle, pixivImages] =
          await Promise.all([
            fetchPixivArtworkTitle(pixivArtworkId),
            fetchPixivArtworkImages(pixivArtworkId),
          ]);

        if (pixivTitle || pixivImages.length > 0) {
          return {
            finalUrl: initialUrl.toString(),
            title:
              pixivTitle ||
              "Pixiv 作品ID " + pixivArtworkId,
            thumbnailUrl: pixivImages[0] || "",
            imageCandidates: pixivImages,
          };
        }
      }

      throw new Error(`ページ取得に失敗しました (${res.status})`);
    }

const contentType = (
  res.headers.get("content-type") || ""
).toLowerCase();

const supportedImageTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
];

const mimeType = contentType.split(";")[0].trim();

if (supportedImageTypes.includes(mimeType)) {
  await res.body?.cancel();

  const imageUrl = initialUrl.toString();

  let filename = imageUrl.split("/").pop() || "画像";

  try {
    filename = decodeURIComponent(
      new URL(imageUrl).pathname.split("/").pop() || "画像"
    );
  } catch {
    filename = "画像";
  }

  return {
    finalUrl: imageUrl,
    title: filename.slice(0, 300),
    thumbnailUrl: imageUrl,
    imageCandidates: [imageUrl],
  };
}

if (
  !contentType.includes("text/html") &&
  !contentType.includes("application/xhtml+xml")
) {
  throw new Error("HTMLページではありません。");
}

    const reader = res.body?.getReader();
    if (!reader) throw new Error("ページ本文を取得できません。");

    let total = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_HTML_BYTES) {
          reader.cancel();
          throw new Error("ページサイズが大きすぎます。");
        }
        chunks.push(value);
      }
    }

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    // HTTPヘッダーまたはHTML内のmetaタグから文字コードを判定する。
    // 古い日本語サイトのShift_JIS / Windows-31Jにも対応する。
    let charset = "";

    const headerCharset = contentType.match(
      /charset\s*=\s*["']?\s*([^;"'\s]+)/i,
    );

    if (headerCharset?.[1]) {
      charset = headerCharset[1].toLowerCase();
    }

    if (!charset) {
      // charset宣言部分はASCII文字なので、判定用として先頭部分だけ
      // latin1で読み取る。
      const headBytes = bytes.slice(0, Math.min(bytes.length, 8192));
      const headText = new TextDecoder("latin1").decode(headBytes);

      const metaCharset = headText.match(
        /<meta[^>]+charset\s*=\s*["']?\s*([^"'\s/>;]+)/i,
      );

      const httpEquivCharset = headText.match(
        /<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([^"'\s;>]+)/i,
      );

      charset = (
        metaCharset?.[1] ||
        httpEquivCharset?.[1] ||
        ""
      ).toLowerCase();
    }

    let decoderEncoding = "utf-8";

    if (
      charset === "shift_jis" ||
      charset === "shift-jis" ||
      charset === "sjis" ||
      charset === "windows-31j" ||
      charset === "cp932" ||
      charset === "ms932"
    ) {
      decoderEncoding = "shift_jis";
    } else if (
      charset === "euc-jp" ||
      charset === "euc_jp"
    ) {
      decoderEncoding = "euc-jp";
    } else if (
      charset === "iso-2022-jp"
    ) {
      decoderEncoding = "iso-2022-jp";
    }

    let html: string;

    try {
      html = new TextDecoder(decoderEncoding).decode(bytes);
    } catch {
      // 未対応・不明なcharsetなら従来どおりUTF-8として処理する。
      html = new TextDecoder("utf-8").decode(bytes);
    }

    const page = parseMetadataHtml(html);

    const title =
      htmlAttr(
        page.first("meta", "property", "og:title"),
        "content",
      )?.trim() ||
      htmlAttr(
        page.first("meta", "name", "twitter:title"),
        "content",
      )?.trim() ||
      htmlText(page.first("title")).trim() ||
      initialUrl.hostname;

    const image =
      absoluteUrl(
        htmlAttr(
          page.first("meta", "property", "og:image"),
          "content",
        )?.trim(),
        initialUrl,
      ) ||
      absoluteUrl(
        htmlAttr(
          page.first("meta", "name", "twitter:image"),
          "content",
        )?.trim(),
        initialUrl,
      ) ||
      absoluteUrl(
        htmlAttr(
          page.first("link", "rel", "image_src", true),
          "href",
        )?.trim(),
        initialUrl,
      );

    const candidates = new Set<string>();

    if (image) candidates.add(image);

    for (const el of page.elements("img")) {
      if (candidates.size >= 30) break;

      const values = [
        htmlAttr(el, "src"),
        htmlAttr(el, "data-src"),
        htmlAttr(el, "data-lazy-src"),
        htmlAttr(el, "data-original"),
      ];

      for (const value of values) {
        if (candidates.size >= 30) break;

        const abs = absoluteUrl(
          value?.trim(),
          initialUrl,
        );

        if (abs) {
          candidates.add(abs);
        }
      }

      const srcsets = [
        htmlAttr(el, "srcset"),
        htmlAttr(el, "data-srcset"),
      ];

      for (const srcset of srcsets) {
        if (!srcset) continue;

        for (const part of srcset.split(",")) {
          if (candidates.size >= 30) break;

          const value = part.trim().split(/\s+/)[0];

          const abs = absoluteUrl(value, initialUrl);

          if (abs) {
            candidates.add(abs);
          }
        }
      }
    }

    for (const el of page.elements("source")) {
      if (candidates.size >= 30) break;

      const srcsets = [
        htmlAttr(el, "srcset"),
        htmlAttr(el, "data-srcset"),
      ];

      for (const srcset of srcsets) {
        if (!srcset) continue;

        for (const part of srcset.split(",")) {
          if (candidates.size >= 30) break;

          const value = part.trim().split(/\s+/)[0];

          const abs = absoluteUrl(value, initialUrl);

          if (abs) {
            candidates.add(abs);
          }
        }
      }
    }

    for (const el of page.elements(undefined, "style")) {
      if (candidates.size >= 30) break;

      const style = htmlAttr(el, "style");

      if (!style) continue;

      const matches = style.matchAll(
        /background(?:-image)?\s*:\s*url\((['"]?)(.*?)\1\)/gi
      );

      for (const match of matches) {
        if (candidates.size >= 30) break;

        const abs = absoluteUrl(
          match[2]?.trim(),
          initialUrl,
        );

        if (abs) {
          candidates.add(abs);
        }
      }
    }

    // 古いframesetサイトに対応。
    // トップページ直下のframeを最大3件だけ確認する。
    const frameUrls: string[] = [];

    for (const el of page.elements("frame", "src")) {
      if (frameUrls.length >= 3) break;

      const frameUrl = absoluteUrl(
        htmlAttr(el, "src")?.trim(),
        initialUrl,
      );

      if (frameUrl) {
        frameUrls.push(frameUrl);
      }
    }

    for (const frameUrl of frameUrls) {
      if (candidates.size >= 30) break;

      try {
        // frame先もSSRFチェックしてから取得する。
        await assertSafeUrl(frameUrl);

        const frameImages =
          await fetchFrameImageCandidates(frameUrl);

        for (const frameImage of frameImages) {
          if (candidates.size >= 30) break;
          candidates.add(frameImage);
        }
      } catch {
        // frameを取得できなくても元ページの解析結果は返す。
      }
    }
    
    let finalTitle = title;
    let finalImage = image;

    if (xPostUrl) {
      const normalizedTitle = title.trim().toLowerCase();

      const needsTitle =
        normalizedTitle === "x" ||
        normalizedTitle === "twitter" ||
        normalizedTitle === initialUrl.hostname.toLowerCase() ||
        normalizedTitle === "x.com" ||
        normalizedTitle === "twitter.com";

      const needsImages =
        !image && candidates.size === 0;

      const [xTitle, xImages] = await Promise.all([
        needsTitle
          ? fetchXPostTitle(xPostUrl)
          : Promise.resolve(null),
        needsImages
          ? fetchXPostImages(xPostUrl)
          : Promise.resolve([] as string[]),
      ]);

      if (xTitle) {
        finalTitle = xTitle;
      }

      if (xImages.length > 0) {
        finalImage = xImages[0];

        for (const xImage of xImages) {
          candidates.add(xImage);
        }
      }
    }

    return {
      finalUrl: initialUrl.toString(),
      title: finalTitle.slice(0, 300),
      thumbnailUrl: finalImage,
      imageCandidates: [...candidates]
    };
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") {
      throw new Error("ページ取得がタイムアウトしました。");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
