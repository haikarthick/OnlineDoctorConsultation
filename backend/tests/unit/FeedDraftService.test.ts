jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
import { readDraft } from '../../src/services/FeedDraftService';

describe('a feed entry draft is accepted only from the farm\'s own list (NUT-081)', () => {
  it('maps the number to the stock feed', () => {
    expect(readDraft('{"feed": 2, "quantityKg": 5}', ['a', 'b'])).toEqual({ feedId: 'b', quantityKg: 5 });
  });
  it.each(['{"feed": 3, "quantityKg": -1}', '{"feed": "b", "quantityKg": "5"}', 'sorry', null])('leaves %s empty', text => {
    expect(readDraft(text as string | null, ['a', 'b'])).toEqual({ feedId: null, quantityKg: null });
  });
});
