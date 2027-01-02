import { getFrontendUrl } from '../../src/config';

/** HS-07: one setting decides the address in every link people receive, so moving hosting never changes a link. */
describe('getFrontendUrl (APP_PUBLIC_URL)', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('APP_PUBLIC_URL wins over the older names and the host name, without a trailing slash', () => {
    process.env.APP_PUBLIC_URL = 'https://waytovet.com/';
    process.env.FRONTEND_URL = 'https://old.example.com';
    process.env.RENDER_EXTERNAL_URL = 'https://vetcare-dev.onrender.com';
    expect(getFrontendUrl()).toBe('https://waytovet.com');
  });

  it('a localhost APP_PUBLIC_URL does not hide a real FRONTEND_URL', () => {
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    process.env.FRONTEND_URL = 'https://staging.example.com';
    expect(getFrontendUrl()).toBe('https://staging.example.com');
  });

  it('without it, the old order still applies (nothing breaks before the setting is entered)', () => {
    delete process.env.APP_PUBLIC_URL;
    process.env.FRONTEND_URL = 'https://staging.example.com';
    expect(getFrontendUrl()).toBe('https://staging.example.com');
  });
});
