import Link from "next/link";
import type { OnThisDay } from "@/lib/immich";

export const agoText = (n: number) => (n === 1 ? "לפני שנה" : n === 2 ? "לפני שנתיים" : `לפני ${n} שנים`);
const countText = (n: number) => (n === 1 ? "תמונה אחת" : `${n.toLocaleString("he-IL")} תמונות`);

/** Photos page: a card for each earlier year with photos from today's date. */
export function OnThisDayRow({ days }: { days: OnThisDay[] }) {
  if (days.length === 0) return null;
  const today = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", timeZone: "Asia/Jerusalem" }).format(new Date());
  return (
    <section id="today" className="mt-8 scroll-mt-6" aria-labelledby="today-h">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <h2 id="today-h" className="font-display text-2xl sm:text-3xl">היום לפני…</h2>
        <span className="text-muted">{today}</span>
      </div>
      <ul className="-mx-5 flex gap-3 overflow-x-auto px-5 pb-2 [scrollbar-width:thin] sm:-mx-8 sm:px-8">
        {days.map((d) => (
          <li key={d.date} className="w-36 shrink-0 sm:w-44">
            <Link href={`/photos/day/${d.date}`} className="group block">
              <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-sun/30">
                {d.coverId && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/photo/${d.coverId}/thumb`}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                  />
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-3 pt-10 text-white">
                  <p className="font-display text-lg leading-tight">{agoText(d.yearsAgo)}</p>
                  <p className="text-sm text-white/80">{d.year}</p>
                </div>
              </div>
              <p className="mt-1.5 text-sm text-muted">{countText(d.count)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Home page: a small strip pointing to today's memories. */
export function OnThisDayStrip({ days }: { days: OnThisDay[] }) {
  if (days.length === 0) return null;
  const first = days[0];
  const total = days.reduce((n, d) => n + d.count, 0);
  const href = days.length === 1 ? `/photos/day/${first.date}` : "/photos#today";
  const title = days.length === 1 ? `היום ${agoText(first.yearsAgo)}` : `היום לפני… · ${days.length} שנים`;
  return (
    <Link
      href={href}
      className="group mb-5 flex items-center gap-3 rounded-2xl bg-white px-3 py-2.5 shadow-sm ring-1 ring-ink/5 transition-colors hover:bg-sun/10"
    >
      <span aria-hidden className="flex shrink-0 -space-x-3 space-x-reverse">
        {days.slice(0, 3).map((d) =>
          d.coverId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={d.date} src={`/api/photo/${d.coverId}/thumb`} alt="" className="h-12 w-12 rounded-xl bg-sun/30 object-cover ring-2 ring-white" />
          ) : null,
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-muted">
          {total === 1 ? "תמונה אחת" : `${total.toLocaleString("he-IL")} תמונות`} מהתאריך הזה
        </span>
      </span>
      <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5 shrink-0 fill-none stroke-current stroke-2 text-muted transition-transform group-hover:-translate-x-1">
        <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Link>
  );
}
