import * as fs from 'fs';
import * as path from 'path';

// A password reset signs the account out on every device (audit of the clinic staff invite, 2026-12-18): someone who
// registered an account with another person's email before they did must not keep a live session after the real owner
// resets the password. The route sits behind the browser's CSRF cookie, so this is checked as a contract on the source.
describe('POST /auth/reset-password', () => {
  it('revokes every earlier session when it sets the new password', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/routes/core-clinical.routes.ts'), 'utf8');
    const reset = src.slice(src.indexOf("router.post('/auth/reset-password'"));
    const update = reset.slice(0, reset.indexOf('password_reset_tokens SET used_at'));
    expect(update).toMatch(/UPDATE users SET password_hash = \$1[^`]*sessions_revoked_at = NOW\(\)/);
  });
});
