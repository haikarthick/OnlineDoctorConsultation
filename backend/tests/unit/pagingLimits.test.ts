import { pagingLimits } from '../../src/middleware/pagingLimits';

// Launch audit L19: paging values from the address never reach SQL as something it refuses.
const run = (query: Record<string, any>) => { const req: any = { query }; pagingLimits(req, {} as any, () => {}); return req.query; };

describe('pagingLimits', () => {
  it('drops negative, fractional and non-numeric values so the list uses its own default', () => {
    expect(run({ limit: '-1', offset: '-5', page: 'abc' })).toEqual({});
    expect(run({ limit: '2.5', offset: '1e9' })).toEqual({});
    expect(run({ limit: '0', page: '0' })).toEqual({});
  });
  it('keeps normal values and caps the page size at 500', () => {
    expect(run({ limit: '50', offset: '100', page: '3' })).toEqual({ limit: '50', offset: '100', page: '3' });
    expect(run({ limit: '100000', pageSize: '9999' })).toEqual({ limit: '500', pageSize: '500' });
    expect(run({ offset: '0', q: 'cow' })).toEqual({ offset: '0', q: 'cow' });
  });
  it('drops a repeated value (an array) rather than passing it on', () => {
    expect(run({ limit: ['10', '20'] })).toEqual({});
  });
});
