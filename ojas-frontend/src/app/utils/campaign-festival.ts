import { CampaignBannerConfig } from '../models/interfaces';

/** How long a campaign that names a festival stays up after it was last saved. Long enough to
 * publish Diwali artwork a month ahead, short enough that it is gone before the next festival. */
export const FESTIVAL_CAMPAIGN_DAYS = 45;

const FESTIVAL_NAMES =
  /\b(ganesh\w*|ganpati|ganapati|chaturthi|navratri|navaratri|dasara|dussehra|diwali|deepavali|janmash\w*|gokulashtami|raksha\s?bandhan|gudi\s?padwa|holi|sankrant\w*|bhogi|(maha)?\s?shivratri|new year|christmas|eid)\b|गणेश|गणपती|चतुर्थी|नवरात्र|दसरा|दिवाळी|जन्माष्टमी|गोकुळाष्टमी|रक्षाबंधन|गुढीपाडवा|होळी|संक्रांत|भोगी|शिवरात्र|नवीन वर्ष/i;

/**
 * Whether a campaign belongs to a festival that has been and gone, so customers should no longer
 * see it.
 *
 * "This Ganesh Chaturthi" was still the first thing under the hero in late December, because
 * taking a campaign down depended on somebody remembering to. A campaign that names a festival now
 * retires itself. Nothing is deleted: saving it again in the admin console restarts the clock, so
 * next year it takes one tap. A campaign that names no festival ("Winter special") is the owner's
 * to end.
 */
export function isFestivalOver(campaign: CampaignBannerConfig, now: Date = new Date()): boolean {
  const words = `${campaign.title} ${campaign.subtitle} ${campaign.featuredSectionTitle}`;
  if (!FESTIVAL_NAMES.test(words)) return false;

  const saved = Date.parse(campaign.updatedAt);
  if (Number.isNaN(saved)) return false;
  return now.getTime() - saved > FESTIVAL_CAMPAIGN_DAYS * 24 * 60 * 60 * 1000;
}
