import { signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth.service';
import {
  VISIT_SCRIPT_SRC,
  VisitCounterService,
  VisitEvent,
  isLiveShop,
  visitToCount,
} from './visit-counter.service';

const visit = (path: string): VisitEvent => ({
  type: 'pageview',
  url: `https://www.ojasaata.com${path}`,
});

describe('visitToCount', () => {
  it('counts the shop, from the home page through to checkout', () => {
    for (const path of ['/', '/products', '/products/sorghum-flour', '/cart', '/checkout']) {
      expect(visitToCount(visit(path), false)).toEqual(visit(path));
    }
  });

  it('never sends what follows the path, which can hold an order id or a search', () => {
    const cleaned = visitToCount(visit('/checkout?order_id=OJ-1042&token=abc#pay'), false);

    expect(cleaned?.url).toBe('https://www.ojasaata.com/checkout');
  });

  it('leaves out the team: their screens, and any page opened while signed in as staff', () => {
    for (const path of ['/admin', '/admin/orders', '/delivery/orders', '/accept-invite?token=x']) {
      expect(visitToCount(visit(path), false)).withContext(path).toBeNull();
    }
    expect(visitToCount(visit('/products'), true)).toBeNull();
  });

  it('does not mistake a shop page for a staff one', () => {
    expect(visitToCount(visit('/administration-of-flour'), false)).not.toBeNull();
  });

  it('sends nothing when the address cannot be read', () => {
    expect(visitToCount({ type: 'pageview', url: 'not an address' }, false)).toBeNull();
  });
});

describe('VisitCounterService', () => {
  /** A document of its own, so the script tag and the queue never reach the test runner's page. */
  function setUp(role: 'customer' | 'admin' = 'customer') {
    const page = document.implementation.createHTMLDocument('shop');
    const view: { va?: (...params: unknown[]) => void; vaq?: unknown[][] } = {};
    const fake = {
      head: page.head,
      createElement: (tag: string) => page.createElement(tag),
      querySelector: (selector: string) => page.querySelector(selector),
      defaultView: view,
      location: { hostname: 'localhost' },
    };
    const service = Object.create(VisitCounterService.prototype) as VisitCounterService;
    Object.assign(service, {
      document: fake,
      auth: { isAdmin: signal(role === 'admin'), isDelivery: signal(false) },
    });
    return { service, page, view };
  }

  const scripts = (page: Document) => page.querySelectorAll(`script[src="${VISIT_SCRIPT_SRC}"]`);

  it('runs on the live shop only', () => {
    expect(isLiveShop('www.ojasaata.com')).toBeTrue();
    expect(isLiveShop('localhost')).toBeFalse();
    expect(isLiveShop('ojas-git-main.vercel.app')).toBeFalse();

    const { service, page, view } = setUp();
    service.start();

    expect(scripts(page).length).toBe(0);
    expect(view.vaq).toBeUndefined();
  });

  it('has its filter waiting in the queue before the script arrives', () => {
    const { service, page, view } = setUp('admin');
    service.start('www.ojasaata.com');

    expect(scripts(page).length).toBe(1);
    const [name, filter] = view.vaq![0] as [string, (event: VisitEvent) => VisitEvent | null];
    expect(name).toBe('beforeSend');
    expect(filter(visit('/products'))).toBeNull();
  });

  it('adds the script once however often it is started', () => {
    const { service, page } = setUp();
    service.start('www.ojasaata.com');
    service.start('www.ojasaata.com');

    expect(scripts(page).length).toBe(1);
  });

  it('is available from the injector and quiet on this machine', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { isAdmin: signal(false), isDelivery: signal(false) } },
      ],
    });
    TestBed.inject(VisitCounterService).start();

    expect(scripts(TestBed.inject(DOCUMENT)).length).toBe(0);
  });
});
