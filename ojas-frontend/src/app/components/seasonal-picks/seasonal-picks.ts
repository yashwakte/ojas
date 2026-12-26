import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { ScrollRevealDirective } from '../../directives/scroll-reveal.directive';
import { RevealWordsDirective } from '../../directives/reveal-words.directive';
import { Product, effectivePrice } from '../../models/interfaces';
import { COUPONS, couponTerms, roundMoney } from '../../constants/pricing';
import { SeasonalPicks as Picks } from '../../constants/seasonal-picks';
import { thumbnailPackShot } from '../../constants/pack-shots';
import { CartService } from '../../services/cart.service';

/** The season's packs at the top of the home page, with one button that puts them all in the cart.
 * Which set shows, and when, is decided in constants/seasonal-picks.ts. */
@Component({
  selector: 'app-seasonal-picks',
  imports: [DecimalPipe, RouterLink, MatIconModule, ScrollRevealDirective, RevealWordsDirective],
  templateUrl: './seasonal-picks.html',
  styleUrl: './seasonal-picks.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeasonalPicks {
  readonly picks = input.required<Picks>();
  readonly products = input.required<readonly Product[]>();

  private readonly cart = inject(CartService);

  readonly effectivePrice = effectivePrice;
  readonly thumbnail = thumbnailPackShot;

  /** The packs the customer does not have yet: the button adds these, so a second tap, or a pack
   * already in the cart, never doubles anything. */
  readonly missing = computed(() =>
    this.products().filter((p) => this.cart.quantityOf(p.id) === 0),
  );
  readonly missingTotal = computed(() =>
    roundMoney(this.missing().reduce((sum, p) => sum + effectivePrice(p), 0)),
  );

  /** The first-order coupon, in the same words checkout uses for it. */
  readonly welcome = COUPONS.filter((c) => c.firstOrderOnly).map((c) => ({
    code: c.code,
    terms: couponTerms(c),
  }))[0];

  addMissing(): void {
    for (const product of this.missing()) this.cart.addToCart(product);
  }
}
