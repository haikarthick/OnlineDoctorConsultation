import { sendCaughtError } from '../../src/utils/errorHandler';
import { ValidationError } from '../../src/utils/errors';

const fakeRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: any) => { res.body = b; return res; };
  return res;
};

describe('sendCaughtError', () => {
  it('keeps the status, code and values of a refusal', () => {
    const res = fakeRes();
    sendCaughtError(res, new ValidationError('You cannot remove 5.', undefined, 'FMG_NOT_ENOUGH', { count: 5 }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'FMG_NOT_ENOUGH', params: { count: 5 } });
  });

  it('answers 500 for anything else', () => {
    const res = fakeRes();
    sendCaughtError(res, new Error('boom'));
    expect(res.statusCode).toBe(500);
  });
});
