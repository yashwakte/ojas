import { Injectable, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { SITE_URL } from '../constants/seo';
import { AuthService } from './auth.service';

/** Served by Vercel on our own domain, so the site's content security policy already allows it. */
export const VISIT_SCRIPT_SRC = '/_vercel/insights/script.js';

/** Screens only the team opens. A page view of these says nothing about customers. */
const STAFF_PATHS = ['/admin', '/delivery', '/accept-invite'];

export interface VisitEvent {
  type: string;
  url: string;
}

type VisitQueue = ((...params: unknown[]) => void) | undefined;

interface VisitWindow {
  va?: VisitQueue;
  vaq?: unknown[][];
}

/**
 * What is allowed to leave the browser for one page view, or null to count nothing.
 *
 * Only the page's path is ever sent. The part after "?" or "#" can hold an order id, an invite
 * token or something typed into search, and none of that is needed to count a visit.
 */
export function visitToCount(event: VisitEvent, staffSignedIn: boolean): VisitEvent | null {
  if (staffSignedIn) return null;

  let page: URL;
  try {
    page = new URL(event.url);
  } catch {
    return null;
  }
  if (STAFF_PATHS.some((path) => page.pathname === path || page.pathname.startsWith(`${path}/`))) {
    return null;
  }
  return { ...event, url: page.origin + page.pathname };
}

/** Counting runs on the live shop only, never on a developer's machine or a preview. */
export function isLiveShop(hostname: string): boolean {
  return hostname === new URL(SITE_URL).hostname;
}

/**
 * Counts page visits with Vercel Web Analytics, which sets no cookie. The numbers are read in the
 * Vercel dashboard under Analytics: how many people came, from where, and how far they got
 * (product, cart, checkout).
 *
 * The script follows the address bar by itself, so nothing here listens to the Router. It keeps
 * the setup in the app's own code because the content security policy blocks the inline snippet
 * Vercel suggests.
 */
@Injectable({ providedIn: 'root' })
export class VisitCounterService {
  private readonly document = inject(DOCUMENT);
  private readonly auth = inject(AuthService);

  start(hostname = this.document.location.hostname): void {
    if (!isLiveShop(hostname)) return;
    if (this.document.querySelector(`script[src="${VISIT_SCRIPT_SRC}"]`)) return;

    // The script replays this queue when it arrives, so the filter is in place before the first
    // page view is sent.
    const view = this.document.defaultView as unknown as VisitWindow;
    view.va ??= (...params: unknown[]) => (view.vaq ??= []).push(params);
    view.va('beforeSend', (event: VisitEvent) =>
      visitToCount(event, this.auth.isAdmin() || this.auth.isDelivery()),
    );

    const script = this.document.createElement('script');
    script.src = VISIT_SCRIPT_SRC;
    script.defer = true;
    this.document.head.appendChild(script);
  }
}
