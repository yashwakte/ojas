/**
 * The recipes and guides at /recipes and /guides.
 *
 * WHY THESE PAGES EXIST. A new shop does not rank for "jowar flour" against Amazon and the big
 * brands; it can rank for "how to make soft jowar bhakri" or "which flours can I eat in upwas",
 * because those are answered by whoever explains them best, and a Pune chakki that makes the flour
 * is the right one to explain them. They are also what AI assistants quote when someone asks how
 * to cook with these flours - and each one leads to the pack it is made with.
 *
 * WHERE THE METHODS COME FROM. Wherever the Ojas pack prints a method, the recipe follows it
 * (`fromThePack`): the client's own instructions, also shown on each product page. The rest are
 * the standard Maharashtrian home methods. Nutrition figures are the ones printed on the packs.
 * No health claims beyond what the packs already say.
 *
 * Kept apart from the templates because two things print them: the pages themselves, and the
 * build step that writes them as finished HTML for search engines (tools/prerender).
 */

/** The date these pages were first published, for their structured data. */
export const KITCHEN_PUBLISHED = '2026-12-04';

export interface KitchenIngredient {
  text: string;
  /** The Ojas product this line is, by slug - linked to its page and its Add button. */
  product?: string;
}

export type RecipeOccasion = 'Everyday' | 'Upwas' | 'Festive' | 'Quick';

export interface Recipe {
  slug: string;
  title: string;
  /** The dish's Marathi name, only where it is the name people actually search for. */
  marathi?: string;
  /** One sentence for search results and link previews - under ~160 characters. */
  summary: string;
  occasion: RecipeOccasion;
  intro: readonly string[];
  /** The Ojas products the dish is made with, main one first. */
  products: readonly string[];
  makes: string;
  prepMinutes: number;
  cookMinutes: number;
  ingredients: readonly KitchenIngredient[];
  steps: readonly string[];
  tips: readonly string[];
  serveWith?: string;
  /** True when the method is the one printed on the Ojas pack. */
  fromThePack?: boolean;
  /**
   * A photograph of the finished dish, site-relative. Google shows recipe cards (photo, time,
   * rating) only for recipes with a photo of the dish, so until one exists the page is described
   * as an article instead. Never a pack shot - the photo must be the food.
   */
  photo?: string;
}

export interface GuideSection {
  heading: string;
  paragraphs?: readonly string[];
  bullets?: readonly string[];
  table?: { head: readonly string[]; rows: readonly (readonly string[])[]; caption: string };
}

export interface Guide {
  slug: string;
  title: string;
  summary: string;
  intro: readonly string[];
  products: readonly string[];
  sections: readonly GuideSection[];
  /** Recipes to read next, by slug. */
  related: readonly string[];
}

export const RECIPE_OCCASIONS: readonly { occasion: RecipeOccasion; heading: string; blurb: string }[] = [
  { occasion: 'Everyday', heading: 'Everyday', blurb: 'Bhakri, ghavan and khichdi for the daily table.' },
  { occasion: 'Upwas', heading: 'Upwas (fasting)', blurb: 'Thalipeeth, puri and shira for Ekadashi, Navratri and Shravan.' },
  { occasion: 'Festive', heading: 'Festive', blurb: 'Modak for Ganeshotsav and anarase for Diwali.' },
  { occasion: 'Quick', heading: 'Quick drinks and desserts', blurb: 'Ready in ten minutes or less.' },
];

