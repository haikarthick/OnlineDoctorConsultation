import { splitOverBatches, matchPrescribed } from '../../src/services/ClinicStockService';

describe('clinic stock: taking from batches', () => {
  const b = (id: string, quantity: number) => ({ id, quantity });

  it('takes from the first batch in the given order, then the next', () => {
    expect(splitOverBatches(7, [b('opened', 3), b('early', 10), b('late', 10)])).toEqual([{ batch: b('opened', 3), take: 3 }, { batch: b('early', 10), take: 4 }]);
  });
  it('handles half millilitres without drift', () => {
    expect(splitOverBatches(0.3, [b('a', 0.1), b('b', 0.2)])?.map(p => p.take)).toEqual([0.1, 0.2]);
  });
  it('refuses when the batches do not hold enough', () => {
    expect(splitOverBatches(5, [b('a', 2), b('b', 2.5)])).toBeNull();
    expect(splitOverBatches(1, [])).toBeNull();
  });
  it('skips empty batches', () => {
    expect(splitOverBatches(1, [b('a', 0), b('b', 2)])).toEqual([{ batch: b('b', 2), take: 1 }]);
  });
});

describe('clinic stock: what was prescribed today and is on the shelf', () => {
  const item = (name: string, left = 5, genericName: string | null = null) => ({ name, left, genericName });

  it('finds the shelf item whose words are all in the prescribed name, salt included', () => {
    const shelf = [item('Meloxicam'), item('Ceftriaxone Vial'), item('Melonex', 5, 'Meloxicam'), item('Ivermectin')];
    expect(matchPrescribed(['Inj. Meloxicam 5mg/ml', 'Tab Ivermectin 10 mg'], shelf).map(i => i.name)).toEqual(['Meloxicam', 'Melonex', 'Ivermectin']);
  });
  it('does not offer an empty item, or one that only shares a word', () => {
    expect(matchPrescribed(['Ceftriaxone 1g'], [item('Ceftriaxone Vial'), item('Ceftriaxone', 0)])).toEqual([]);
  });
  it('works in other scripts', () => {
    expect(matchPrescribed(['मेलॉक्सिकैम इंजेक्शन'], [item('मेलॉक्सिकैम')]).length).toBe(1);
  });
});
