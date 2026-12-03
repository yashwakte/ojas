/**
 * How long a sign-in, registration or checkout sign-in request may run before the page gives up.
 *
 * The API runs on an instance that can be asleep when a request arrives. Measured on 2026-12-03:
 * 22.7 s before the API answered its first request after an idle spell, and a sign-in does more
 * work than that request (Turnstile check, database, password hash) on a small CPU. The old 35 s
 * ceiling sat inside that range, so a customer arriving at a sleeping API could be told "Server is
 * taking too long" a moment before the server would have signed them in - and their single-use
 * Turnstile token was already spent, so the retry had to start over.
 *
 * 90 s is longer than any cold start Render documents ("about a minute"). The page shows its
 * "still working" hint after a few seconds, so a long wait is never a silent one.
 */
export const AUTH_REQUEST_TIMEOUT_MS = 90_000;
