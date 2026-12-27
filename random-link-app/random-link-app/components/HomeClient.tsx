"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import RandomGrid from "@/components/RandomGrid";
import {
  getClientGenres,
  getRandomClientLinks,
  getClientLinksByIds,
} from "@/lib/client-db";

type Props = {
  selectedGenre?: string;
  refreshKey?: string;
};

export default function HomeClient({
  selectedGenre,
  refreshKey,
}: Props) {
  const [genres, setGenres] = useState<string[]>([]);
  const [items, setItems] = useState<
    Awaited<ReturnType<typeof getRandomClientLinks>>
  >([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const genreItems = await getClientGenres();
      let randomItems:
        Awaited<ReturnType<typeof getRandomClientLinks>>
        | undefined;

      const savedOrder = sessionStorage.getItem(
        "randomLinkHomeCardOrder"
      );

      if (savedOrder) {
        sessionStorage.removeItem(
          "randomLinkHomeCardOrder"
        );

        try {
          const saved = JSON.parse(savedOrder) as {
            genre: string | null;
            ids: number[];
          };

          if (
            saved.genre === (selectedGenre ?? null) &&
            Array.isArray(saved.ids) &&
            saved.ids.every(
              (id) => Number.isSafeInteger(id)
            )
          ) {
            const savedLinks =
              await getClientLinksByIds(saved.ids);

            randomItems = savedLinks.filter((link) => {
              if (
                selectedGenre &&
                selectedGenre !== "ALL"
              ) {
                return (
                  link.genre === selectedGenre &&
                  (link.show_in_genre ?? link.enabled) === 1
                );
              }

              return (
                (link.show_in_all ?? link.enabled) === 1
              );
            });
          }
        } catch {
          // 復元できない場合は通常のランダム表示を使用
        }
      }

      if (randomItems === undefined) {
        randomItems = await getRandomClientLinks(
          30,
          selectedGenre
        );
      }

      setGenres(genreItems);
      setItems(randomItems);
      setLoading(false);
    }

    load();
}, [selectedGenre, refreshKey]);

  if (loading) {
    return null;
  }

  return (
    <>
      <nav className="genreTabs">
        <Link
          href="/"
          className={`genreTab ${
            !selectedGenre ? "active" : ""
          }`}
        >
          ALL
        </Link>

        {genres.map((genre) => (
          <Link
            key={genre}
            href={`/?genre=${encodeURIComponent(
              genre
            )}`}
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

      <RandomGrid
        items={items}
        genre={selectedGenre}
      />
    </>
  );
}