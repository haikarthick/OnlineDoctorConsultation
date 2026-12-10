import { estimateMethane, METHANE_METHOD, ymFor, MethaneSubject } from '../../src/services/sustainability/methane';

const sub = (over: Partial<MethaneSubject> = {}): MethaneSubject => ({ klass: 'cattle_buffalo', dryMatterKg: 0, milkLitres: 0, heads: 1, forageDryMatterKg: 0, ...over });

describe('methane estimate (NUT-022, IPCC 2019 Refinement Vol 4 Ch 10, Eq. 10.21)', () => {
  it('uses 18.45 MJ/kg DM and 55.65 MJ/kg CH4, and says it is the 2019 method', () => {
    expect(METHANE_METHOD.mjPerKgDryMatter).toBe(18.45);
    expect(METHANE_METHOD.mjPerKgMethane).toBe(55.65);
    expect(METHANE_METHOD.version).toMatch(/^ipcc2019/);
  });

  describe('Ym by animal (Tables 10.12 and 10.13)', () => {
    it('sheep 6.7, goats 5.5, other ruminants take the non-dairy cattle value 6.3', () => {
      expect(ymFor(sub({ klass: 'sheep', dryMatterKg: 10 }))).toBe(6.7);
      expect(ymFor(sub({ klass: 'goat', dryMatterKg: 10 }))).toBe(5.5);
      expect(ymFor(sub({ klass: 'other_ruminant', dryMatterKg: 10 }))).toBe(6.3);
      expect(ymFor(sub({ klass: null, dryMatterKg: 10 }))).toBe(6.3);
    });
    it('a cow in milk: by yearly milk per head - over 8500 kg 6.0, 5000 to 8500 kg 6.3, under 5000 kg 6.5', () => {
      // 28 days: litres x 1.03 x 365/28 = kg per year
      const perYear = (kg: number) => kg / 1.03 / (365 / 28);
      expect(ymFor(sub({ dryMatterKg: 300, milkLitres: perYear(9000) }))).toBe(6.0);
      expect(ymFor(sub({ dryMatterKg: 300, milkLitres: perYear(6000) }))).toBe(6.3);
      expect(ymFor(sub({ dryMatterKg: 300, milkLitres: perYear(3000) }))).toBe(6.5);
    });
    it('a group is judged per head, not per group', () => {
      const perYear = (kg: number) => kg / 1.03 / (365 / 28);
      // 10 cows giving 3000 kg each a year = 30000 kg for the group: low producers, not high
      expect(ymFor(sub({ dryMatterKg: 3000, milkLitres: perYear(30000), heads: 10 }))).toBe(6.5);
    });
    it('cattle with no milk: a ration with almost no forage is a feedlot (4.0), otherwise the mixed value 6.3', () => {
      expect(ymFor(sub({ dryMatterKg: 100, forageDryMatterKg: 5 }))).toBe(4.0);
      expect(ymFor(sub({ dryMatterKg: 100, forageDryMatterKg: 60 }))).toBe(6.3);
    });
  });

  it('100 kg of dry matter for a goat gives 5.5% of 18.45 MJ per kg, divided by 55.65', () => {
    const e = estimateMethane({ subjects: [sub({ klass: 'goat', dryMatterKg: 100 })], feedWithoutTypeKg: 0 });
    // 100 x 18.45 x 0.055 / 55.65 = 1.82 kg
    expect(e.methaneKg).toBe(1.8);
    expect(e.ymPct).toBe(5.5);
  });

  it('adds up animals with different Ym and reports the average, and per kg of milk', () => {
    const e = estimateMethane({
      subjects: [sub({ klass: 'sheep', dryMatterKg: 50 }), sub({ klass: 'goat', dryMatterKg: 50, milkLitres: 100 })],
      feedWithoutTypeKg: 0,
    });
    // (50 x 18.45 x 0.067 + 50 x 18.45 x 0.055) / 55.65 = 2.0 kg
    expect(e.methaneKg).toBe(2);
    expect(e.ymPct).toBe(6.1);
    expect(e.milkKg).toBe(103);
    expect(e.gramsPerKgMilk).toBe(19.6);
    expect(e.estimate).toBe(true);
    expect(e.missing).toBeNull();
  });

  it('says what is missing instead of guessing', () => {
    expect(estimateMethane({ subjects: [sub({ milkLitres: 10 })], feedWithoutTypeKg: 50 })).toMatchObject({ methaneKg: null, gramsPerKgMilk: null, ymPct: null, missing: 'feed', feedWithoutTypeKg: 50 });
    expect(estimateMethane({ subjects: [sub({ dryMatterKg: 40 })], feedWithoutTypeKg: 0 })).toMatchObject({ gramsPerKgMilk: null, missing: 'milk' });
  });

  it('never goes negative on bad input', () => {
    const e = estimateMethane({ subjects: [sub({ dryMatterKg: -5, milkLitres: Number.NaN })], feedWithoutTypeKg: -1 });
    expect(e).toMatchObject({ methaneKg: null, feedWithoutTypeKg: 0, milkKg: 0 });
  });
});
