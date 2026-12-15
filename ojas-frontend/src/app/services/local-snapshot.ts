/**
 * The last copy of a small public list (home posters, campaign banners) kept in this browser, so a
 * returning visitor's home page can draw it before the API has answered.
 *
 * Why it exists: the API runs on a host that sleeps when the site is quiet, and the CDN in front of
 * it only keeps these lists for seconds. So the first visitor after a quiet spell waited for the
 * server to wake - many seconds of an empty hero and no banners - even though their browser already
 * held every picture (uploads are cached for a year). Now the page draws from this copy at once and
 * the API's answer replaces it the moment it lands, so an edit the owner publishes still reaches the
 * customer as soon as the server can say so.
 *
 * Storage can be full, blocked (private modes, embedded browsers) or hold something unreadable;
 * every one of those reads as "no copy", never as an error.
 */
export function readSnapshot<T>(key: string): T[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? (value as T[]) : null;
  } catch {
    return null;
  }
}

export function writeSnapshot<T>(key: string, value: readonly T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked: the next visit simply waits for the API, as before.
  }
}
