jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
import { readDraft, readPetDraft } from '../../src/services/FeedDraftService';
import { summaryLines } from '../../src/services/nutrition/VetSummaryService';

describe('a feed entry draft is accepted only from the farm\'s own list (NUT-081)', () => {
  it('maps the number to the stock feed', () => {
    expect(readDraft('{"feed": 2, "quantityKg": 5}', ['a', 'b'])).toEqual({ feedId: 'b', quantityKg: 5 });
  });
  it.each(['{"feed": 3, "quantityKg": -1}', '{"feed": "b", "quantityKg": "5"}', 'sorry', null])('leaves %s empty', text => {
    expect(readDraft(text as string | null, ['a', 'b'])).toEqual({ feedId: null, quantityKg: null });
  });
});

describe('the pet feeding draft and the vet summary lines', () => {
  it('keeps only a food name and a sensible weight', () => {
    expect(readPetDraft('{"food": "Chicken kibble", "grams": 80}')).toEqual({ label: 'Chicken kibble', grams: 80 });
    expect(readPetDraft('{"food": 5, "grams": "80"}')).toEqual({ label: null, grams: null });
  });
  it('tags each summary line with its records', () => {
    expect(summaryLines('BODY: 20 kg.\nsomething else')).toEqual([{ area: 'body', text: '20 kg.' }, { area: null, text: 'something else' }]);
  });
});
