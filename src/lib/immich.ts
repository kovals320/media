import "server-only";
import { unstable_cache } from "next/cache";
import { accessHeaders } from "@/lib/access";

// Photos come from the family Immich server (external libraries, one per year).
// Results are cached for an hour; the admin "refresh" button clears them.
export const IMMICH_CACHE_TAG = "immich";
const HOUR = 3600;

export type YearSummary = {
  libraryId: string;
  year: string;
  count: number | null;
  coverId: string | null;
};

export type Photo = {
  id: string;
  w: number | null;
  h: number | null;
  t: string | null; // local date-time the photo was taken
  pp?: string[]; // ids of the named people in the photo
  a?: number; // when it was added to Immich, in seconds since 1970 (for "new" labels)
};

export type PersonSummary = { id: string; name: string; count: number; coverId: string };

function config() {
  const base = process.env.IMMICH_URL?.replace(/\/$/, "");
  const key = process.env.IMMICH_API_KEY;
  if (!base || !key) throw new Error("IMMICH_URL / IMMICH_API_KEY are not set");
  return { base, key };
}

async function immich<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const { base, key } = config();
  const res = await fetch(`${base}${path}`, {
    method: init?.method ?? "GET",
    headers: { ...accessHeaders(), "x-api-key": key, Accept: "application/json", "Content-Type": "application/json" },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const err = new Error(`Immich ${path} failed with ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

type Library = { id: string; name: string };
type SearchItem = {
  id: string;
  type: string;
  width?: number | null;
  height?: number | null;
  localDateTime?: string | null;
  fileCreatedAt?: string | null;
  fileModifiedAt?: string | null;
  createdAt?: string | null; // when Immich added it
  originalFileName?: string | null;
  libraryId?: string | null; // null for photos uploaded through Immich itself
  isTrashed?: boolean;
  isFavorite?: boolean;
  visibility?: string;
  exifInfo?: { make?: string | null; model?: string | null } | null;
  people?: { id: string; name?: string | null; isHidden?: boolean }[] | null;
};
type SearchResponse = { assets: { items: SearchItem[]; nextPage: string | null } };

/** A photo as stored in our cache: which folder (year library) it's in and when it was taken. */
type CatalogPhoto = Photo & { folder: string; file: string; fav: boolean };
/** One year folder: its photos, plus the names of the people who appear in them. */
type FolderData = { photos: CatalogPhoto[]; names: [string, string][] };

const isYear = (name: string) => /^(19|20)\d\d$/.test(name.trim());

// Only the year folders (external libraries) are shown, never other uploads such as phone backups.
const listYearLibraries = unstable_cache(
  async () => {
    const libs = await immich<Library[]>("/api/libraries");
    return libs.filter((l) => isYear(l.name)).map((l) => ({ id: l.id, folder: l.name.trim() }));
  },
  ["immich-libraries-v4"],
  { revalidate: HOUR, tags: [IMMICH_CACHE_TAG] },
);

function visible(item: SearchItem) {
  return item.type === "IMAGE" && !item.isTrashed && item.visibility !== "hidden" && item.visibility !== "locked";
}

// Photos with no real capture date (e.g. WhatsApp, which strips it) get the date
// written in their file name instead of the date the file was copied.
// Set to false to go back to Immich's date only.
const USE_FILENAME_DATES = true;

const pad = (n: number, len = 2) => String(n).padStart(len, "0");

/** A capture date written in a file name, e.g. IMG-20260219-WA0012.jpg or PXL_20260727_153444908.jpg. */
export function dateFromFileName(name: string): string | null {
  // WhatsApp: date only; the WA counter keeps that day's photos in order.
  const wa = name.match(/(?:^|\D)((?:19|20)\d{2})(\d{2})(\d{2})-WA(\d{1,5})/i);
  if (wa) {
    const [, y, m, d, n] = wa;
    const seq = Math.min(Number(n), 86399);
    return `${y}-${m}-${d}T${pad(Math.floor(seq / 3600))}:${pad(Math.floor((seq % 3600) / 60))}:${pad(seq % 60)}.000Z`;
  }
  // Date and time: PXL_20260727_153444908, IMG_20260727_153444, Screenshot_20260727-153444, 20260727_153444
  const dt = name.match(/(?:^|\D)((?:19|20)\d{2})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/);
  if (dt) {
    const [, y, m, d, hh, mm, ss] = dt;
    return `${y}-${m}-${d}T${hh}:${mm}:${ss}.000Z`;
  }
  // Date only: IMG-20260219, Photo_20260219
  const d8 = name.match(/(?:^|\D)((?:19|20)\d{2})(\d{2})(\d{2})(?:\D|$)/);
  if (d8) {
    const [, y, m, d] = d8;
    return `${y}-${m}-${d}T12:00:00.000Z`;
  }
  return null;
}

const israelTime = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * A WhatsApp-style name gives only the day. If the file was saved on that same
 * day (Israel time), use the file's time too, so that day's photos are in the
 * order they were taken. If it was saved on another day, keep the name's date.
 */
function withFileTime(fromName: string, fileModifiedAt: string | null | undefined) {
  if (!fileModifiedAt) return fromName;
  const d = new Date(fileModifiedAt);
  if (Number.isNaN(d.getTime())) return fromName;
  const parts = Object.fromEntries(israelTime.formatToParts(d).map((x) => [x.type, x.value]));
  const local = `${parts.year}-${parts.month}-${parts.day}`;
  if (local !== fromName.slice(0, 10)) return fromName;
  return `${local}T${parts.hour}:${parts.minute}:${parts.second}.000Z`;
}

function isValidDate(iso: string) {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return false;
  return iso.startsWith(t.toISOString().slice(0, 10)); // rejects e.g. 2026-02-31
}

/**
 * Photos uploaded through Immich itself (web "Upload" or the phone app) are not in
 * a year folder: Immich keeps them in its own storage. They are shown too, each in the
 * year it was taken. Found by their storage path (".../upload/..." or, with Immich's
 * storage template, ".../library/..."), keeping only those that belong to no library.
 */
export const UPLOADS = "uploads";
const UPLOAD_PATHS = ["/upload/", "/library/"];

async function searchAll(filter: Record<string, unknown>, withExif: boolean): Promise<SearchItem[]> {
  const items: SearchItem[] = [];
  let page: number | null = 1;
  while (page) {
    const res: SearchResponse = await immich<SearchResponse>("/api/search/metadata", {
      method: "POST",
      body: { ...filter, type: "IMAGE", size: 1000, page, withExif, withPeople: true },
    });
    items.push(...res.assets.items);
    const next: number = res.assets.nextPage ? Number(res.assets.nextPage) : NaN;
    page = Number.isFinite(next) ? next : null;
  }
  return items;
}

async function folderItems(libraryId: string, withExif: boolean): Promise<SearchItem[]> {
  if (libraryId !== UPLOADS) return searchAll({ libraryId }, withExif);
  const byId = new Map<string, SearchItem>();
  for (const path of UPLOAD_PATHS) {
    for (const item of await searchAll({ originalPath: path }, withExif)) {
      if (!item.libraryId) byId.set(item.id, item);
    }
  }
  return [...byId.values()];
}

// Every photo in one year folder (cached per folder to keep each cache entry small).
const getFolderData = unstable_cache(
  async (libraryId: string, folder: string): Promise<FolderData> => {
    const useFileName = USE_FILENAME_DATES;
    const photos: CatalogPhoto[] = [];
    const names = new Map<string, string>();
    {
      for (const item of await folderItems(libraryId, useFileName)) {
        if (!visible(item)) continue;
        let t = item.localDateTime ?? item.fileCreatedAt ?? null;
        if (useFileName) {
          // A camera wrote real capture info: trust it. Otherwise prefer the name's date.
          const hasCamera = Boolean(item.exifInfo?.make || item.exifInfo?.model);
          const fromName = item.originalFileName ? dateFromFileName(item.originalFileName) : null;
          if (!hasCamera && fromName && isValidDate(fromName)) t = withFileTime(fromName, item.fileModifiedAt);
        }
        // Only people given a name in Immich (and not hidden there) are shown.
        const pp: string[] = [];
        for (const person of item.people ?? []) {
          const name = person.name?.trim();
          if (!name || person.isHidden) continue;
          names.set(person.id, name);
          if (!pp.includes(person.id)) pp.push(person.id);
        }
        photos.push({
          id: item.id,
          w: item.width ?? null,
          h: item.height ?? null,
          t,
          folder,
          file: item.originalFileName ?? "",
          fav: Boolean(item.isFavorite),
          ...(pp.length > 0 ? { pp } : {}),
          ...(item.createdAt ? { a: Math.floor(Date.parse(item.createdAt) / 1000) || undefined } : {}),
        });
      }
    }
    return { photos, names: [...names.entries()] };
  },
  ["immich-folder-data-v11"],
  { revalidate: HOUR, tags: [IMMICH_CACHE_TAG] },
);

async function getFolders(): Promise<FolderData[]> {
  const libs = await listYearLibraries();
  return Promise.all([
    ...libs.map((l) => getFolderData(l.id, l.folder)),
    // Uploaded through Immich: shown in the year each photo was taken.
    getFolderData(UPLOADS, UPLOADS).catch((): FolderData => ({ photos: [], names: [] })),
  ]);
}

async function getCatalog(): Promise<CatalogPhoto[]> {
  return (await getFolders()).flatMap((f) => f.photos);
}

/** Names of everyone who appears in the year folders, by person id. */
export async function getPeopleNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const f of await getFolders()) for (const [id, name] of f.names) names.set(id, name);
  return names;
}

/** The year a photo belongs to: the year it was taken, or its folder if it has no date. */
function photoYear(p: CatalogPhoto) {
  const y = p.t?.slice(0, 4);
  if (y && /^\d{4}$/.test(y)) return y;
  // An uploaded photo with no date at all: the year it was uploaded.
  if (p.folder === UPLOADS) return String(new Date((p.a ?? 0) * 1000).getUTCFullYear());
  return p.folder;
}

const strip = ({ id, w, h, t, pp, a }: CatalogPhoto): Photo => ({ id, w, h, t, ...(pp ? { pp } : {}), ...(a ? { a } : {}) });

/**
 * Photos added to Immich in the last few months, grouped by minute and year:
 * [minute (seconds since 1970), year, how many]. Small enough to send to every visitor,
 * who then counts what was added since their last visit.
 */
export async function getRecentAdditions(days = 120): Promise<[number, string, number][]> {
  const from = Math.floor(Date.now() / 1000) - days * 86400;
  const buckets = new Map<string, number>();
  for (const p of await getCatalog()) {
    if (!p.a || p.a < from) continue;
    const key = `${Math.floor(p.a / 60) * 60}|${photoYear(p)}`;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return [...buckets.entries()].map(([k, n]) => {
    const [m, y] = k.split("|");
    return [Number(m), y, n] as [number, string, number];
  });
}

/** Days since 1970 in Israel time, so the chosen cover changes once a day at midnight. */
function dayNumber() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
  return Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
}

/**
 * A year's cover: a photo marked as favorite (heart) in Immich. With several
 * favorites, a different one each day. Without favorites, a fixed photo.
 */
function pickCover(photos: CatalogPhoto[]) {
  const favs = photos.filter((p) => p.fav).sort((a, b) => a.id.localeCompare(b.id));
  if (favs.length > 0) return favs[dayNumber() % favs.length].id;
  return photos[Math.floor(photos.length * 0.37)]?.id ?? null;
}

export async function getYears(): Promise<YearSummary[]> {
  const catalog = await getCatalog();
  const byYear = new Map<string, CatalogPhoto[]>();
  for (const p of catalog) {
    const y = photoYear(p);
    const list = byYear.get(y);
    if (list) list.push(p);
    else byYear.set(y, [p]);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => Number(b) - Number(a)) // newest year first
    .map(([year, photos]) => ({
      libraryId: year,
      year,
      count: photos.length,
      coverId: pickCover(photos),
    }));
}

export async function getYearPhotos(year: string): Promise<Photo[] | null> {
  const catalog = await getCatalog();
  const photos = catalog.filter((p) => photoYear(p) === year);
  if (photos.length === 0) return null;
  // Newest first within the year.
  photos.sort((a, b) => (b.t ?? "").localeCompare(a.t ?? ""));
  return photos.map(strip);
}

export type FolderMismatch = {
  folder: string;
  total: number;
  photos: { id: string; file: string; taken: string | null; year: string }[];
};

/** Photos whose folder year differs from the year they were taken (shown on the admin page). */
export async function getFolderMismatches(): Promise<FolderMismatch[]> {
  const catalog = await getCatalog();
  const byFolder = new Map<string, FolderMismatch>();
  for (const p of catalog) {
    if (p.folder === UPLOADS) continue; // uploaded photos have no year folder
    let entry = byFolder.get(p.folder);
    if (!entry) {
      entry = { folder: p.folder, total: 0, photos: [] };
      byFolder.set(p.folder, entry);
    }
    entry.total++;
    const y = photoYear(p);
    if (y !== p.folder) entry.photos.push({ id: p.id, file: p.file, taken: p.t, year: y });
  }
  return [...byFolder.values()]
    .filter((f) => f.photos.length > 0)
    .sort((a, b) => Number(b.folder) - Number(a.folder))
    .map((f) => ({ ...f, photos: f.photos.sort((a, b) => (a.taken ?? "").localeCompare(b.taken ?? "")) }));
}

/** Everyone named in Immich who appears in the photos, most photos first. */
export async function getPeople(): Promise<PersonSummary[]> {
  const [catalog, names] = await Promise.all([getCatalog(), getPeopleNames()]);
  const byPerson = new Map<string, CatalogPhoto[]>();
  for (const p of catalog) {
    for (const id of p.pp ?? []) {
      const list = byPerson.get(id);
      if (list) list.push(p);
      else byPerson.set(id, [p]);
    }
  }
  return [...byPerson.entries()]
    .filter(([id]) => names.has(id))
    .map(([id, photos]) => {
      // Until the key can read face pictures, prefer a photo of this person alone.
      const solo = photos.filter((p) => p.pp?.length === 1);
      return { id, name: names.get(id)!, count: photos.length, coverId: pickCover(solo.length > 0 ? solo : photos)! };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "he"));
}

/** All photos of one person, newest first. */
export async function getPersonPhotos(personId: string): Promise<{ name: string; photos: Photo[] } | null> {
  const [catalog, names] = await Promise.all([getCatalog(), getPeopleNames()]);
  const name = names.get(personId);
  if (!name) return null;
  const photos = catalog.filter((p) => p.pp?.includes(personId));
  if (photos.length === 0) return null;
  photos.sort((a, b) => (b.t ?? "").localeCompare(a.t ?? ""));
  return { name, photos: photos.map(strip) };
}

/** The face picture Immich made for a person (needs the person.read permission on the key). */
export async function fetchPersonThumbnail(personId: string) {
  if (!UUID.test(personId)) return null;
  const { base, key } = config();
  const res = await fetch(`${base}/api/people/${personId}/thumbnail`, {
    headers: { ...accessHeaders(), "x-api-key": key },
    cache: "no-store",
  });
  if (!res.ok || !res.body) return null;
  return { body: res.body, type: res.headers.get("content-type") ?? "image/jpeg" };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fetches a resized copy of a photo from Immich (never the original file). */
export async function fetchPhotoImage(id: string, size: "thumbnail" | "preview") {
  if (!UUID.test(id)) return null;
  const { base, key } = config();
  const res = await fetch(`${base}/api/assets/${id}/thumbnail?size=${size}`, {
    headers: { ...accessHeaders(), "x-api-key": key },
    cache: "no-store",
  });
  if (!res.ok || !res.body) return null;
  return { body: res.body, type: res.headers.get("content-type") ?? "image/jpeg" };
}

type ImmichPersonRow = { id: string; name?: string | null; isHidden?: boolean };

/**
 * Face groups Immich found but nobody has named yet (people hidden in Immich are
 * left out), in Immich's own order: the groups with the most photos first.
 */
export const getUnnamedPeople = unstable_cache(
  async (): Promise<string[]> => {
    const ids: string[] = [];
    for (let page = 1; page < 50; page++) {
      const res = await immich<{ people: ImmichPersonRow[]; hasNextPage?: boolean }>(
        `/api/people?size=1000&page=${page}&withHidden=false`,
      );
      for (const p of res.people) if (!p.isHidden && !p.name?.trim()) ids.push(p.id);
      if (!res.hasNextPage || res.people.length === 0) break;
    }
    return ids;
  },
  ["immich-unnamed-people-v1"],
  { revalidate: HOUR, tags: [IMMICH_CACHE_TAG] },
);

/** One person as Immich has it now (null if not found). */
export async function getImmichPerson(personId: string): Promise<ImmichPersonRow | null> {
  if (!UUID.test(personId)) return null;
  try {
    return await immich<ImmichPersonRow>(`/api/people/${personId}`);
  } catch {
    return null;
  }
}

/** A few photos of a face group, to help recognise who it is. */
export async function getPersonSamplePhotos(personId: string, count = 6): Promise<string[]> {
  if (!UUID.test(personId)) return [];
  const res = await immich<SearchResponse>("/api/search/metadata", {
    method: "POST",
    body: { personIds: [personId], type: "IMAGE", size: count * 2, page: 1 },
  });
  return res.assets.items.filter(visible).slice(0, count).map((a) => a.id);
}

// ---- "היום לפני…": photos taken on today's date in earlier years ----

export type OnThisDay = { date: string; year: string; yearsAgo: number; count: number; coverId: string | null };

/** Today's date in Israel, as YYYY-MM-DD. */
export function todayInIsrael() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
}

/** One entry per earlier year that has photos taken on today's day and month, most recent first. */
export async function getOnThisDay(): Promise<OnThisDay[]> {
  const today = todayInIsrael();
  const thisYear = Number(today.slice(0, 4));
  const monthDay = today.slice(4, 10); // "-11-30"
  const byYear = new Map<string, CatalogPhoto[]>();
  for (const p of await getCatalog()) {
    if (!p.t || p.t.slice(4, 10) !== monthDay) continue;
    const year = p.t.slice(0, 4);
    if (Number(year) >= thisYear) continue;
    const list = byYear.get(year);
    if (list) list.push(p);
    else byYear.set(year, [p]);
  }
  return [...byYear.entries()]
    .map(([year, list]) => ({
      date: `${year}${monthDay}`,
      year,
      yearsAgo: thisYear - Number(year),
      count: list.length,
      coverId: pickCover(list),
    }))
    .sort((a, b) => a.yearsAgo - b.yearsAgo);
}

/** Every photo taken on one day (YYYY-MM-DD), in the order taken. */
export async function getDayPhotos(date: string): Promise<Photo[]> {
  if (!/^(19|20)\d\d-\d\d-\d\d$/.test(date)) return [];
  return (await getCatalog())
    .filter((p) => p.t?.startsWith(date))
    .sort((a, b) => (a.t ?? "").localeCompare(b.t ?? ""))
    .map(strip);
}
