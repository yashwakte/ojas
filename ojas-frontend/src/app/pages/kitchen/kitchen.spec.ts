import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';

import { Product } from '../../models/interfaces';
import { CartService } from '../../services/cart.service';
import { CheckoutService } from '../../services/checkout.service';
import { ProductService } from '../../services/product.service';
import { SeoService } from '../../services/seo.service';
import { KitchenArticle } from './kitchen-article';
import {
  GUIDES,
  RECIPES,
  findRecipe,
  guidePath,
  isoMinutes,
  recipePath,
} from './kitchen-content';
import { KITCHEN_NOT_FOUND_SEO, RECIPES_HUB_SEO, guidePageSeo, recipeJsonLd, recipePageSeo } from './kitchen-seo';
import { RecipesHub } from './recipes-hub';

describe('kitchen content', () => {
  const all = [...RECIPES.map((r) => recipePath(r.slug)), ...GUIDES.map((g) => guidePath(g.slug))];

  it('gives every recipe and guide its own address', () => {
    expect(new Set(all).size).toBe(all.length);
    for (const path of all) expect(path).toMatch(/^\/(recipes|guides)\/[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  // The summary is the line Google shows under the title. Too short reads as thin; past ~160
  // characters it is cut off mid-sentence.
  it('keeps every summary to a search-result length', () => {
    for (const item of [...RECIPES, ...GUIDES]) {
      expect(item.summary.length).withContext(item.slug).toBeGreaterThanOrEqual(70);
      expect(item.summary.length).withContext(item.slug).toBeLessThanOrEqual(170);
    }
  });

  it('names at least one Ojas product on every page, and links it from an ingredient', () => {
    for (const recipe of RECIPES) {
      expect(recipe.products.length).withContext(recipe.slug).toBeGreaterThan(0);
      const linked = recipe.ingredients.filter((i) => i.product).map((i) => i.product);
      expect(linked).withContext(recipe.slug).toContain(recipe.products[0]);
    }
    for (const guide of GUIDES) expect(guide.products.length).withContext(guide.slug).toBeGreaterThan(0);
  });

  it('points every guide only at recipes that exist', () => {
    for (const guide of GUIDES) {
      for (const slug of guide.related) expect(findRecipe(slug)).withContext(`${guide.slug} → ${slug}`).toBeDefined();
    }
  });

  it('gives every recipe real steps and ingredients', () => {
    for (const recipe of RECIPES) {
      expect(recipe.ingredients.length).withContext(recipe.slug).toBeGreaterThanOrEqual(2);
      expect(recipe.steps.length).withContext(recipe.slug).toBeGreaterThanOrEqual(3);
      expect(recipe.prepMinutes + recipe.cookMinutes).withContext(recipe.slug).toBeGreaterThan(0);
    }
  });

  it('keeps every guide table rectangular', () => {
    for (const guide of GUIDES) {
      for (const section of guide.sections) {
        const table = section.table;
        if (!table) continue;
        for (const row of table.rows) expect(row.length).withContext(section.heading).toBe(table.head.length);
      }
    }
  });

  it('writes durations the way structured data expects', () => {
    expect(isoMinutes(0)).toBe('PT0M');
    expect(isoMinutes(25)).toBe('PT25M');
    expect(isoMinutes(60)).toBe('PT1H');
    expect(isoMinutes(95)).toBe('PT1H35M');
  });
});

describe('kitchen SEO', () => {
  const bhakri = findRecipe('jowar-bhakri')!;

  // Google requires a photo of the dish for a Recipe and lists a Recipe without one as an error
  // in Search Console. So until the owner supplies photos, a recipe is an Article.
  it('describes a recipe without a dish photo as an article', () => {
    const ld = recipeJsonLd(bhakri);
    expect(ld['@type']).toBe('Article');
    expect(ld['headline']).toBe('Jowar Bhakri');
    expect(ld['mainEntityOfPage']).toBe('https://www.ojasaata.com/recipes/jowar-bhakri');
  });

  it('describes a recipe with a dish photo as a full Recipe', () => {
    const ld = recipeJsonLd({ ...bhakri, photo: '/images/recipes/jowar-bhakri.jpg' });
    expect(ld['@type']).toBe('Recipe');
    expect(ld['image']).toEqual(['https://www.ojasaata.com/images/recipes/jowar-bhakri.jpg']);
    expect(ld['recipeIngredient']).toContain('2 cups jowar flour');
    expect((ld['recipeInstructions'] as unknown[]).length).toBe(bhakri.steps.length);
    expect(ld['totalTime']).toBe('PT30M');
  });

  it('gives each page its own title, canonical address and breadcrumb', () => {
    const seo = recipePageSeo(bhakri, 'https://www.ojasaata.com/images/x.jpg');
    expect(seo.title).toBe('Jowar Bhakri (ज्वारीची भाकरी) Recipe – Ojas');
    expect(seo.canonicalPath).toBe('/recipes/jowar-bhakri');
    expect(seo.image).toBe('https://www.ojasaata.com/images/x.jpg');
    expect(seo.jsonLd?.[1]['@type']).toBe('BreadcrumbList');

    const guide = guidePageSeo(GUIDES[0]);
    expect(guide.canonicalPath).toBe(guidePath(GUIDES[0].slug));
    expect(RECIPES_HUB_SEO.canonicalPath).toBe('/recipes');
    expect(KITCHEN_NOT_FOUND_SEO.noindex).toBeTrue();
  });

  it('lists every recipe and guide on the hub', () => {
    const list = (RECIPES_HUB_SEO.jsonLd![0]['mainEntity'] as { itemListElement: unknown[] }).itemListElement;
    expect(list.length).toBe(RECIPES.length + GUIDES.length);
  });
});

describe('kitchen pages', () => {
  const jowar: Product = {
    id: 'p1',
    slug: 'sorghum-flour',
    name: 'Sorghum Flour',
    description: 'Jowar',
    price: 55,
    discount: 0,
    category: 'Everyday Flours',
    imageUrl: '/images/products/sorghum-flour.jpg',
    galleryImageUrls: [],
    weight: '500g',
    isAvailable: true,
    isListed: true,
    stockQuantity: null,
    lowStockThreshold: 5,
    ingredients: 'Sorghum',
    benefits: '',
    storageInfo: '',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };

  let seo: jasmine.SpyObj<SeoService>;
  let cart: jasmine.SpyObj<CartService>;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  function setup(kind: 'recipe' | 'guide', slug: string): void {
    params = new BehaviorSubject(convertToParamMap({ slug }));
    seo = jasmine.createSpyObj('SeoService', ['apply']);
    cart = jasmine.createSpyObj('CartService', ['addToCart', 'quantityOf', 'updateQuantity']);
    cart.quantityOf.and.returnValue(0);
    const products = signal([jowar]);
    TestBed.configureTestingModule({
      imports: [KitchenArticle, RecipesHub],
      providers: [
        provideRouter([]),
        { provide: SeoService, useValue: seo },
        { provide: CartService, useValue: cart },
        { provide: CheckoutService, useValue: jasmine.createSpyObj('CheckoutService', ['addItem']) },
        {
          provide: ProductService,
          useValue: {
            products,
            getProduct: (key: string) => products().find((p) => p.slug === key || p.id === key),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params.asObservable(),
            snapshot: { data: { kind }, paramMap: params.value },
          },
        },
      ],
    });
  }

  function text(el: HTMLElement): string {
    return (el.textContent ?? '').replace(/\s+/g, ' ');
  }

  it('shows a recipe with its ingredients, method and the pack it is made with', () => {
    setup('recipe', 'jowar-bhakri');
    const fixture = TestBed.createComponent(KitchenArticle);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelectorAll('h1').length).toBe(1);
    expect(text(el)).toContain('Jowar Bhakri');
    expect(el.querySelectorAll('.k-method ol > li').length).toBe(findRecipe('jowar-bhakri')!.steps.length);
    // The ingredient links to the pack, and the pack is on the page with its Add button.
    expect(el.querySelector('.k-ingredients a')?.getAttribute('href')).toBe('/products/sorghum-flour');
    expect(el.querySelector('.k-shop app-product-card')).not.toBeNull();
    expect(seo.apply).toHaveBeenCalledWith(jasmine.objectContaining({ canonicalPath: '/recipes/jowar-bhakri' }));
  });

  it('follows the address when one recipe links to another', () => {
    setup('recipe', 'jowar-bhakri');
    const fixture = TestBed.createComponent(KitchenArticle);
    fixture.detectChanges();

    params.next(convertToParamMap({ slug: 'bajra-bhakri' }));
    fixture.detectChanges();

    expect(text(fixture.nativeElement)).toContain('Bajra Bhakri');
    expect(seo.apply).toHaveBeenCalledWith(jasmine.objectContaining({ canonicalPath: '/recipes/bajra-bhakri' }));
  });

  it('shows a guide with its tables', () => {
    setup('guide', 'jowar-bajra-ragi');
    const fixture = TestBed.createComponent(KitchenArticle);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(text(el)).toContain('Jowar, Bajra or Ragi?');
    expect(el.querySelector('table caption')?.textContent).toContain('Ojas packs');
    expect(seo.apply).toHaveBeenCalledWith(jasmine.objectContaining({ canonicalPath: '/guides/jowar-bajra-ragi' }));
  });

  it('keeps an unknown recipe out of search results', () => {
    setup('recipe', 'no-such-dish');
    const fixture = TestBed.createComponent(KitchenArticle);
    fixture.detectChanges();

    expect(text(fixture.nativeElement)).toContain("We don't have that recipe");
    expect(seo.apply).toHaveBeenCalledWith(KITCHEN_NOT_FOUND_SEO);
  });

  it('lists every recipe and guide on the hub', () => {
    setup('recipe', '');
    const fixture = TestBed.createComponent(RecipesHub);
    fixture.detectChanges();
    const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a.k-card')].map((a) =>
      a.getAttribute('href'),
    );

    for (const r of RECIPES) expect(links).toContain(recipePath(r.slug));
    for (const g of GUIDES) expect(links).toContain(guidePath(g.slug));
    expect(seo.apply).toHaveBeenCalledWith(RECIPES_HUB_SEO);
  });
});
