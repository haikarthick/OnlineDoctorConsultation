import { evaluateRationFeed } from '../../src/services/nutrition/engine/rules';

/** NUT-179: recorded feed vs the active ration, for animals and herds (the same rule as a feeding table). */
const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const days = (kg: number, count: number) => Array.from({ length: count }, (_, i) => ({ date: day(i + 1), kg }));

describe('feed recorded against the ration', () => {
  it('fed well below the ration over the week raises feed_below_need with the percent and days', () => {
    const flags = evaluateRationFeed({ plannedKgPerDay: 10, recorded: days(5, 5) });
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ type: 'feed_below_need', params: { pct: 50, days: 5 } });
  });
  it('fed well above it raises feed_above_need', () => {
    expect(evaluateRationFeed({ plannedKgPerDay: 10, recorded: days(14, 5) })[0].type).toBe('feed_above_need');
  });
  it('fed to the ration raises nothing', () => {
    expect(evaluateRationFeed({ plannedKgPerDay: 10, recorded: days(10, 5) })).toEqual([]);
    expect(evaluateRationFeed({ plannedKgPerDay: 10, recorded: days(9, 5) })).toEqual([]);
  });
  it('too few recorded days is not judged (a farmer who records twice a week is not told the animal is starving)', () => {
    expect(evaluateRationFeed({ plannedKgPerDay: 10, recorded: days(2, 2) })).toEqual([]);
  });
  it('feed older than a week is ignored', () => {
    const old = Array.from({ length: 6 }, (_, i) => ({ date: day(20 + i), kg: 1 }));
    expect(evaluateRationFeed({ plannedKgPerDay: 10, recorded: old })).toEqual([]);
  });
});
