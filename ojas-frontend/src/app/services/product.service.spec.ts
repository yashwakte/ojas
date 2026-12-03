import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CATALOGUE_SNAPSHOT_URL, ProductService } from './product.service';
import { environment } from '../../environments/environment';
import { Product } from '../models/interfaces';

describe('ProductService', () => {
  let service: ProductService;
  let httpMock: HttpTestingController;

  const rawProduct: any = {
    id: 'p1',
    name: 'Bajra Flour',
    description: 'desc',
    price: 100,
    category: 'Everyday Flours',
    weight: '500g',
    createdAt: '2024-01-01',
    // discount, imageUrl, galleryImageUrls, isAvailable, ingredients, benefits, storageInfo, updatedAt omitted
  };

  const fullProduct: Product = {
    id: 'p2',
    name: 'Ragi Flour',
    description: 'desc2',
    price: 200,
    discount: 10,
    category: 'Health & Nutrition',
    imageUrl: '/images/ragi.jpg',
    galleryImageUrls: ['/images/g1.jpg'],
    weight: '1kg',
    isAvailable: false,
    isListed: true,
    stockQuantity: null,
    lowStockThreshold: 5,
    ingredients: 'Ragi',
    benefits: 'Iron rich',
    storageInfo: 'Cool place',
    createdAt: '2024-02-01',
    updatedAt: '2024-03-01',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ProductService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  function flushInitialLoad(products: any[] = []) {
    const req = httpMock.expectOne(environment.apiUrl + '/products');
    expect(req.request.method).toBe('GET');
    req.flush(products);
  }

  it('calls loadProducts on construction and normalizes missing optional fields', () => {
    flushInitialLoad([rawProduct]);
    const products = service.products();
    expect(products.length).toBe(1);
    expect(products[0].discount).toBe(0);
    expect(products[0].imageUrl).toBe('');
    expect(products[0].galleryImageUrls).toEqual([]);
    expect(products[0].isAvailable).toBeTrue();
    expect(products[0].ingredients).toBe('See the product description for ingredient details.');
    expect(products[0].benefits).toBe('See the product description for nutritional and usage benefits.');
    expect(products[0].storageInfo).toBe('Store in a cool, dry place in an airtight container.');
    expect(products[0].updatedAt).toBe(rawProduct.createdAt);
    expect(service.loading()).toBeFalse();
    expect(service.error()).toBeNull();
  });

  it('preserves fields that are already provided (no defaulting)', () => {
    flushInitialLoad([fullProduct]);
    expect(service.products()[0]).toEqual(fullProduct);
  });

  it('sets error and stops loading when loadProducts fails', () => {
    flushInitialLoad();
    service.loadProducts();
    const req = httpMock.expectOne(environment.apiUrl + '/products');
    req.flush('fail', { status: 500, statusText: 'Server Error' });
    expect(service.error()).toBe('Failed to load products');
    expect(service.loading()).toBeFalse();
  });

  // Anonymous catalogue reads are cached publicly for minutes. An admin who has just saved must
  // not be answered from one of those stored copies, so their read carries a one-off query
  // parameter - a different cache key, which no layer can satisfy from what it already holds.
  it('bypassCache sends a one-off parameter so no stored copy can answer the read', () => {
    flushInitialLoad();

    service.loadProducts({ bypassCache: true });
    const busted = httpMock.expectOne((r) => r.url === environment.apiUrl + '/products');
    expect(busted.request.params.has('_')).toBeTrue();
    busted.flush([]);

    // The default stays cacheable: customers are the traffic that cache exists for.
    service.loadProducts();
    const plain = httpMock.expectOne(environment.apiUrl + '/products');
    expect(plain.request.params.keys().length).toBe(0);
    plain.flush([]);
  });

  it('clearError resets error to null', () => {
    flushInitialLoad();
    service.loadProducts();
    httpMock.expectOne(environment.apiUrl + '/products').flush('x', { status: 500, statusText: 'err' });
    expect(service.error()).not.toBeNull();
    service.clearError();
    expect(service.error()).toBeNull();
  });

  it('getProduct returns the product with the matching id from the signal', () => {
    flushInitialLoad([rawProduct, fullProduct]);
    expect(service.getProduct('p2')).toEqual(fullProduct);
    expect(service.getProduct('missing')).toBeUndefined();
  });

  it('getByCategory filters by category from the signal', () => {
    flushInitialLoad([rawProduct, fullProduct]);
    expect(service.getByCategory('Health & Nutrition')).toEqual([fullProduct]);
    expect(service.getByCategory('Nope')).toEqual([]);
  });

  // Products the API has not moved yet (it recategorises on boot) still land in the right aisle.
  it('files a product still carrying a retired category under its new one', () => {
    flushInitialLoad([{ ...rawProduct, category: 'Powder Box' }]);
    expect(service.products()[0].category).toBe('Baking & Desserts');
  });

  it('offers every category until the catalogue arrives, then only those with products', () => {
    expect(service.categoriesInUse().length).toBe(6);
    flushInitialLoad([rawProduct, fullProduct]);
    expect(service.categoriesInUse()).toEqual(['Everyday Flours', 'Health & Nutrition']);
  });

  it('getBestsellers issues a GET with a limit param and normalizes the response', () => {
    flushInitialLoad();
    let result: Product[] | undefined;
    service.getBestsellers(3).subscribe((r) => (result = r));
    const req = httpMock.expectOne(
      (r) => r.url === environment.apiUrl + '/products/bestsellers' && r.params.get('limit') === '3',
    );
    req.flush([rawProduct]);
    expect(result?.[0].discount).toBe(0);
  });

  it('getBestsellers defaults limit to 6', () => {
    flushInitialLoad();
    service.getBestsellers().subscribe();
    const req = httpMock.expectOne(
      (r) => r.url === environment.apiUrl + '/products/bestsellers' && r.params.get('limit') === '6',
    );
    req.flush([]);
  });

  it('createProduct posts, normalizes the response, and appends to the products signal', () => {
    flushInitialLoad([fullProduct]);
    let created: Product | undefined;
    const createReq = { ...rawProduct } as any;
    delete createReq.id;
    delete createReq.createdAt;
    service.createProduct(createReq).subscribe((p) => (created = p));
    const req = httpMock.expectOne(environment.apiUrl + '/products');
    expect(req.request.method).toBe('POST');
    req.flush(rawProduct);
    expect(created?.discount).toBe(0);
    expect(service.products()).toEqual([fullProduct, jasmine.objectContaining({ id: 'p1' })]);
  });

  it('updateProduct patches, normalizes, and replaces the matching product in the signal', () => {
    flushInitialLoad([fullProduct]);
    const updatedRaw = { ...fullProduct, name: 'Ragi Flour Updated' };
    service.updateProduct({ id: 'p2', name: 'Ragi Flour Updated' }).subscribe();
    const req = httpMock.expectOne(environment.apiUrl + '/products/p2');
    expect(req.request.method).toBe('PATCH');
    req.flush(updatedRaw);
    expect(service.products()[0].name).toBe('Ragi Flour Updated');
  });

  it('deleteProduct deletes and removes the product from the signal', () => {
    flushInitialLoad([fullProduct]);
    service.deleteProduct('p2').subscribe();
    const req = httpMock.expectOne(environment.apiUrl + '/products/p2');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
    expect(service.products()).toEqual([]);
  });

  describe('re-checking when the tab comes back', () => {
    const url = environment.apiUrl + '/products';
    const later = () => Date.now() + ProductService.REFRESH_AFTER_MS + 1000;

    it('quietly picks up a price the owner changed while the tab sat open', () => {
      flushInitialLoad([fullProduct]);
      service.refreshIfStale(later());
      const req = httpMock.expectOne(url);
      expect(service.loading()).toBeFalse();
      req.flush([{ ...fullProduct, price: 250 }]);
      expect(service.getProduct('p2')?.price).toBe(250);
    });

    it('does not re-check on every tab switch', () => {
      flushInitialLoad([fullProduct]);
      service.refreshIfStale(Date.now() + 5000);
      httpMock.expectNone(url);
    });

    it('keeps the catalogue on screen when a re-check fails', () => {
      flushInitialLoad([fullProduct]);
      service.refreshIfStale(later());
      httpMock.expectOne(url).flush('fail', { status: 500, statusText: 'err' });
      expect(service.products().length).toBe(1);
      expect(service.error()).toBeNull();
    });

    it('keeps going round the cache for the admin console', () => {
      flushInitialLoad([fullProduct]);
      service.loadProducts({ bypassCache: true });
      httpMock.expectOne((r) => r.url === url && r.params.has('_')).flush([fullProduct]);
      service.refreshIfStale(later());
      httpMock.expectOne((r) => r.url === url && r.params.has('_')).flush([fullProduct]);
    });
  });

  describe('finding a product by its address', () => {
    const productsUrl = environment.apiUrl + '/products';

    it('finds it by slug, by id, and by a slug typed with capitals', () => {
      flushInitialLoad([{ ...fullProduct, slug: 'ragi-flour' }]);

      expect(service.getProduct('ragi-flour')?.id).toBe('p2');
      expect(service.getProduct('p2')?.slug).toBe('ragi-flour');
      expect(service.getProduct('Ragi-Flour')?.id).toBe('p2');
    });

    it('fetches a product it does not hold by the address it was asked for', () => {
      flushInitialLoad([]);

      service.ensureProduct('modak-pith');
      httpMock
        .expectOne(`${productsUrl}/modak-pith`)
        .flush({ ...fullProduct, id: 'p9', slug: 'modak-pith' });

      expect(service.getProduct('modak-pith')?.id).toBe('p9');
    });

    it('does not mistake one product for another whose slug is missing', () => {
      flushInitialLoad([{ ...fullProduct, slug: undefined }]);

      expect(service.getProduct('')).toBeUndefined();
    });
  });
});

describe('ProductService catalogue snapshot', () => {
  let service: ProductService;
  let httpMock: HttpTestingController;
  const SNAPSHOT = '/catalogue.json';
  const product = (id: string, price: number): any => ({
    id,
    name: `Flour ${id}`,
    description: 'd',
    price,
    category: 'Everyday Flours',
    weight: '500g',
    createdAt: '2026-01-01',
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CATALOGUE_SNAPSHOT_URL, useValue: SNAPSHOT },
      ],
    });
    service = TestBed.inject(ProductService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  const live = () => httpMock.expectOne((r) => r.url === environment.apiUrl + '/products');

  it('shows the snapshot while the API is still answering, then replaces it with the live list', () => {
    const apiRequest = live();
    httpMock.expectOne(SNAPSHOT).flush([product('a', 50)]);

    expect(service.loading()).toBeFalse();
    expect(service.products().map((p) => p.price)).toEqual([50]);

    apiRequest.flush([product('a', 60), product('b', 70)]);
    expect(service.products().map((p) => p.price)).toEqual([60, 70]);
  });

  it('never lets a late snapshot overwrite the live list', () => {
    live().flush([product('a', 60)]);
    httpMock.expectOne(SNAPSHOT).flush([product('a', 50)]);

    expect(service.products().map((p) => p.price)).toEqual([60]);
  });

  it('keeps the snapshot on screen, with no error, when the API fails', () => {
    const apiRequest = live();
    httpMock.expectOne(SNAPSHOT).flush([product('a', 50)]);
    apiRequest.flush('down', { status: 504, statusText: 'Gateway Timeout' });

    expect(service.error()).toBeNull();
    expect(service.products().length).toBe(1);
  });

  it('makes the admin console wait for the live list instead of editing the snapshot', () => {
    live();
    httpMock.expectOne(SNAPSHOT).flush([product('a', 50)]);

    service.loadProducts({ bypassCache: true });
    expect(service.products()).toEqual([]);
    expect(service.loading()).toBeTrue();

    httpMock.expectOne((r) => r.url === environment.apiUrl + '/products' && r.params.has('_')).flush([
      product('a', 60),
    ]);
    expect(service.products().map((p) => p.price)).toEqual([60]);
  });

  it('shows an error to the admin console when the live list fails, snapshot or not', () => {
    live();
    httpMock.expectOne(SNAPSHOT).flush([product('a', 50)]);
    service.loadProducts({ bypassCache: true });
    httpMock
      .expectOne((r) => r.params.has('_'))
      .flush('down', { status: 504, statusText: 'Gateway Timeout' });

    expect(service.error()).toBe('Failed to load products');
  });
});