export const RECIPES: readonly Recipe[] = [
  {
    slug: 'jowar-bhakri',
    title: 'Jowar Bhakri',
    marathi: 'ज्वारीची भाकरी',
    summary:
      'How to make soft jowar bhakri at home: knead a little dough at a time with warm water, pat it by hand and cook it on a hot tawa until it puffs.',
    occasion: 'Everyday',
    intro: [
      'Jowar bhakri is the everyday bread of a Maharashtrian kitchen - eaten with pithla, zunka, thecha or a bowl of curd. It has two ingredients, and the whole skill is in the hands.',
      'Jowar has no gluten, so the dough does not stretch and it dries quickly. That is why it is kneaded fresh for one or two bhakris at a time, with warm water, and patted out by hand rather than rolled.',
    ],
    products: ['sorghum-flour'],
    makes: '6 bhakris',
    prepMinutes: 10,
    cookMinutes: 20,
    ingredients: [
      { text: '2 cups jowar flour', product: 'sorghum-flour' },
      { text: 'About 1 cup warm water, a little at a time' },
      { text: 'A pinch of salt (optional)' },
      { text: 'Extra flour for patting' },
    ],
    steps: [
      'Heat a tawa on a medium-high flame while you make the first dough.',
      'Put about 1/3 cup of flour in a wide plate (parat) with a pinch of salt. Add warm water a spoonful at a time and knead with the heel of your palm for 2-3 minutes, until the dough is smooth and soft and no longer cracks when pressed.',
      'Roll it into a ball, dust the plate with a little flour and pat the ball outward with your fingers, turning it as you go, into a round about 6-7 inches across. If the edges crack, the dough needs a few more drops of water.',
      'Lift it onto the hot tawa, floured side down. Wet your fingers and spread a thin film of water over the top.',
      'When the water has dried, after about a minute, turn the bhakri over and cook the other side for a minute.',
      'Hold it directly over the flame with tongs for a few seconds on each side, or press it gently on the tawa with a folded cloth, until it puffs up.',
      'Knead the next portion while each bhakri cooks. Keep the finished ones wrapped in a cloth.',
    ],
    tips: [
      'Knead only enough dough for one or two bhakris at a time. Jowar dough left standing dries and cracks.',
      'Warm water binds the flour far better than cold.',
      'Fresh flour makes the softest bhakri - flour that has gone stale turns crumbly. The guide to storing flour is linked below.',
    ],
    serveWith: 'Pithla, zunka, thecha, bharli vangi, or a dab of butter.',
  },
  {
    slug: 'bajra-bhakri',
    title: 'Bajra Bhakri',
    marathi: 'बाजरीची भाकरी',
    summary:
      'Bajra bhakri the Maharashtrian way - warm water, a short knead, patted by hand and cooked on a hot tawa. The winter bread, and the one made with til for Bhogi.',
    occasion: 'Everyday',
    intro: [
      'Bajra bhakri is the winter bread of Maharashtra. Bajra is traditionally eaten through the cold months, and on Bhogi, the day before Makar Sankranti, it is made with til (sesame) pressed into the top and served with bhogichi bhaji.',
      'Bajra dough is crumblier than jowar dough, so it needs warm water, a slightly longer knead and gentle hands.',
    ],
    products: ['bajra-flour'],
    makes: '6 bhakris',
    prepMinutes: 10,
    cookMinutes: 20,
    ingredients: [
      { text: '2 cups bajra flour', product: 'bajra-flour' },
      { text: 'About 1 cup warm water, a little at a time' },
      { text: 'A pinch of salt' },
      { text: '1-2 tbsp til (sesame seeds), for Bhogi (optional)' },
    ],
    steps: [
      'Heat a tawa on a medium-high flame.',
      'Take about 1/3 cup of flour with a pinch of salt. Add warm water a spoonful at a time and knead with the heel of your palm for 3-4 minutes, until the dough holds together without cracking.',
      'Pat it out on a lightly floured plate into a round about 6 inches across. Bajra bhakri is best a little thicker than jowar bhakri. For Bhogi, sprinkle til over the top and press it in.',
      'Lift it onto the tawa, til side up, and spread a little water over the top with wet fingers.',
      'Turn it once the water dries, cook the second side, then puff it over the flame or press it gently with a cloth.',
    ],
    tips: [
      'If the dough keeps breaking, it needs more kneading, not more flour.',
      'Bajra flour has more natural oil than other flours, so it goes stale sooner. Buy what you will use in a few weeks.',
    ],
    serveWith: 'White butter and jaggery, thecha, bhogichi bhaji, or pitla.',
  },
  {
    slug: 'tandalache-ghavan',
    title: 'Tandalache Ghavan (Rice Flour Ghavan)',
    marathi: 'तांदळाचे घावन',
    summary:
      'Konkan-style rice flour ghavan: a thin, lacy pancake from just rice flour, water and salt, ready in fifteen minutes. Serve with chutney or coconut milk and jaggery.',
    occasion: 'Everyday',
    intro: [
      'Ghavan is the Konkan breakfast: a soft, lacy pancake made from nothing but rice flour, water and salt, with no soaking or fermenting.',
      'The batter is thin, it goes onto a hot tawa, and the lid does the rest.',
    ],
    products: ['rice-flour'],
    makes: '6-7 ghavan',
    prepMinutes: 5,
    cookMinutes: 15,
    ingredients: [
      { text: '1 cup rice flour', product: 'rice-flour' },
      { text: 'About 1 1/2 cups water' },
      { text: 'Salt to taste' },
      { text: 'Oil or ghee for the tawa' },
    ],
    steps: [
      'Whisk the rice flour, salt and water into a smooth, thin batter with no lumps - thinner than dosa batter, about as thin as buttermilk.',
      'Heat a tawa on a medium-high flame and grease it lightly.',
      'Stir the batter (the flour settles), then pour a ladleful starting at the outside and working in, so it spreads into a thin round with small holes.',
      'Cover and cook for 1-2 minutes, until the top is set and the edges lift away from the tawa.',
      'Lift it off. Ghavan does not need turning, but you may turn it for a few seconds if you like it drier.',
    ],
    tips: [
      'Stir the batter before every ghavan - the flour sinks to the bottom.',
      'If the ghavan sticks, the tawa is not hot enough or needs a little more oil.',
    ],
    serveWith: 'Coconut chutney, a potato bhaji, or ghatle - thick coconut milk sweetened with jaggery and cardamom.',
  },
  {
    slug: 'daliya-khichdi',
    title: 'Daliya Khichdi',
    summary:
      'Wheat daliya and moong dal khichdi in a pressure cooker - the method printed on the Ojas pack. A one-pot meal in about 30 minutes.',
    occasion: 'Everyday',
    fromThePack: true,
    intro: [
      'Daliya khichdi is a one-pot meal of broken wheat and moong dal, cooked soft in a pressure cooker and finished with a hot tempering. This is the method printed on the Ojas Wheat Daliya pack.',
      'Daliya is a whole grain rather than a flour, so it is a filling meal on its own.',
    ],
    products: ['wheat-daliya'],
    makes: '3-4 servings',
    prepMinutes: 25,
    cookMinutes: 20,
    ingredients: [
      { text: '1 bowl wheat daliya', product: 'wheat-daliya' },
      { text: '1/2 bowl moong dal' },
      { text: '1 onion and 1 tomato, chopped' },
      { text: '1 tbsp ghee' },
      { text: 'Turmeric, salt and a pinch of hing' },
      { text: '4 bowls water' },
      { text: 'For the tempering: cumin seeds, chopped garlic, ginger and green chilli, in a little ghee' },
    ],
    steps: [
      'Wash the daliya and moong dal together and soak them for 20-25 minutes. Drain.',
      'Warm the ghee in a pressure cooker and roast the daliya in it until golden.',
      'Add the dal, onion and tomato and cook for a couple of minutes.',
      'Season with turmeric, salt and hing, add four times the water, close the cooker and cook for two whistles.',
      'Let the pressure drop on its own. Meanwhile heat a little ghee, add cumin, then garlic, ginger and green chilli, and pour the tempering over the khichdi.',
    ],
    tips: [
      'Add a handful of vegetables - peas, carrot, beans - with the onion and tomato.',
      'For a softer, porridge-like khichdi, use five bowls of water instead of four.',
    ],
    serveWith: 'Curd, papad and a pickle.',
  },
  {
    slug: 'upvas-thalipeeth',
    title: 'Upvas Thalipeeth with Bhajani',
    marathi: 'उपवासाचे थालीपीठ',
    summary:
      'Crisp upvas thalipeeth from Ojas Upvas Bhajani, potato and groundnut - the method printed on the pack. Ready in 20 minutes for Ekadashi or Navratri.',
    occasion: 'Upwas',
    fromThePack: true,
    intro: [
      'Upvas thalipeeth is the fasting-day favourite: a crisp, savoury flatbread patted out by hand. Ojas Upvas Bhajani is rajgira, bhagar, sabudana and jeera already roasted and blended, so it takes one bowl instead of four packets.',
      'This is the method printed on the Ojas pack. Boiled potato is what holds the dough together, because none of the fasting flours have gluten.',
    ],
    products: ['upvas-bhajani'],
    makes: '4 thalipeeth',
    prepMinutes: 15,
    cookMinutes: 10,
    ingredients: [
      { text: '100 g Upvas Bhajani (about 1 cup)', product: 'upvas-bhajani' },
      { text: '2-3 potatoes, boiled and mashed' },
      { text: '1/4 cup roasted groundnuts, coarsely crushed' },
      { text: '1-2 green chillies, finely chopped' },
      { text: 'Rock salt (sendha namak) to taste' },
      { text: 'Water as needed, and ghee or oil for the tawa' },
    ],
    steps: [
      'Mix the bhajani with the mashed potato, crushed groundnut, green chilli and salt.',
      'Add water a little at a time and knead into a soft dough.',
      'Grease a plastic sheet (or a damp cloth or banana leaf), put a ball of dough on it and pat it flat with wet fingers into a round. Make a small hole in the middle so it cooks evenly.',
      'Turn it onto a lightly greased tawa, peel off the sheet, and drop a little ghee into the hole and around the edge.',
      'Cover and cook for 1-2 minutes, then turn it and cook the other side until crisp.',
    ],
    tips: [
      'Customs differ between families on what may be eaten on a fast. Follow your own family\'s practice for chilli, salt and groundnut.',
      'Patting on a sheet rather than the tawa itself keeps your fingers away from the heat and the thalipeeth even.',
    ],
    serveWith: 'Butter, curd or upvas chutney (groundnut, green chilli and curd).',
  },
  {
    slug: 'rajgira-thalipeeth',
    title: 'Rajgira Thalipeeth',
    summary:
      'Rajgira (amaranth) flour thalipeeth with potato and groundnut, the method on the Ojas pack. A high-protein fasting breakfast in 20 minutes.',
    occasion: 'Upwas',
    fromThePack: true,
    intro: [
      'Rajgira thalipeeth is made with amaranth flour alone, for those who keep a fast with rajgira rather than a mixed bhajani. Rajgira has 14 g of protein per 100 g - unusual for a fasting flour - so this is a breakfast that lasts.',
      'This is the method printed on the Ojas Rajgira pack.',
    ],
    products: ['rajgira-amaranth-flour'],
    makes: '4 thalipeeth',
    prepMinutes: 15,
    cookMinutes: 10,
    ingredients: [
      { text: '100 g rajgira flour (about 1 cup)', product: 'rajgira-amaranth-flour' },
      { text: '2 potatoes, boiled and grated' },
      { text: '1/4 cup roasted groundnuts, crushed' },
      { text: '1-2 green chillies, chopped' },
      { text: 'Rock salt to taste' },
      { text: 'Water as needed, and ghee for the tawa' },
    ],
    steps: [
      'Mix the rajgira flour with the grated potato, crushed groundnut, green chilli and salt.',
      'Add water a little at a time and knead to a soft dough.',
      'Pat a ball of dough flat on a greased plastic sheet.',
      'Turn it onto a lightly greased non-stick tawa, cover and cook for 1-2 minutes.',
      'Turn it over and cook the other side until crisp.',
    ],
    tips: [
      'Rajgira dough is softer than bhajani dough. If it is too sticky to pat, add a spoonful more flour.',
      'The same dough, rolled thin between two sheets and deep-fried, makes rajgira puri.',
    ],
    serveWith: 'Butter, curd or upvas chutney.',
  },
  {
    slug: 'kuttu-puri',
    title: 'Kuttu Puri (Buckwheat Puri)',
    summary:
      'Soft kuttu ki puri for vrat, made with buckwheat flour and boiled potato. How to knead, roll and fry them so they puff without breaking.',
    occasion: 'Upwas',
    intro: [
      'Kuttu puri is the classic Navratri vrat puri. Buckwheat flour has no gluten, so boiled potato is kneaded in to hold the dough together and let the puris roll out without cracking.',
    ],
    products: ['buckwheat-flour'],
    makes: '10-12 puris',
    prepMinutes: 15,
    cookMinutes: 15,
    ingredients: [
      { text: '1 cup kuttu (buckwheat) flour, plus extra for rolling', product: 'buckwheat-flour' },
      { text: '1 medium potato, boiled and finely mashed' },
      { text: 'Rock salt to taste' },
      { text: 'A little water, only if needed' },
      { text: 'Ghee or oil for frying' },
    ],
    steps: [
      'Mix the flour, mashed potato and salt. Knead, adding water only a few drops at a time - the potato brings most of the moisture. The dough should be firm, not sticky.',
      'Rest it for 5 minutes, then divide it into small balls.',
      'Roll each ball out thickly between two sheets of plastic or butter paper, dusted with kuttu flour. Kuttu puris are rolled thicker than wheat puris.',
      'Heat the ghee or oil until a pinch of dough rises at once. Slide a puri in, press it gently with the slotted spoon so it puffs, turn it, and lift it out when both sides are golden.',
    ],
    tips: [
      'Knead just before frying - a kuttu dough left to stand goes soft and sticky.',
      'If the puris break while rolling, the dough needs more potato, not more water.',
    ],
    serveWith: 'Upvas aloo bhaji or a bowl of curd.',
  },
  {
    slug: 'shingada-shira',
    title: 'Shingada Shira',
    summary:
      'Shingada (water chestnut flour) shira for fasting days - roasted in ghee, cooked with water and sugar. The method printed on the Ojas pack, ready in 15 minutes.',
    occasion: 'Upwas',
    fromThePack: true,
    intro: [
      'Shingada shira is a soft, sweet fasting-day dish of water chestnut flour roasted in ghee. Shingada is the lightest of the fasting flours, and very low in fat.',
      'This is the method printed on the Ojas Shingada pack.',
    ],
    products: ['shingada-flour'],
    makes: '3-4 servings',
    prepMinutes: 2,
    cookMinutes: 15,
    ingredients: [
      { text: '1/2 cup shingada flour', product: 'shingada-flour' },
      { text: '3-4 tbsp ghee' },
      { text: '2 cups warm water' },
      { text: '1/2 cup sugar, or to taste' },
      { text: 'Cardamom powder, and a few chopped dry fruits' },
    ],
    steps: [
      'Warm the ghee in a wide non-stick pan. Add the flour and roast it on a low flame for about 4 minutes, stirring all the time, until it turns lightly brown and smells nutty.',
      'Add the warm water, stirring briskly so no lumps form, and cook until it has been absorbed.',
      'Add the sugar and cook for 4 minutes more.',
      'Finish with cardamom and dry fruit and serve warm.',
    ],
    tips: [
      'Keep the flame low while roasting and do not stop stirring - shingada flour catches quickly.',
      'Warm water, not cold, is what keeps the shira smooth.',
    ],
  },
  {
    slug: 'ukadiche-modak',
    title: 'Ukadiche Modak',
    marathi: 'उकडीचे मोदक',
    summary:
      'Ukadiche modak for Ganesh Chaturthi with Ojas Modak Pith - the dough, the coconut-jaggery filling, shaping by hand or mould, and steaming. Method from the pack.',
    occasion: 'Festive',
    fromThePack: true,
    intro: [
      'Ukadiche modak are steamed rice-flour dumplings filled with coconut and jaggery - Bappa\'s favourite, made for Ganesh Chaturthi and every Sankashti Chaturthi.',
      'Ojas Modak Pith is fine aromatic rice flour ground for exactly this, so the shells come out smooth and soft. The method for the dough is the one printed on the pack.',
    ],
    products: ['modak-pith'],
    makes: 'About 10-12 modak',
    prepMinutes: 30,
    cookMinutes: 20,
    ingredients: [
      { text: '1 cup modak pith', product: 'modak-pith' },
      { text: '1 cup water' },
      { text: '1 tsp ghee, plus ghee to serve' },
      { text: 'A pinch of salt' },
      { text: 'For the filling: 1 cup freshly grated coconut, 3/4 cup grated jaggery, 1/4 tsp cardamom powder' },
    ],
    steps: [
      'Make the filling first: cook the coconut and jaggery together on a low flame, stirring, until the jaggery melts and the mixture thickens - about 5-7 minutes. Stir in the cardamom and let it cool.',
      'For the dough, bring the water to the boil with the ghee and salt. Lower the flame and stir in the modak pith all at once.',
      'Mix well, cover and let it rest off the heat for a few minutes.',
      'While the dough is still warm, knead it until completely smooth. Oil your palms if it sticks.',
      'Take a lime-sized ball, flatten it into a small cup with your fingers, and pinch the edge into pleats. Fill it with a spoonful of the filling, gather the pleats to a point and seal. Or press the dough into a modak mould, fill and close it.',
      'Steam the modak on a greased plate or a banana leaf for about 5 minutes.',
      'Serve hot, with a spoonful of ghee poured over.',
    ],
    tips: [
      'If the dough sticks to your hands, oil your palms. If the filling is too loose, stir in a spoonful of modak pith to thicken it (both from the pack).',
      'Keep the dough you are not using covered with a damp cloth so it does not dry and crack.',
    ],
  },
  {
    slug: 'anarase',
    title: 'Anarase',
    marathi: 'अनारसे',
    summary:
      'Diwali anarase with Ojas Anarasa Flour - already sweetened, so there is nothing to soak or grind. Mix with milk, press onto khaskhas and fry. Method from the pack.',
    occasion: 'Festive',
    fromThePack: true,
    intro: [
      'Anarase are the most demanding sweet in the Diwali faral: done the traditional way, the rice is soaked for three days, dried, ground and left to rest with jaggery for days more.',
      'Ojas Anarasa Flour is rice flour and jaggery already prepared, so the soaking, grinding and resting are done. This is the method printed on the pack.',
    ],
    products: ['anarasa-flour'],
    makes: 'One 500 g pack',
    prepMinutes: 20,
    cookMinutes: 30,
    ingredients: [
      { text: '500 g anarasa flour', product: 'anarasa-flour' },
      { text: 'Milk, a little at a time' },
      { text: 'Khaskhas (poppy seeds), for coating' },
      { text: 'Ghee or oil for frying' },
    ],
    steps: [
      'Add milk to the flour a little at a time and mix until the dough is soft.',
      'Roll small balls of dough. Press each one onto the khaskhas so the seeds coat one side, and flatten it slightly.',
      'Heat the ghee or oil to a medium temperature. Fry the anarase poppy-seed side up, spooning the hot ghee over the top, until they turn reddish.',
      'Lift them out and drain them on a tilted plate so the excess ghee runs off. Let them cool before storing.',
    ],
    tips: [
      'Fry with the poppy seeds on top - do not turn them over, or the seeds burn and fall off.',
      'Keep the flame at medium. Too hot and the outside browns before the inside cooks.',
      'Store the cooled anarase in an airtight tin.',
    ],
  },
  {
    slug: 'sattu-drink',
    title: 'Chana Sattu Drink',
    summary:
      'A cooling chana sattu drink in two minutes, salty or sweet: 3 teaspoons of roasted gram sattu, water and lemon. No cooking. Method from the Ojas pack.',
    occasion: 'Quick',
    fromThePack: true,
    intro: [
      'Sattu is roasted chana (gram) ground to a fine powder. Stirred into water it makes a filling, cooling drink with no cooking at all - 21 g of protein and 14 g of fibre per 100 g of sattu.',
      'This is the method printed on the Ojas Chana Sattu pack.',
    ],
    products: ['chana-sattu'],
    makes: '1 glass',
    prepMinutes: 2,
    cookMinutes: 0,
    ingredients: [
      { text: '3 tsp chana sattu', product: 'chana-sattu' },
      { text: '1 glass of cold water' },
      { text: 'Salt, or sugar, to taste' },
      { text: 'A squeeze of lemon' },
      { text: 'Optional for the salty version: a pinch of roasted cumin powder and a few chopped mint leaves' },
    ],
    steps: [
      'Stir the sattu into a little of the water first to make a smooth paste.',
      'Add the rest of the water and stir well.',
      'Add salt or sugar to taste and a squeeze of lemon. Drink it straight away, stirring again if it settles.',
    ],
    tips: [
      'As a food rather than a drink, mix three heaped teaspoons with water or milk into a dough (from the pack).',
    ],
  },
  {
    slug: 'ragi-malt',
    title: 'Ragi Malt (Nachni Satva) Porridge',
    summary:
      'Warm ragi malt porridge with milk in five minutes, from Ojas sprouted Ragi Malt. The method and serving sizes printed on the pack.',
    occasion: 'Quick',
    fromThePack: true,
    intro: [
      'Ragi malt - nachni satva - is sprouted finger millet, dried and milled, with sugar and cardamom already in. Whisked into milk it makes a smooth, warm porridge in five minutes.',
      'Ragi is a source of calcium and iron. This is the method printed on the Ojas Ragi Malt pack.',
    ],
    products: ['ragi-malt-sprouted'],
    makes: '1 cup',
    prepMinutes: 1,
    cookMinutes: 5,
    ingredients: [
      { text: '1-2 tbsp ragi malt', product: 'ragi-malt-sprouted' },
      { text: '1 cup milk' },
    ],
    steps: [
      'Whisk the ragi malt into the cold milk until there are no lumps.',
      'Cook on a medium flame for 3-5 minutes, stirring continuously, until it thickens.',
      'Serve warm.',
    ],
    tips: [
      'Always whisk it into cold milk first - added to hot milk it forms lumps.',
      'The pack suggests 1 tbsp (10 g) a serving for children from six months to two years and 2 tbsp (15 g) from two years up. The malt contains sugar. If it is for a baby, ask your paediatrician first.',
    ],
  },
  {
    slug: 'fruit-custard',
    title: 'Fruit Custard',
    summary:
      'Fruit custard for four in ten minutes with Ojas Custard Powder - vanilla, mango, strawberry or pineapple. The pack\'s method, chilled and topped with fruit.',
    occasion: 'Quick',
    fromThePack: true,
    intro: [
      'Fruit custard is the dessert every child finishes: thick, cold custard with chopped fruit stirred through. Ojas makes it in four flavours, and the method on every pack is the same.',
    ],
    products: [
      'custard-powder-vanilla-flavour',
      'custard-powder-mango-flavour',
      'custard-powder-strawberry-flavour',
      'custard-powder-pineapple-flavour',
    ],
    makes: '4 servings',
    prepMinutes: 5,
    cookMinutes: 5,
    ingredients: [
      { text: '30 g custard powder (2 tablespoons), any flavour', product: 'custard-powder-vanilla-flavour' },
      { text: '1/2 litre milk' },
      { text: '3/4 cup sugar' },
      { text: 'Chopped fruit - banana, apple, grapes, pomegranate, mango' },
    ],
    steps: [
      'Put the custard powder in a bowl, add 125 ml of the milk and mix to a smooth paste.',
      'Boil the remaining 375 ml of milk with the sugar, stir, and take it off the heat.',
      'Stir in the paste, return the pan to the flame and cook for 2-3 minutes, stirring continuously so no lumps form.',
      'Let it cool, then refrigerate for 30-45 minutes.',
      'Stir in the chopped fruit and serve chilled.',
    ],
    tips: [
      'Add the fruit just before serving - banana and apple darken if they sit in the custard for hours.',
      'Pineapple custard is lovely with fresh pineapple and pomegranate; mango custard with a little cream.',
    ],
  },
];

