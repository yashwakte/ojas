import { ChangeDetectionStrategy, Component, effect, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

export interface CookWithLink {
  path: string;
  title: string;
}

/**
 * "Cook with Jowar Flour": links from a product page to the recipes and guides made with it.
 *
 * The recipe words are loaded on demand, from the chunk the recipe pages themselves use, so a
 * product page downloads nothing for this until it is on screen - and a customer who then opens
 * the recipe already has it. Draws nothing for a product no recipe uses.
 */
@Component({
  selector: 'app-cook-with',
  imports: [RouterLink, MatIconModule],
  template: `
    @if (links().length) {
      <nav class="cook-with" aria-labelledby="cook-with-heading">
        <h3 id="cook-with-heading">Cook with {{ productName() }}</h3>
        <ul>
          @for (l of links(); track l.path) {
            <li>
              <a [routerLink]="l.path"><mat-icon aria-hidden="true">restaurant_menu</mat-icon>{{ l.title }}</a>
            </li>
          }
        </ul>
      </nav>
    }
  `,
  styleUrl: './cook-with.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CookWith {
  readonly productSlug = input.required<string>();
  readonly productName = input.required<string>();

  protected readonly links = signal<readonly CookWithLink[]>([]);

  constructor() {
    effect(() => {
      const slug = this.productSlug();
      this.links.set([]);
      import('../../pages/kitchen/kitchen-content').then(({ RECIPES, GUIDES, recipePath, guidePath }) => {
        // A product page reused for another product while the chunk loaded.
        if (this.productSlug() !== slug) return;
        this.links.set([
          ...RECIPES.filter((r) => r.products.includes(slug)).map((r) => ({
            path: recipePath(r.slug),
            title: `${r.title} recipe`,
          })),
          ...GUIDES.filter((g) => g.products.includes(slug)).map((g) => ({ path: guidePath(g.slug), title: g.title })),
        ]);
      });
    });
  }
}
