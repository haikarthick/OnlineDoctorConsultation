import database from '../../src/utils/database';
import marketplaceService from '../../src/services/MarketplaceService';

jest.mock('../../src/utils/database');
jest.mock('../../src/services/NotificationService', () => ({
  __esModule: true,
  default: { createNotification: jest.fn().mockResolvedValue({}) },
}));

const pool = database as jest.Mocked<typeof database>;
const q = pool.query as jest.Mock;
const listing = (over: any = {}) => ({ id: 'l1', seller_id: 's1', status: 'active', admin_approved: true, price: '1000', quantity: 3, listing_type: 'fixed_price', title: 'Gir cow', ...over });

// Launch audit S5 / S10 / S11 (docs/modules/launch-readiness-2026-12-29.md).
describe('marketplace reservation rules', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (pool as any).transaction = jest.fn(async (cb: any) => cb({ query: pool.query }));
  });

  it('S5: the buyer cannot set the price; the seller\'s price is charged', async () => {
    q.mockResolvedValueOnce({ rows: [listing()] })          // listing FOR UPDATE
      .mockResolvedValueOnce({ rows: [{ value: '5' }] })    // limit setting
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })          // open reservations
      .mockResolvedValueOnce({ rows: [] })                  // INSERT order
      .mockResolvedValueOnce({ rows: [] })                  // UPDATE listing
      .mockResolvedValue({ rows: [{ id: 'o1' }] });
    await marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1', unitPrice: 1, quantity: 2 });
    const insert = q.mock.calls.find(c => String(c[0]).includes('INSERT INTO marketplace_orders'))!;
    expect(insert[1][5]).toBe(1000);
    expect(insert[1][6]).toBe(2000);
  });

  it('S5: more than the seller has is refused with MP_QTY_OVER', async () => {
    q.mockResolvedValueOnce({ rows: [listing({ quantity: 1 })] });
    await expect(marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1', quantity: 5 })).rejects.toMatchObject({ errorCode: 'MP_QTY_OVER', statusCode: 400 });
  });

  it('S5: a buyer holding the limit cannot reserve another (MP_TOO_MANY_RESERVED)', async () => {
    q.mockResolvedValueOnce({ rows: [listing()] })
      .mockResolvedValueOnce({ rows: [{ value: '2' }] })
      .mockResolvedValueOnce({ rows: [{ n: 2 }] });
    await expect(marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1' })).rejects.toMatchObject({ errorCode: 'MP_TOO_MANY_RESERVED', statusCode: 409 });
  });

  it('S5: an auction cannot be reserved directly; the auction close still can at the winning bid', async () => {
    q.mockResolvedValueOnce({ rows: [listing({ listing_type: 'auction' })] });
    await expect(marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1' })).rejects.toMatchObject({ errorCode: 'MP_AUCTION_BID' });
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [listing({ listing_type: 'auction' })] }).mockResolvedValue({ rows: [{ id: 'o1' }] });
    await marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1', unitPrice: 1500, quantity: 1, systemCall: true });
    const insert = q.mock.calls.find(c => String(c[0]).includes('INSERT INTO marketplace_orders'))!;
    expect(insert[1][5]).toBe(1500);
  });

  it('refusals are coded (never a server fault): own listing, gone, just reserved', async () => {
    q.mockResolvedValueOnce({ rows: [listing({ seller_id: 'b1' })] });
    await expect(marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1' })).rejects.toMatchObject({ errorCode: 'MP_OWN_LISTING', statusCode: 403 });
    q.mockResolvedValueOnce({ rows: [] });
    await expect(marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1' })).rejects.toMatchObject({ errorCode: 'MP_LISTING_GONE', statusCode: 404 });
    q.mockResolvedValueOnce({ rows: [listing({ status: 'reserved' })] });
    await expect(marketplaceService.createOrder({ listingId: 'l1', buyerId: 'b1' })).rejects.toMatchObject({ errorCode: 'MP_JUST_RESERVED', statusCode: 409 });
  });

  it('S11: a buyer never receives the reserve price, only whether there is one', async () => {
    q.mockResolvedValueOnce({ rows: [listing({ listing_type: 'auction', reserve_price: '50000', contact_phone: null, seller_visible: true })] })
      .mockResolvedValue({ rows: [] });
    const got: any = await marketplaceService.getListing('l1', 'b1', false);
    expect(got.reserve_price).toBeUndefined();
    expect(got.has_reserve).toBe(true);
  });

  it('S10: the seller editing an approved listing sends it back for review; a rejected one stays rejected', async () => {
    q.mockResolvedValueOnce({ rows: [{ seller_id: 's1', status: 'active', images: [], video_url: null, admin_approved: true }] })
      .mockResolvedValue({ rows: [{ id: 'l1' }] });
    await marketplaceService.updateListing('l1', { title: 'Different animal' }, 's1', false);
    expect(String(q.mock.calls[1][0])).toContain('admin_approved = NULL');
    q.mockReset();
    q.mockResolvedValueOnce({ rows: [{ seller_id: 's1', status: 'rejected', images: [], video_url: null, admin_approved: false }] })
      .mockResolvedValue({ rows: [{ id: 'l1' }] });
    await marketplaceService.updateListing('l1', { title: 'Fixed' }, 's1', false);
    expect(String(q.mock.calls[1][0])).not.toContain('admin_approved');
  });
});
