import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../src/utils/socketIO', () => ({ dropUserSockets: jest.fn() }));

import database from '../../src/utils/database';
import { dropUserSockets } from '../../src/utils/socketIO';
import { endAllSessions } from '../../src/services/auth/endSessions';

// A password reset signs the account out on every device (audit of the clinic staff invite, 2026-12-18): someone who
// registered an account with another person's email before they did must not keep a live session after the real owner
// resets the password. The route sits behind the browser's CSRF cookie, so the route is checked as a contract on the source
// and the one "sign out everywhere" (CPW-010) is checked for what it does.
describe('POST /auth/reset-password', () => {
  it('signs the person out everywhere with the one sign-out, after it sets the new password', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/routes/core-clinical.routes.ts'), 'utf8');
    const reset = src.slice(src.indexOf("router.post('/auth/reset-password'"));
    const body = reset.slice(0, reset.indexOf('password_reset_tokens SET used_at'));
    expect(body).toMatch(/UPDATE users SET password_hash = \$1/);
    expect(body).toMatch(/endAllSessions\(row\.user_id, \{ dropSockets: true \}\)/);
  });
});

describe('endAllSessions (CPW-010)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('revokes every refresh token AND cuts off every earlier access token, then drops live connections when asked', async () => {
    const query = database.query as jest.Mock;
    query.mockResolvedValueOnce({ rowCount: 3 }).mockResolvedValueOnce({ rowCount: 1 });
    await expect(endAllSessions('u1', { dropSockets: true })).resolves.toBe(3);
    expect(query.mock.calls[0][0]).toMatch(/UPDATE refresh_tokens SET revoked_at = NOW\(\) WHERE user_id = \$1 AND revoked_at IS NULL/);
    expect(query.mock.calls[1][0]).toMatch(/UPDATE users SET sessions_revoked_at = NOW\(\) WHERE id = \$1/);
    expect(query.mock.calls.every(c => c[1][0] === 'u1')).toBe(true);
    expect(dropUserSockets).toHaveBeenCalledWith('u1');
  });

  it('leaves live connections when not asked (Change password keeps this device connected)', async () => {
    (database.query as jest.Mock).mockResolvedValue({ rowCount: 0 });
    await endAllSessions('u2');
    expect(dropUserSockets).not.toHaveBeenCalled();
  });
});
