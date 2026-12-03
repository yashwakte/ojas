import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { CookWith } from './cook-with';

describe('CookWith', () => {
  async function render(slug: string): Promise<HTMLElement> {
    TestBed.configureTestingModule({ imports: [CookWith], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(CookWith);
    fixture.componentRef.setInput('productSlug', slug);
    fixture.componentRef.setInput('productName', 'Sorghum Flour');
    fixture.detectChanges();
    await fixture.whenStable();
    // The recipe words arrive by dynamic import - a separate chunk - so wait for it, up to 2 s.
    const el = fixture.nativeElement as HTMLElement;
    for (let i = 0; i < 40 && !el.querySelector('nav'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      fixture.detectChanges();
    }
    return el;
  }

  it('links a product to the recipes and guides made with it', async () => {
    const el = await render('sorghum-flour');
    const hrefs = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(el.textContent).toContain('Cook with Sorghum Flour');
    expect(hrefs).toContain('/recipes/jowar-bhakri');
    expect(hrefs).toContain('/guides/jowar-bajra-ragi');
  });

  it('draws nothing for a product no recipe uses', async () => {
    const el = await render('corn-flour');
    expect(el.querySelector('nav')).toBeNull();
  });
});
