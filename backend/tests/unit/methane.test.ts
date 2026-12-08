import { estimateMethane, METHANE_METHOD } from '../../src/services/sustainability/methane';

describe('methane estimate (NUT-022, IPCC 2006 Eq. 10.21)', () => {
  it('uses Ym 6.5%, 18.45 MJ/kg DM and 55.65 MJ/kg CH4', () => {
    expect(METHANE_METHOD.ymPct).toBe(6.5);
    expect(METHANE_METHOD.mjPerKgDryMatter).toBe(18.45);
    expect(METHANE_METHOD.mjPerKgMethane).toBe(55.65);
  });

  it('100 kg of dry matter gives about 2.2 kg of methane; per kg of milk from 100 L', () => {
    const e = estimateMethane({ dryMatterKg: 100, feedWithoutTypeKg: 0, milkLitres: 100 });
    // 100 x 18.45 x 0.065 / 55.65 = 2.155 kg
    expect(e.methaneKg).toBe(2.2);
    expect(e.milkKg).toBe(103);
    // 2154.99 g / 103 kg
    expect(e.gramsPerKgMilk).toBe(20.9);
    expect(e.estimate).toBe(true);
    expect(e.missing).toBeNull();
  });

  it('says what is missing instead of guessing', () => {
    expect(estimateMethane({ dryMatterKg: 0, feedWithoutTypeKg: 50, milkLitres: 10 })).toMatchObject({ methaneKg: null, gramsPerKgMilk: null, missing: 'feed', feedWithoutTypeKg: 50 });
    expect(estimateMethane({ dryMatterKg: 40, feedWithoutTypeKg: 0, milkLitres: 0 })).toMatchObject({ gramsPerKgMilk: null, missing: 'milk' });
  });

  it('never goes negative on bad input', () => {
    const e = estimateMethane({ dryMatterKg: -5, feedWithoutTypeKg: -1, milkLitres: Number.NaN });
    expect(e).toMatchObject({ methaneKg: null, feedWithoutTypeKg: 0, milkKg: 0 });
  });
});
