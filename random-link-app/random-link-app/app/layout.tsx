import "./globals.css";
import Menu from "@/components/Menu";
import type { ReactNode } from "react";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import DownloadToastProvider from "@/components/DownloadToastProvider";

export const metadata = {
  title: "Random Link",
  description: "登録したURLをランダムに表示するリンクコレクション",
};

export default function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
return (
  <html lang="ja">
    <body>
      <DownloadToastProvider>
        <ServiceWorkerRegister />

        <header className="header">
          <Menu />

          <div className="brand" aria-label="Random Link">
            RandomLink
          </div>
        </header>

        <main className="container">{children}</main>
      </DownloadToastProvider>
    </body>
  </html>
);
}