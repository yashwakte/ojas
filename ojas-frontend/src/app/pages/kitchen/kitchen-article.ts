import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { map } from 'rxjs';

import { ProductCard } from '../../components/product-card/product-card';
import { absoluteUrl } from '../../constants/seo';
import { Product } from '../../models/interfaces';
import { CartService } from '../../services/cart.service';
import { CheckoutService } from '../../services/checkout.service';
import { ProductService } from '../../services/product.service';
import { SeoService } from '../../services/seo.service';
import {
  RECIPES,
  findGuide,
  findRecipe,
  guidesFor,
  totalMinutes,
} from './kitchen-content';
import { KITCHEN_NOT_FOUND_SEO, guidePageSeo, recipePageSeo } from './kitchen-seo';

export type KitchenKind = 'recipe' | 'guide';

/**
 * One recipe (/recipes/:slug) or one kitchen guide (/guides/:slug), picked by the route's
 * `kind`. The words come from kitchen-content.ts, the same file the build prints for crawlers.
 *
 * The packs the dish is made with are shown as the shop's own product cards, with Add and Buy -
 * someone reading how to make bhakri is one tap from the flour.
 */
@Component({
  selector: 'app-kitchen-article',
  imports: [RouterLink, MatIconModule, ProductCard],
  templateUrl: './kitchen-article.html',
  styleUrl: './kitchen.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KitchenArticle {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly seo = inject(SeoService);
  private readonly productService = inject(ProductService);
  private readonly cartService = inject(CartService);
  private readonly checkoutService = inject(CheckoutService);

  protected readonly kind = this.route.snapshot.data['kind'] as KitchenKind;

  // A link from one recipe to another reuses this component, so the slug is followed, not read once.
  private readonly slug = toSignal(this.route.paramMap.pipe(map((p) => p.get('slug') ?? '')), {
    initialValue: this.route.snapshot.paramMap.get('slug') ?? '',
  });

  protected readonly recipe = computed(() => (this.kind === 'recipe' ? findRecipe(this.slug()) : undefined));
  protected readonly guide = computed(() => (this.kind === 'guide' ? findGuide(this.slug()) : undefined));

  protected readonly minutes = computed(() => {
    const recipe = this.recipe();
    return recipe ? totalMinutes(recipe) : 0;
  });

  /** The Ojas products this page is made with, as far as the catalogue has them. */
  protected readonly products = computed<Product[]>(() => {
    const slugs = this.recipe()?.products ?? this.guide()?.products ?? [];
    return slugs
      .map((s) => this.productService.getProduct(s))
      .filter((p): p is Product => !!p && p.isListed !== false);
  });

  /** Other recipes for the same occasion - or, on a guide, the recipes it points to. */
  protected readonly moreRecipes = computed(() => {
    const recipe = this.recipe();
    if (recipe) {
      return RECIPES.filter((r) => r.occasion === recipe.occasion && r.slug !== recipe.slug).slice(0, 3);
    }
    const guide = this.guide();
    return guide ? guide.related.map((s) => findRecipe(s)).filter((r) => !!r) : [];
  });

  protected readonly relatedGuides = computed(() => {
    const recipe = this.recipe();
    return recipe ? guidesFor(recipe.slug) : [];
  });

  constructor() {
    effect(() => {
      const image = this.packImage(this.products()[0]);
      const recipe = this.recipe();
      const guide = this.guide();
      if (recipe) this.seo.apply(recipePageSeo(recipe, image));
      else if (guide) this.seo.apply(guidePageSeo(guide, image));
      else this.seo.apply(KITCHEN_NOT_FOUND_SEO);
    });
  }

  addToCart(product: Product): void {
    this.cartService.addToCart(product);
  }

  // Guests are allowed through — checkout collects the mobile number itself.
  buyNow(product: Product): void {
    this.checkoutService.addItem(product);
    this.router.navigate(['/checkout']);
  }

  private packImage(product: Product | undefined): string | undefined {
    const url = product?.imageUrl;
    return url && !url.startsWith('data:') ? absoluteUrl(url) : undefined;
  }
}
