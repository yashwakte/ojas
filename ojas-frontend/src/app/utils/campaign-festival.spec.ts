import { CampaignBannerConfig } from '../models/interfaces';
import { isFestivalOver } from './campaign-festival';

describe('isFestivalOver', () => {
  const campaign = (overrides: Partial<CampaignBannerConfig>): CampaignBannerConfig => ({
    id: 'c1',
    title: '',
    subtitle: '',
    ctaText: 'Shop Now',
    ctaLink: '/products',
    backgroundImageUrl: '',
    isActive: true,
    featuredSectionTitle: 'This Campaign',
    featuredProductIds: [],
    fallbackBestsellerProductIds: [],
    createdAt: '2026-08-12T09:44:12Z',
    updatedAt: '2026-09-11T05:32:44Z',
    ...overrides,
  });
  const ganesh = campaign({ featuredSectionTitle: 'This Ganesh Chaturthi' });

  it('retires the Ganesh Chaturthi campaign that was still up in December', () => {
    expect(isFestivalOver(ganesh, new Date('2026-12-26T12:00:00Z'))).toBeTrue();
  });

  it('keeps it up through the festival itself', () => {
    expect(isFestivalOver(ganesh, new Date('2026-09-25T12:00:00Z'))).toBeFalse();
  });

  it('brings it back when the owner saves it again next year', () => {
    const saved = { ...ganesh, updatedAt: '2027-08-25T09:00:00Z' };
    expect(isFestivalOver(saved, new Date('2027-09-04T12:00:00Z'))).toBeFalse();
  });

  it('reads the festival from the title, and in Marathi', () => {
    const now = new Date('2026-12-26T12:00:00Z');
    expect(isFestivalOver(campaign({ title: 'Krishna Janmashthami' }), now)).toBeTrue();
    expect(isFestivalOver(campaign({ title: 'दिवाळी फराळ' }), now)).toBeTrue();
  });

  it('never retires a campaign that names no festival', () => {
    const now = new Date('2027-12-26T12:00:00Z');
    expect(isFestivalOver(campaign({ title: 'Winter special' }), now)).toBeFalse();
    expect(isFestivalOver(campaign({ title: 'Holiday breakfasts' }), now)).toBeFalse();
  });

  it('leaves a campaign alone when its date cannot be read', () => {
    expect(isFestivalOver({ ...ganesh, updatedAt: '' }, new Date('2026-12-26'))).toBeFalse();
  });
});
