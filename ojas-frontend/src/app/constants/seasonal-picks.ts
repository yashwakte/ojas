/** A day of any year: month 1-12, day 1-31. */
export interface MonthDay {
  month: number;
  day: number;
}

export interface SeasonalPicks {
  id: string;
  marathi: string;
  /** `{year}` is replaced with the year being welcomed; a word in *asterisks* gets the accent. */
  title: string;
  blurb: string;
  /** Product slugs, in the order they are shown. One that is sold out or gone is left out. */
  slugs: readonly string[];
  /** First and last day it shows, both included. May run over the new year. */
  from: MonthDay;
  to: MonthDay;
}

/**
 * The set of packs the home page leads with at a given time of year.
 *
 * These switch themselves on and off by date, every year, so the top of the shop is never left
 * advertising a festival that has passed because nobody had time to change it. The owner's own
 * campaigns still show, below this. Prices always come from the catalogue: nothing here is a
 * discount, only a choice of packs that belong together.
 *
 * Bhogi is the day before Makar Sankranti, which falls on 14 or 15 January, so the copy names the
 * festival and never a date.
 */
export const SEASONAL_PICKS: readonly SeasonalPicks[] = [
  {
    id: 'new-year',
    marathi: 'नवीन वर्षाच्या शुभेच्छा',
    title: 'A wholesome start to *{year}*',
    blurb: 'Sprouted ragi malt, chana sattu, wheat daliya and jowar. Four packs for an everyday kitchen.',
    slugs: ['ragi-malt-sprouted', 'chana-sattu', 'wheat-daliya', 'sorghum-flour'],
    from: { month: 12, day: 20 },
    to: { month: 1, day: 7 },
  },
  {
    id: 'bhogi',
    marathi: 'भोगी आणि मकर संक्रांत',
    title: 'Bajrichi bhakri for *Bhogi*',
    blurb: 'Bajra for the til bhakri, with jowar, nachni and rice flour for the rest of the winter.',
    slugs: ['bajra-flour', 'sorghum-flour', 'ragi-flour', 'rice-flour'],
    from: { month: 1, day: 8 },
    to: { month: 1, day: 15 },
  },
];

/** The set showing on this day, with its title ready to print, or null between seasons. */
export function seasonalPicksOn(date: Date): SeasonalPicks | null {
  const today = (date.getMonth() + 1) * 100 + date.getDate();
  const picks = SEASONAL_PICKS.find(({ from, to }) => {
    const start = from.month * 100 + from.day;
    const end = to.month * 100 + to.day;
    return start <= end ? today >= start && today <= end : today >= start || today <= end;
  });
  if (!picks) return null;

  // In the last days of December the year being welcomed is the next one.
  const year = date.getMonth() === 11 ? date.getFullYear() + 1 : date.getFullYear();
  return { ...picks, title: picks.title.replace('{year}', String(year)) };
}
