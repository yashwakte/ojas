import { SEASONAL_PICKS, seasonalPicksOn } from './seasonal-picks';

describe('seasonalPicksOn', () => {
  const on = (iso: string) => seasonalPicksOn(new Date(`${iso}T12:00:00`));

  it('leads with the New Year set across the turn of the year, naming the year being welcomed', () => {
    expect(on('2026-12-19')).toBeNull();
    expect(on('2026-12-20')?.title).toBe('A wholesome start to *2027*');
    expect(on('2026-12-31')?.title).toBe('A wholesome start to *2027*');
    expect(on('2027-01-01')?.title).toBe('A wholesome start to *2027*');
    expect(on('2027-01-07')?.id).toBe('new-year');
  });

  it('hands over to Bhogi and then switches itself off after Sankranti', () => {
    expect(on('2027-01-08')?.id).toBe('bhogi');
    expect(on('2027-01-15')?.id).toBe('bhogi');
    expect(on('2027-01-16')).toBeNull();
    expect(on('2027-09-14')).toBeNull();
  });

  it('comes back by itself the next year', () => {
    expect(on('2027-12-25')?.title).toBe('A wholesome start to *2028*');
  });

  it('never has two sets claiming the same day', () => {
    for (let d = new Date(2027, 0, 1); d.getFullYear() === 2027; d.setDate(d.getDate() + 1)) {
      const today = (d.getMonth() + 1) * 100 + d.getDate();
      const showing = SEASONAL_PICKS.filter(({ from, to }) => {
        const start = from.month * 100 + from.day;
        const end = to.month * 100 + to.day;
        return start <= end ? today >= start && today <= end : today >= start || today <= end;
      });
      expect(showing.length).withContext(d.toDateString()).toBeLessThanOrEqual(1);
    }
  });
});
