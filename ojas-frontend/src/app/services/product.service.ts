import { Injectable, InjectionToken, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map, Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  Product,
  CreateProductRequest,
  UpdateProductRequest,
} from '../models/interfaces';
import { packShotSrc } from '../constants/pack-shots';
import { PRODUCT_CATEGORIES, ProductCategory, normalizeCategory } from '../constants/product-categories';

/**
 * Where the build's copy of the catalogue is served, or null where there is none.
 *
 * tools/prerender.mjs writes it as a static file next to the pages, from the same API response it
 * builds the product pages from - so it is exactly as fresh as the site (rebuilt every morning and
 * on every deploy), and it comes from the CDN in well under a second whatever state the API is in.
 * Development and unit tests have no build output, so they have no snapshot.
 */
export const CATALOGUE_SNAPSHOT_URL = new InjectionToken<string | null>('CATALOGUE_SNAPSHOT_URL', {
  providedIn: 'root',
  factory: () => (environment.production ? '/catalogue.json' : null),
});

@Injectable({ providedIn: 'root' })
export class ProductService {
  private readonly snapshotUrl = inject(CATALOGUE_SNAPSHOT_URL);
  /** True once the API itself has answered; from then on the build's snapshot is never applied. */
  private liveLoaded = false;
  /** True while the products on screen are the build's snapshot rather than the API's answer. */
  private showingSnapshot = false;
  private readonly apiUrl = `${environment.apiUrl}/products`;
  private readonly _products = signal<Product[]>([]);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);
  /** Ids the API has told us do not exist, so a product page can say so instead of waiting. */
  private readonly _unknown = signal<ReadonlySet<string>>(new Set());
  /** Ids already fetched individually, so a page that re-renders does not re-request them. */
  private readonly _requested = new Set<string>();

  readonly products = this._products.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  /**
   * The categories that have something in them, in shop order.
   *
   * Every menu, chip rail and tile grid reads this rather than the full list, because an aisle
   * with nothing in it is a dead end: "Premium Atta" sat in every menu for months leading to "No
   * products found". Until the catalogue has arrived the answer is every category, so the menus
   * are never briefly empty.
   */
  readonly categoriesInUse = computed<readonly ProductCategory[]>(() => {
    const products = this._products();
    if (products.length === 0) return PRODUCT_CATEGORIES;
    const used = new Set(products.map((p) => p.category));
    return PRODUCT_CATEGORIES.filter((c) => used.has(c));
  });

  /** How long a tab may go without re-checking the catalogue when it comes back into view. */
  static readonly REFRESH_AFTER_MS = 60_000;
  private lastLoadedAt = 0;
  private bypassCache = false;

  constructor(private http: HttpClient) {
    this.loadProducts();
    this.loadSnapshot();

    // The catalogue is fetched once per tab, and a storefront tab is routinely left open for
    // hours - so a price the owner changed at noon was still the old one in a tab opened that
    // morning, right up until checkout quoted the new one. Coming back to the tab re-checks, at
    // most once a minute; the answer comes from the CDN edge, so it costs the API nothing.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.refreshIfStale();
      });
    }
  }

  /**
   * Loads the catalogue into the shared signal.
   *
   * `bypassCache` is for the admin console. The CDN edge may hold the catalogue for up to about a
   * minute, and an admin who has just saved an edit would be answered from that copy - their own
   * `no-store` response header only governs responses the origin actually gets asked for. A
   * one-off query parameter is a different cache key, so no stored copy at any layer can answer
   * it. The choice is remembered, so the tab-return re-check keeps going round the cache for them
   * too. It is deliberately NOT the default: customers are the traffic the edge cache exists for.
   */
  loadProducts(options?: { bypassCache?: boolean }): void {
    this._loading.set(true);
    this._error.set(null);
    this.bypassCache = options?.bypassCache ?? false;
    // The admin console edits what it shows. A form filled from this morning's snapshot and saved
    // would quietly put back any change made since, so staff wait for the live list instead.
    if (this.bypassCache && this.showingSnapshot) {
      this.showingSnapshot = false;
      this._products.set([]);
    }
    this.http.get<Product[]>(this.apiUrl, { params: this.cacheParams() }).subscribe({
      next: (products) => {
        this.liveLoaded = true;
        this.showingSnapshot = false;
        this._products.set(products.map((product) => this.normalizeProduct(product)));
        this._loading.set(false);
        this.lastLoadedAt = Date.now();
      },
      error: () => {
        // With the build's snapshot already on screen there is still a shop to show, so the
        // failure is not the customer's problem: keep the shelves, and the tab-return re-check
        // tries the API again.
        if (this._products().length === 0 || this.bypassCache) {
          this._error.set('Failed to load products');
        }
        this._loading.set(false);
      },
    });
  }

  /**
   * Puts the build's copy of the catalogue on screen while the API is still answering.
   *
   * WHY. The API runs on an instance that sleeps when the shop is quiet and takes 20-30 s to wake.
   * Every product grid, product page and pack shot used to wait for it: a visitor from an
   * Instagram link stared at empty cards for that long, and most of them left. Shops that feel
   * instant (Blinkit, Swiggy) never let the first paint wait on an origin server.
   *
   * WHAT THE CUSTOMER SEES. This morning's catalogue immediately, then the live one the moment the
   * API answers - which wins whenever it arrives, and from then on the snapshot is ignored. With
   * the API awake that is under a second, so an owner's edit still reaches customers as fast as
   * before. The snapshot can only ever be shown during a cold start, and it can never decide a
   * price: the cart and checkout quote from the API.
   */
  private loadSnapshot(): void {
    if (!this.snapshotUrl) return;
    this.http.get<Product[]>(this.snapshotUrl).subscribe({
      next: (products) => {
        if (this.liveLoaded || this.bypassCache) return;
        if (!Array.isArray(products) || products.length === 0) return;
        this.showingSnapshot = true;
        this._products.set(products.map((product) => this.normalizeProduct(product)));
        this._loading.set(false);
        this._error.set(null);
      },
      // No snapshot (a build without one, or an offline moment) only means waiting for the API,
      // exactly as before it existed.
      error: () => {},
    });
  }

  /**
   * Re-checks the catalogue when a tab comes back into view, so a price the owner changed while
   * the tab sat open is the price the customer sees before checkout, not a surprise at it. Quiet:
   * no loading state, and a failed check keeps the list on screen rather than emptying the shop.
   */
  refreshIfStale(now = Date.now()): void {
    if (this._loading() || now - this.lastLoadedAt < ProductService.REFRESH_AFTER_MS) return;
    this.lastLoadedAt = now;
    this.http.get<Product[]>(this.apiUrl, { params: this.cacheParams() }).subscribe({
      next: (products) => {
        this.liveLoaded = true;
        this.showingSnapshot = false;
        const fresh = products.map((product) => this.normalizeProduct(product));
        // Only swap when something changed, so an unchanged catalogue does not re-render the page.
        if (JSON.stringify(fresh) !== JSON.stringify(this._products())) this._products.set(fresh);
      },
      error: () => {},
    });
  }

  private cacheParams(): { _: number } | undefined {
    return this.bypassCache ? { _: Date.now() } : undefined;
  }

  /**
   * A product by its storefront address: the slug (/products/modak-pith), or the id that links
   * made before slugs carry. The slug is compared without case because the API matches it that
   * way — a shared link typed with capitals must resolve here too, or the page would wait forever
   * for a product it already holds.
   */
  getProduct(key: string): Product | undefined {
    const slug = key.toLowerCase();
    return this._products().find((p) => p.id === key || (!!p.slug && p.slug.toLowerCase() === slug));
  }

  /**
   * Makes sure one product is in hand, fetching just that one if the catalogue has not arrived.
   *
   * A product page opened directly — a shared link, a bookmark, a search result — used to render
   * "Product Not Found" while the catalogue request was still in flight, and only then flip to the
   * real page. The product was never missing; the page simply could not tell "we have not looked
   * yet" apart from "we looked and there is nothing", because both are an absence from a list.
   *
   * So there are three states now, not two, and this drives them. Asking for one product by id is
   * also markedly less to wait for than the whole catalogue on a phone: the page can be drawn from
   * a single small response while the full list arrives behind it for the rail at the bottom.
   */
  ensureProduct(id: string): void {
    if (!id || this.getProduct(id) || this._requested.has(id)) return;
    this._requested.add(id);

    this.http.get<Product>(`${this.apiUrl}/${id}`).subscribe({
      next: (product) => {
        const normalized = this.normalizeProduct(product);
        this._products.update((products) =>
          products.some((p) => p.id === normalized.id)
            ? products.map((p) => (p.id === normalized.id ? normalized : p))
            : [...products, normalized],
        );
      },
      // A 404 is an answer: this id is not a product, and the page should say so rather than
      // spinning forever. Anything else is treated the same way — after a failed direct fetch
      // there is nothing further this page can do but tell the truth.
      error: () => this._unknown.update((ids) => new Set(ids).add(id)),
    });
  }

  /** True once we have asked the API about this id and been told there is no such product. */
  isUnknown(id: string): boolean {
    return this._unknown().has(id);
  }

  getByCategory(category: string): Product[] {
    return this._products().filter((p) => p.category === category);
  }

  getBestsellers(limit = 6): Observable<Product[]> {
    return this.http
      .get<Product[]>(`${this.apiUrl}/bestsellers`, { params: { limit } })
      .pipe(map((products) => products.map((product) => this.normalizeProduct(product))));
  }

  /** Admin-only: tracked products at or below their low-stock threshold. */
  getLowStock(): Observable<Product[]> {
    return this.http
      .get<Product[]>(`${this.apiUrl}/low-stock`)
      .pipe(map((products) => products.map((product) => this.normalizeProduct(product))));
  }

  createProduct(request: CreateProductRequest): Observable<Product> {
    return this.http.post<Product>(this.apiUrl, request).pipe(
      map((product) => this.normalizeProduct(product)),
      tap((product) => this._products.update((products) => [...products, product])),
    );
  }

  updateProduct(request: UpdateProductRequest): Observable<Product> {
    return this.http.patch<Product>(`${this.apiUrl}/${request.id}`, request).pipe(
      map((product) => this.normalizeProduct(product)),
      tap((product) =>
        this._products.update((products) =>
          products.map((current) => (current.id === product.id ? product : current)),
        ),
      ),
    );
  }

  deleteProduct(id: string): Observable<void> {
    return this.http
      .delete<void>(`${this.apiUrl}/${id}`)
      .pipe(tap(() => this._products.update((products) => products.filter((product) => product.id !== id))));
  }

  clearError(): void {
    this._error.set(null);
  }

  /** Public because a basket fetched from the server carries products too, and they must come out
   * the same as every other product in the app - same defaults, same pack-shot revision. */
  normalizeProduct(product: Product): Product {
    return {
      ...product,
      // Retired category names are translated here, at the one point every product enters the
      // app, so a product the API has not yet moved still appears in the right aisle - and an
      // admin who saves it writes the new name back.
      category: normalizeCategory(product.category),
      discount: product.discount ?? 0,
      // Stamped with the pack-shot revision here, at the single point every product enters the
      // app, so a re-shoot reaches customers who already have the old file cached. Every screen
      // that shows a product — card, detail page, lightbox, cart, checkout, orders, admin — reads
      // its image from this list, so doing it once here is doing it everywhere. See packShotSrc.
      imageUrl: packShotSrc(product.imageUrl ?? ''),
      galleryImageUrls: (product.galleryImageUrls ?? []).map(packShotSrc),
      isAvailable: product.isAvailable ?? true,
      // Absent on every document written before listing existed, and those are all real products
      // the shop has been selling — so the default has to be "listed", never the other way round.
      isListed: product.isListed ?? true,
      // undefined (field absent on older documents) must normalise to null —
      // "not tracked" — and never to 0, which would read as out of stock.
      stockQuantity: product.stockQuantity ?? null,
      lowStockThreshold: product.lowStockThreshold ?? 5,
      ingredients: product.ingredients || 'See the product description for ingredient details.',
      benefits: product.benefits || 'See the product description for nutritional and usage benefits.',
      storageInfo: product.storageInfo || 'Store in a cool, dry place in an airtight container.',
      updatedAt: product.updatedAt ?? product.createdAt,
    };
  }
}
