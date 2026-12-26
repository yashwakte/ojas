import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { Home } from './home';
import { ProductService } from '../../services/product.service';
import { CartService } from '../../services/cart.service';
import { CheckoutService } from '../../services/checkout.service';
import { AuthService } from '../../services/auth.service';
import { CampaignBannerService } from '../../services/campaign-banner.service';
import { Product, CampaignBannerConfig } from '../../models/interfaces';
import { PRODUCT_CATEGORIES, ProductCategory } from '../../constants/product-categories';

describe('Home', () => {
  const product: Product = {
    id: 'p1',
    name: 'Bajra Flour',
    description: 'desc',
    price: 100,
    discount: 20,
    category: 'Flour',
    imageUrl: '/images/p1.jpg',
    galleryImageUrls: [],
    weight: '500g',
    isAvailable: true,
    isListed: true,
    stockQuantity: null,
    lowStockThreshold: 5,
    ingredients: '',
    benefits: '',
    storageInfo: '',
    createdAt: '2024-01-01',
    updatedAt: '2024-01-01',
  };
  const upwasProduct: Product = { ...product, id: 'p2', category: 'Upwas', discount: 0 };

  let productsSignal: ReturnType<typeof signal<Product[]>>;
  let categoriesSignal: ReturnType<typeof signal<readonly ProductCategory[]>>;
  let campaignsSignal: ReturnType<typeof signal<CampaignBannerConfig[]>>;
  let productServiceSpy: jasmine.SpyObj<ProductService>;
  let cartServiceSpy: jasmine.SpyObj<CartService>;
  let checkoutServiceSpy: jasmine.SpyObj<CheckoutService>;
  let authServiceSpy: any;
  let campaignBannerServiceSpy: any;
  let router: Router;

  beforeEach(() => {
    productsSignal = signal<Product[]>([product, upwasProduct]);
    categoriesSignal = signal<readonly ProductCategory[]>(PRODUCT_CATEGORIES);
    campaignsSignal = signal<CampaignBannerConfig[]>([]);

    productServiceSpy = jasmine.createSpyObj('ProductService', ['getBestsellers'], {
      products: productsSignal,
      loading: signal(false),
      categoriesInUse: categoriesSignal,
    });
    productServiceSpy.getBestsellers.and.returnValue(of([product]));

    cartServiceSpy = jasmine.createSpyObj('CartService', ['addToCart', 'quantityOf']);
    cartServiceSpy.quantityOf.and.returnValue(0);
    checkoutServiceSpy = jasmine.createSpyObj('CheckoutService', ['addItem']);
    authServiceSpy = jasmine.createSpyObj('AuthService', ['isLoggedIn', 'user', 'role']);
    authServiceSpy.isLoggedIn.and.returnValue(true);
    authServiceSpy.user.and.returnValue(null);
    authServiceSpy.role.and.returnValue('customer');
    campaignBannerServiceSpy = { campaigns: campaignsSignal };

    TestBed.configureTestingModule({
      imports: [Home],
      providers: [
        provideRouter([]),
        { provide: ProductService, useValue: productServiceSpy },
        { provide: CartService, useValue: cartServiceSpy },
        { provide: CheckoutService, useValue: checkoutServiceSpy },
        { provide: AuthService, useValue: authServiceSpy },
        { provide: CampaignBannerService, useValue: campaignBannerServiceSpy },
      ],
    });
    router = TestBed.inject(Router);
  });

  function create() {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    return fixture;
  }

  it('should create and load bestsellers on init', () => {
    const fixture = create();
    expect(fixture.componentInstance).toBeTruthy();
    expect(fixture.componentInstance.bestsellers()).toEqual([product]);
    expect(fixture.componentInstance.bestsellersLoading()).toBeFalse();
  });

  it('stops the bestsellers loading flag on error', () => {
    productServiceSpy.getBestsellers.and.returnValue(throwError(() => new Error('fail')));
    const fixture = create();
    expect(fixture.componentInstance.bestsellersLoading()).toBeFalse();
    expect(fixture.componentInstance.bestsellers()).toEqual([]);
  });

  it('festiveSavings filters discounted, available products', () => {
    const fixture = create();
    expect(fixture.componentInstance.festiveSavings()).toEqual([product]);
  });

  it('aisles group the available products by category, in shop order, numbered', () => {
    const fixture = create();
    const aisles = fixture.componentInstance.aisles();

    // The 'Flour' product is filed under its new name, Everyday Flours.
    expect(aisles.map((a) => a.name)).toEqual(['Everyday Flours', 'Upwas']);
    expect(aisles[0].products).toEqual([product]);
    expect(aisles[1].products).toEqual([upwasProduct]);
    expect(aisles.map((a) => a.number)).toEqual(['01', '02']);
    expect(aisles[1].kicker).toBe('उपवासासाठी');
  });

  it('aisles leave out a category with nothing available in it', () => {
    productsSignal.set([product, { ...upwasProduct, isAvailable: false }]);
    const fixture = create();
    expect(fixture.componentInstance.aisles().map((a) => a.name)).toEqual(['Everyday Flours']);
  });

  it('seasons only link to aisles that have something in them', () => {
    categoriesSignal.set(['Upwas']);
    const fixture = create();
    const seasons = fixture.componentInstance.seasons();
    expect(seasons.length).toBe(1);
    expect(seasons[0].category).toBe('Upwas');
  });

  const makeCampaign = (overrides: Partial<CampaignBannerConfig> = {}): CampaignBannerConfig => ({
    id: 'b1',
    title: 'Sale',
    subtitle: '',
    ctaText: 'Shop',
    ctaLink: '/products',
    backgroundImageUrl: '',
    isActive: true,
    featuredSectionTitle: 'This Campaign',
    featuredProductIds: [],
    fallbackBestsellerProductIds: [],
    createdAt: '',
    updatedAt: '',
    ...overrides,
  });

  it('activeCampaigns only includes campaigns with isActive true', () => {
    campaignsSignal.set([makeCampaign({ id: 'b1', isActive: true }), makeCampaign({ id: 'b2', isActive: false })]);
    const fixture = create();
    expect(fixture.componentInstance.activeCampaigns().map((c) => c.id)).toEqual(['b1']);
  });

  it('activeCampaigns drops a festival that has passed, however active it still says it is', () => {
    const old = new Date(Date.now() - 100 * 86_400_000).toISOString();
    campaignsSignal.set([
      makeCampaign({ id: 'ganesh', featuredSectionTitle: 'This Ganesh Chaturthi', updatedAt: old }),
      makeCampaign({ id: 'winter', title: 'Winter special', updatedAt: old }),
    ]);
    const fixture = create();
    expect(fixture.componentInstance.activeCampaigns().map((c) => c.id)).toEqual(['winter']);
  });

  describe('seasonal picks', () => {
    beforeEach(() => jasmine.clock().install());
    afterEach(() => jasmine.clock().uninstall());

    const stock = (slug: string, isAvailable = true): Product => ({
      ...product,
      id: slug,
      slug,
      isAvailable,
    });

    it("shows the season's packs in their own order, without the sold-out ones", () => {
      jasmine.clock().mockDate(new Date(2026, 11, 28));
      productsSignal.set([
        stock('sorghum-flour'),
        stock('wheat-daliya', false),
        stock('ragi-malt-sprouted'),
        stock('chana-sattu'),
      ]);
      const seasonal = create().componentInstance.seasonal();
      expect(seasonal?.picks.id).toBe('new-year');
      expect(seasonal?.products.map((p) => p.slug)).toEqual([
        'ragi-malt-sprouted',
        'chana-sattu',
        'sorghum-flour',
      ]);
    });

    it('shows nothing between seasons', () => {
      jasmine.clock().mockDate(new Date(2026, 5, 10));
      productsSignal.set([stock('ragi-malt-sprouted'), stock('chana-sattu')]);
      expect(create().componentInstance.seasonal()).toBeNull();
    });

    it('shows nothing when all but one of the set is sold out', () => {
      jasmine.clock().mockDate(new Date(2026, 11, 28));
      productsSignal.set([stock('ragi-malt-sprouted'), stock('chana-sattu', false)]);
      expect(create().componentInstance.seasonal()).toBeNull();
    });
  });

  it('featuredProductsFor resolves a campaign\'s ids against available products', () => {
    const campaign = makeCampaign({ featuredProductIds: ['p1', 'missing'] });
    const fixture = create();
    expect(fixture.componentInstance.featuredProductsFor(campaign)).toEqual([product]);
  });

  it('addToCart lets a logged-out guest add to cart too', () => {
    authServiceSpy.isLoggedIn.and.returnValue(false);
    spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.addToCart(product);

    expect(cartServiceSpy.addToCart).toHaveBeenCalledWith(product);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('addToCart adds the product to the cart', () => {
    const fixture = create();
    fixture.componentInstance.addToCart(product);
    expect(cartServiceSpy.addToCart).toHaveBeenCalledWith(product);
  });

  it('buyNow lets a logged-out guest through to /checkout, where the route guard takes over', () => {
    authServiceSpy.isLoggedIn.and.returnValue(false);
    spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.buyNow(product);

    expect(checkoutServiceSpy.addItem).toHaveBeenCalledWith(product);
    expect(router.navigate).toHaveBeenCalledWith(['/checkout']);
  });

  it('buyNow adds to checkout and navigates to /checkout when logged in', () => {
    spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.buyNow(product);

    expect(checkoutServiceSpy.addItem).toHaveBeenCalledWith(product);
    expect(router.navigate).toHaveBeenCalledWith(['/checkout']);
  });

});
