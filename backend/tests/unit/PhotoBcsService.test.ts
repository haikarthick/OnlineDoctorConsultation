jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
import { readSuggestion } from '../../src/services/nutrition/PhotoBcsService';

describe('a body score suggested from a photo is accepted only in the exact shape (NUT-079)', () => {
  it('reads a good answer', () => {
    expect(readSuggestion('{"score": 3.5, "confidence": "medium"}', 5)).toEqual({ score: 3.5, scale: 5, confidence: 'medium' });
  });
  it.each(['no idea', '{"score": 7, "confidence": "high"}', '{"score": 3.2, "confidence": "high"}', '{"score": 3}', '{"score": null}', null])('treats %s as not clear', text => {
    expect(readSuggestion(text as string | null, 5).score).toBeNull();
  });
});
