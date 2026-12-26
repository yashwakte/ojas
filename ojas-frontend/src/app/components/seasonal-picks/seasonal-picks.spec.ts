import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { Product } from '../../models/interfaces';
import { SEASONAL_PICKS } from '../../constants/seasonal-picks';
import { CartService } from '../../services/cart.service';
import { SeasonalPicks } from './seasonal-picks';

describe('SeasonalPicks', () => {
  const product = (id: string, price: number, discount = 0) =>
    ({ id, slug: id, name: id, price, discount, weight: '500g', imageUrl: '' }) as Product;
  const products = [product('a', 70), product('b', 55), product('c', 100, 10)];

  const inCart = signal<Record<string, number>>({});
  const cart = {
    quantityOf: (id: string) => inCart()[id] ?? 0,
    addToCart: jasmine.createSpy('addToCart').and.callFake((p: Product) =>
      inCart.update((c) => ({ ...c, [p.id]: (c[p.id] ?? 0) + 1 })),
    ),
  };

  beforeEach(() => {
    inCart.set({});
    cart.addToCart.calls.reset();
    TestBed.configureTestingModule({
      imports: [SeasonalPicks],
      providers: [provideRouter([]), { provide: CartService, useValue: cart }],
    });
  });

  function create() {
    const fixture = TestBed.createComponent(SeasonalPicks);
    fixture.componentRef.setInput('picks', SEASONAL_PICKS[0]);
    fixture.componentRef.setInput('products', products);
    fixture.detectChanges();
    const button = () => fixture.nativeElement.querySelector('.picks-btn') as HTMLElement;
    const label = () => button().querySelector('span')!.textContent!.replace(/\s+/g, ' ').trim();
    return { fixture, button, label };
  }

  it('offers the whole set at what the cart will charge, and adds one of each', () => {
    const { fixture, button, label } = create();
    expect(label()).toBe('Add all 3 · ₹215');

    button().click();
    fixture.detectChanges();

    expect(cart.addToCart.calls.allArgs().map(([p]) => p.id)).toEqual(['a', 'b', 'c']);
    expect(button().getAttribute('href')).toBe('/cart');
  });

  it('adds only the packs that are not in the cart yet', () => {
    inCart.set({ a: 2 });
    const { button, label } = create();
    expect(label()).toBe('Add the other 2 · ₹145');

    button().click();
    expect(cart.addToCart.calls.allArgs().map(([p]) => p.id)).toEqual(['b', 'c']);
  });

  it('states the first-order coupon with its real terms', () => {
    const { fixture } = create();
    const offer = fixture.nativeElement.querySelector('.picks-offer').textContent;
    expect(offer).toContain('WELCOME10');
    expect(offer).toContain('10% off items, up to ₹50 · orders of ₹199 or more');
  });
});
