import RegisterPageClient from "@/components/RegisterPageClient";

function normalizeKindleShareUrl(url: string): string {
  try {
    const parsed = new URL(url);

    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "read.amazon.co.jp" ||
      parsed.pathname !== "/kp/kshare"
    ) {
      return url;
    }

    const asin = parsed.searchParams.get("asin");

    if (!asin || !/^[A-Z0-9]{10}$/i.test(asin)) {
      return url;
    }

    return `https://www.amazon.co.jp/dp/${asin.toUpperCase()}`;
  } catch {
    return url;
  }
}

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{
    url?: string;
    text?: string;
    title?: string;
  }>;
}) {
  const params = await searchParams;

  const sharedText = [
    params.url,
    params.text,
    params.title,
  ]
    .filter(Boolean)
    .join(" ");

  // 共有された文章に含まれるURLをすべて抽出
  const sharedUrls =
    sharedText.match(/https?:\/\/[^\s<>"']+/g) ?? [];

  // Kindle共有URLがあれば最優先する
  const kindleShareUrl = sharedUrls.find((candidate) => {
    return normalizeKindleShareUrl(candidate) !== candidate;
  });

  // Kindle共有URLがない場合は従来どおり最初のURLを使う
  const selectedUrl =
    kindleShareUrl ?? sharedUrls[0] ?? "";

  const initialUrl = normalizeKindleShareUrl(selectedUrl);

  return (
    <>
      <h1>新規登録</h1>
      <RegisterPageClient
        initialUrl={initialUrl}
        initialTitle={params.title ?? ""}
      />
    </>
  );
}