export const GUIDES: readonly Guide[] = [
  {
    slug: 'upwas-flours',
    title: 'Upwas Flours: Which Flours Can You Eat on a Fast?',
    summary:
      'A guide to the flours used for Maharashtrian upwas - rajgira, shingada, kuttu, bhagar and bhajani - what each one makes, and how to cook without gluten.',
    intro: [
      'On a Maharashtrian upwas - Ekadashi, Navratri, Mahashivratri, the Shravan Mondays - the everyday grains are set aside. Wheat, rice, jowar and bajra are not eaten, and the kitchen turns to a small set of fasting flours instead.',
      'Customs differ from family to family, so treat this as a guide to the common practice and follow your own family\'s rules where they differ.',
    ],
    products: ['rajgira-amaranth-flour', 'shingada-flour', 'buckwheat-flour', 'upvas-bhajani'],
    sections: [
      {
        heading: 'The fasting flours, and what each one makes',
        table: {
          caption: 'Protein and energy per 100 g, as printed on the Ojas packs.',
          head: ['Flour', 'Also called', 'Best for', 'Protein', 'Energy'],
          rows: [
            ['Rajgira', 'Amaranth, राजगिरा', 'Thalipeeth, puri, ladoo', '14.2 g', '315 kcal'],
            ['Kuttu', 'Buckwheat', 'Puri, paratha, pakoda', '13.2 g', '340 kcal'],
            ['Shingada', 'Water chestnut, singhara', 'Shira, puri, pakoda', '7.9 g', '348 kcal'],
            ['Upvas Bhajani', 'Rajgira, bhagar, sabudana, jeera', 'Thalipeeth', '11 g', '358 kcal'],
          ],
        },
      },
      {
        heading: 'Rajgira (amaranth)',
        paragraphs: [
          'Rajgira is the most versatile fasting flour and the richest in protein. It makes thalipeeth, puri, paratha and, with jaggery, ladoo. Its dough is soft, so it needs boiled potato to bind it.',
        ],
      },
      {
        heading: 'Kuttu (buckwheat)',
        paragraphs: [
          'Kuttu is the flour for vrat puri, especially in Navratri. It has an earthy, slightly nutty taste. Knead it with boiled potato just before frying - a kuttu dough left to stand turns sticky.',
        ],
      },
      {
        heading: 'Shingada (water chestnut)',
        paragraphs: [
          'Shingada is the lightest of the fasting flours and very low in fat. It is best known for shingada shira, and it also makes puri and the batter for fasting pakoda.',
        ],
      },
      {
        heading: 'Bhajani - the ready blend',
        paragraphs: [
          'Upvas bhajani is several fasting staples roasted and ground together, so a thalipeeth needs one bowl instead of four packets. Ojas Upvas Bhajani is rajgira, bhagar (barnyard millet, also called vari or sama), sabudana and jeera.',
        ],
      },
      {
        heading: 'Cooking without gluten: three rules',
        bullets: [
          'Bind with potato. None of the fasting flours has gluten, so a boiled, mashed potato is what holds a dough together.',
          'Knead just before cooking. Fasting doughs dry out or go sticky if they stand.',
          'Use rock salt (sendha namak) - the salt most families use on a fast.',
        ],
      },
    ],
    related: ['upvas-thalipeeth', 'rajgira-thalipeeth', 'kuttu-puri', 'shingada-shira'],
  },
  {
    slug: 'jowar-bajra-ragi',
    title: 'Jowar, Bajra or Ragi? How the Three Millet Flours Differ',
    summary:
      'Jowar, bajra and ragi flour compared: taste, what each makes, nutrition per 100 g from the Ojas packs, the season each belongs to, and how long each keeps.',
    intro: [
      'Jowar (sorghum), bajra (pearl millet) and ragi (finger millet, nachni) are the three millets of the Maharashtrian kitchen. All three are naturally free of gluten, all three make bhakri - and they are not interchangeable.',
    ],
    products: ['sorghum-flour', 'bajra-flour', 'ragi-flour'],
    sections: [
      {
        heading: 'At a glance',
        table: {
          caption: 'Per 100 g, as printed on the Ojas packs.',
          head: ['', 'Jowar', 'Bajra', 'Ragi'],
          rows: [
            ['Marathi', 'ज्वारी', 'बाजरी', 'नाचणी'],
            ['Taste', 'Mild, slightly sweet', 'Earthy, nutty', 'Earthy, slightly bitter'],
            ['Best for', 'Everyday bhakri, roti', 'Winter bhakri, thalipeeth', 'Porridge, dosa, bhakri'],
            ['Energy', '371 kcal', '387 kcal', '336 kcal'],
            ['Protein', '9.7 g', '12.9 g', '7.6 g'],
            ['Fat', '3.5 g', '4.5 g', '1.9 g'],
            ['Best before', '4 months', '4 months', '4 months'],
          ],
        },
      },
      {
        heading: 'Jowar - the everyday bhakri',
        paragraphs: [
          'Jowar is the most common bhakri flour in Maharashtra: mild, soft when made well, and eaten year round with pithla, zunka or thecha. If you are making bhakri for the first time, start with jowar.',
        ],
      },
      {
        heading: 'Bajra - the winter millet',
        paragraphs: [
          'Bajra has the most protein of the three, is rich in iron, and is traditionally eaten through the cold months. It makes a thicker, more rustic bhakri - with til on Bhogi - and its dough is crumblier, so it needs warm water and a longer knead.',
          'Bajra also has the most natural oil, which is why bajra flour goes stale fastest. Buy it in amounts you will finish in a few weeks.',
        ],
      },
      {
        heading: 'Ragi - porridge and more',
        paragraphs: [
          'Ragi is the lowest in energy and fat of the three. It is best known as porridge and as ragi dosa, and it makes a darker, softer bhakri. Sprouted and malted, it becomes ragi malt (nachni satva).',
        ],
      },
      {
        heading: 'Which should you buy?',
        bullets: [
          'For everyday bhakri: jowar.',
          'For winter, or a heartier bhakri: bajra.',
          'For porridge, dosa or a children\'s breakfast: ragi.',
          'Many households keep two and alternate - jowar most days, bajra in winter.',
        ],
      },
    ],
    related: ['jowar-bhakri', 'bajra-bhakri', 'ragi-malt'],
  },
  {
    slug: 'store-flour',
    title: 'How to Store Flour So It Stays Fresh',
    summary:
      'How long jowar, bajra, ragi, rice and fasting flours keep, how to store them through a Pune monsoon, and how to tell when flour has gone stale.',
    intro: [
      'Stone-ground flour is fresh flour, and fresh flour does not keep forever. The packs carry the rule in one line - cool, dry, out of the sun, airtight once opened - and this guide explains the why, and what to do in a humid monsoon.',
    ],
    products: ['sorghum-flour', 'bajra-flour', 'ragi-flour', 'rice-flour'],
    sections: [
      {
        heading: 'How long each flour keeps',
        table: {
          caption: 'Best before, from the date of packaging, as printed on the Ojas packs.',
          head: ['Flour', 'Best before'],
          rows: [
            ['Jowar, bajra, ragi', '4 months'],
            ['Rice flour, modak pith, anarasa flour', '6 months'],
            ['Rajgira, shingada, kuttu, upvas bhajani', '6 months'],
            ['Wheat daliya, chana sattu, ragi malt', '6 months'],
          ],
        },
      },
      {
        heading: 'Why millet flours go stale first',
        paragraphs: [
          'Whole millet flour keeps the germ of the grain, and with it the grain\'s natural oil. Once the grain is ground, that oil meets the air and slowly turns rancid. Bajra, with the most oil, goes first. That is also why fresh, stone-ground flour tastes the way it does - and why it is worth buying in smaller amounts more often.',
        ],
      },
      {
        heading: 'The rules',
        bullets: [
          'Once the pack is open, move the flour into a clean, dry, airtight container.',
          'Keep it somewhere cool and dark - not beside the stove or in a sunny window.',
          'Always use a dry spoon. One wet spoon brings damp, and damp brings lumps and insects.',
          'Do not top up an old container with new flour. Finish the old flour, wash and dry the container, then fill it.',
          'Buy what you will use in about a month.',
        ],
      },
      {
        heading: 'In the monsoon',
        paragraphs: [
          'Pune\'s monsoon humidity is hard on flour. In June to September, keep millet flours in an airtight container in the fridge. Before opening a cold container, let it come to room temperature, or water will condense on the flour inside.',
        ],
      },
      {
        heading: 'How to tell flour has gone off',
        bullets: [
          'It smells sour, bitter or like old oil instead of like grain.',
          'Bhakri made with it turns bitter or crumbles badly.',
          'There are clumps that do not break when pressed, webbing, or insects.',
          'When in doubt, throw it out - stale flour will not make good food.',
        ],
      },
    ],
    related: ['jowar-bhakri', 'bajra-bhakri', 'tandalache-ghavan'],
  },
];

export const RECIPES_HUB_TITLE = 'Recipes & Kitchen Guides';
export const RECIPES_HUB_INTRO =
  'Bhakri, thalipeeth, modak, anarase and more - how to cook with every Ojas flour, with the methods printed on our packs, from a Pune chakki that has been grinding them since 2007.';

export function recipePath(slug: string): string {
  return `/recipes/${slug}`;
}

export function guidePath(slug: string): string {
  return `/guides/${slug}`;
}

export function findRecipe(slug: string): Recipe | undefined {
  return RECIPES.find((r) => r.slug === slug);
}

export function findGuide(slug: string): Guide | undefined {
  return GUIDES.find((g) => g.slug === slug);
}

/** "PT25M" - the ISO 8601 durations structured data uses. */
export function isoMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `PT${h ? `${h}H` : ''}${m || !h ? `${m}M` : ''}`;
}

export function totalMinutes(recipe: Recipe): number {
  return recipe.prepMinutes + recipe.cookMinutes;
}

/** The guides that point at a recipe, so a recipe can link back to them. */
export function guidesFor(recipeSlug: string): Guide[] {
  return GUIDES.filter((g) => g.related.includes(recipeSlug));
}
