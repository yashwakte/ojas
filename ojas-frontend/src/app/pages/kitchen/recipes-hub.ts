import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

import { thumbnailPackShot } from '../../constants/pack-shots';
import { deliveryDaysLabel } from '../../models/interfaces';
import { ProductService } from '../../services/product.service';
import { SeoService } from '../../services/seo.service';
import {
  GUIDES,
  RECIPES,
  RECIPES_HUB_INTRO,
  RECIPES_HUB_TITLE,
  RECIPE_OCCASIONS,
  Recipe,
  totalMinutes,
} from './kitchen-content';
import { RECIPES_HUB_SEO } from './kitchen-seo';

export interface RecipeCard {
  recipe: Recipe;
  minutes: number;
  /** The main flour's name and small pack shot, once the catalogue is in. */
  madeWith: string | null;
  pack: string | null;
}

/** "Everyday" → "everyday": the in-page anchor for each group. */
export function occasionAnchor(occasion: string): string {
  return occasion.toLowerCase();
}

/**
 * /recipes - every recipe, grouped the way a Maharashtrian kitchen thinks about them (everyday,
 * fasting, festival, quick), and the kitchen guides. Each card shows the pack the dish is made
 * with, so the page is also a way into the shop.
 */
@Component({
  selector: 'app-recipes-hub',
  imports: [RouterLink, MatIconModule],
  templateUrl: './recipes-hub.html',
  styleUrl: './kitchen.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipesHub {
  private readonly productService = inject(ProductService);

  protected readonly title = RECIPES_HUB_TITLE;
  protected readonly intro = RECIPES_HUB_INTRO;
  protected readonly guides = GUIDES;
  protected readonly delivery = deliveryDaysLabel();

  protected readonly groups = computed(() => {
    // Read so the cards fill in their packs when the catalogue arrives.
    this.productService.products();
    return RECIPE_OCCASIONS.map((o) => ({
      ...o,
      id: occasionAnchor(o.occasion),
      cards: RECIPES.filter((r) => r.occasion === o.occasion).map((r) => this.card(r)),
    }));
  });

  constructor() {
    inject(SeoService).apply(RECIPES_HUB_SEO);
  }

  private card(recipe: Recipe): RecipeCard {
    const product = this.productService.getProduct(recipe.products[0]);
    return {
      recipe,
      minutes: totalMinutes(recipe),
      madeWith: product?.name ?? null,
      pack: product?.imageUrl ? thumbnailPackShot(product.imageUrl) : null,
    };
  }
}
