import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { agoText } from "@/components/OnThisDay";
import { getDayPhotos, getPeopleNames, todayInIsrael } from "@/lib/immich";
import { YearView } from "../../[year]/YearView";

type Props = { params: Promise<{ date: string }>; searchParams: Promise<{ p?: string }> };

function label(date: string) {
  return new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date } = await params;
  return { title: `${label(date)} – המדיה של המשפחה` };
}

/** All the photos from one day, e.g. from the "היום לפני…" row. */
export default async function DayPage({ params, searchParams }: Props) {
  const [{ date }, { p }] = await Promise.all([params, searchParams]);
  if (!/^(19|20)\d\d-\d\d-\d\d$/.test(date)) notFound();
  const [photos, names] = await Promise.all([getDayPhotos(date), getPeopleNames()]);
  if (photos.length === 0) notFound();
  const index = p ? photos.findIndex((x) => x.id === p) : -1;
  const today = todayInIsrael();
  const ago = date.slice(4) === today.slice(4) ? Number(today.slice(0, 4)) - Number(date.slice(0, 4)) : 0;

  return (
    <main className="mx-auto w-full max-w-6xl px-5 pb-12 pt-6 sm:px-8 sm:pt-10">
      <BackLink href="/photos#today" label="לתמונות" />
      <div className="flex flex-wrap items-baseline gap-x-4">
        <h1 className="font-display text-[2.6rem] leading-[1.05] sm:text-6xl">{ago > 0 ? agoText(ago) : label(date)}</h1>
        <span className="text-lg text-muted">
          {ago > 0 ? `${label(date)} · ` : ""}
          {photos.length === 1 ? "תמונה אחת" : `${photos.length.toLocaleString("he-IL")} תמונות`}
        </span>
      </div>
      <YearView
        photos={photos}
        initialIndex={index >= 0 ? index : null}
        basePath={`/photos/day/${date}`}
        label={label(date)}
        people={Object.fromEntries(names)}
      />
    </main>
  );
}
