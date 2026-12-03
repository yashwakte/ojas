import { ORGANIZATION_ID, PageSeo, SITE_URL, absoluteUrl } from '../../constants/seo';
import {
  GUIDES,
  Guide,
  KITCHEN_PUBLISHED,
  RECIPES,
  RECIPES_HUB_INTRO,
  RECIPES_HUB_TITLE,
  Recipe,
  guidePath,
  isoMinutes,
  recipePath,
  totalMinutes,
} from './kitchen-content';

/**
 * What the recipe and guide pages tell search engines, used by the pages themselves and by the
 * build step that writes them as finished HTML (tools/prerender) - so the two cannot disagree.
 *
 * A recipe is marked up as a schema.org Recipe only once it has a photograph of the finished dish:
 * Google requires one for recipe results and reports a Recipe without it as an error in Search
 * Console. Until then it is an Article, which needs no image and is still read in full.
 */

const AUTHOR = { '@type': 'Organization', name: 'Ojas', url: `${SITE_URL}/` } as const;

function breadcrumbs(trail: readonly { name: string; path: string }[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((step, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: step.name,
      item: absoluteUrl(step.path),
    })),
  };
}

function article(headline: string, description: string, path: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline,
    description,
    datePublished: KITCHEN_PUBLISHED,
    dateModified: KITCHEN_PUBLISHED,
    author: AUTHOR,
    publisher: { '@id': ORGANIZATION_ID },
    mainEntityOfPage: absoluteUrl(path),
    inLanguage: 'en-IN',
  };
}

export function recipeJsonLd(recipe: Recipe): Record<string, unknown> {
  const path = recipePath(recipe.slug);
  if (!recipe.photo) return article(recipe.title, recipe.summary, path);
  return {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: recipe.title,
    ...(recipe.marathi ? { alternateName: recipe.marathi } : {}),
    description: recipe.summary,
    image: [absoluteUrl(recipe.photo)],
    author: AUTHOR,
    publisher: { '@id': ORGANIZATION_ID },
    datePublished: KITCHEN_PUBLISHED,
    prepTime: isoMinutes(recipe.prepMinutes),
    cookTime: isoMinutes(recipe.cookMinutes),
    totalTime: isoMinutes(totalMinutes(recipe)),
    recipeYield: recipe.makes,
    recipeCategory: recipe.occasion === 'Quick' ? 'Drink or dessert' : recipe.occasion,
    recipeCuisine: 'Maharashtrian',
    recipeIngredient: recipe.ingredients.map((i) => i.text),
    recipeInstructions: recipe.steps.map((text) => ({ '@type': 'HowToStep', text })),
    mainEntityOfPage: absoluteUrl(path),
  };
}

/** `image` is the main product's pack shot, for link previews - never claimed as the dish. */
export function recipePageSeo(recipe: Recipe, image?: string): PageSeo {
  const path = recipePath(recipe.slug);
  const name = recipe.marathi ? `${recipe.title} (${recipe.marathi})` : recipe.title;
  return {
    title: `${name} Recipe – Ojas`,
    description: recipe.summary,
    canonicalPath: path,
    image: recipe.photo ? absoluteUrl(recipe.photo) : image,
    jsonLd: [
      recipeJsonLd(recipe),
      breadcrumbs([
        { name: 'Home', path: '/' },
        { name: 'Recipes', path: '/recipes' },
        { name: recipe.title, path },
      ]),
    ],
  };
}

export function guidePageSeo(guide: Guide, image?: string): PageSeo {
  const path = guidePath(guide.slug);
  return {
    title: `${guide.title} – Ojas`,
    description: guide.summary,
    canonicalPath: path,
    image,
    jsonLd: [
      article(guide.title, guide.summary, path),
      breadcrumbs([
        { name: 'Home', path: '/' },
        { name: 'Recipes & guides', path: '/recipes' },
        { name: guide.title, path },
      ]),
    ],
  };
}

export const RECIPES_HUB_SEO: PageSeo = {
  title: 'Maharashtrian Recipes with Jowar, Bajra, Rajgira & Modak Pith – Ojas',
  description: RECIPES_HUB_INTRO,
  canonicalPath: '/recipes',
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: RECIPES_HUB_TITLE,
      description: RECIPES_HUB_INTRO,
      url: absoluteUrl('/recipes'),
      publisher: { '@id': ORGANIZATION_ID },
      mainEntity: {
        '@type': 'ItemList',
        itemListElement: [
          ...RECIPES.map((r) => ({ name: r.title, path: recipePath(r.slug) })),
          ...GUIDES.map((g) => ({ name: g.title, path: guidePath(g.slug) })),
        ].map((item, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: item.name,
          url: absoluteUrl(item.path),
        })),
      },
    },
  ],
};

/** Not a recipe or guide we have. Kept out of the index, as an unknown product is. */
export const KITCHEN_NOT_FOUND_SEO: PageSeo = {
  title: 'Recipe not found – Ojas',
  description: 'This recipe is not on the Ojas site. Browse all our recipes and kitchen guides instead.',
  noindex: true,
};
