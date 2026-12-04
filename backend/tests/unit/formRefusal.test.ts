import fs from 'fs';
import path from 'path';
import * as schemas from '../../src/middleware/validation';
import { formRefusal, RULE_CODES } from '../../src/utils/formRefusal';

const refusalFor = (schema: any, body: unknown) => formRefusal(schema.validate(body, { abortEarly: false }).error.details);

const labels: Record<string, string> = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/locales/en/modules/formFields.json'), 'utf8'),
).formFields;

describe('formRefusal', () => {
  it('names the missing fields by key and never sends the technical text', () => {
    const r = refusalFor(schemas.saveFarmRecordSchema, {});
    expect(r).toEqual({ code: 'FORM_MISSING', message: 'Please fill in: record type.', params: { fields: 'recordType' } });
  });

  it('asks to check a field that is filled in wrongly', () => {
    const r = refusalFor(schemas.saveFarmRecordSchema, { recordType: 'milk', notes: 'x'.repeat(1001) });
    expect(r.code).toBe('FORM_CHECK');
    expect(r.params).toEqual({ fields: 'notes' });
    expect(r.message).not.toContain('"');
  });

  it("says a schema's own rule sentence by its code", () => {
    const r = refusalFor(schemas.registerSchema, { email: 'nope' });
    expect(r.code).toBe(RULE_CODES['Please provide a valid email address']);
  });

  // Filled in by the app itself, never typed by a person: if one is refused the general sentence is shown.
  const SYSTEM = ['_userName', 'currentState', 'documentData', 'gatewayOrderId', 'gatewayPaymentId', 'gatewaySignature', 'modelData', 'refreshToken'];

  // Every field a person can be asked to fix has a name on screen. A switch (boolean) cannot be filled in wrongly.
  it('every field of every request schema has a label', () => {
    const missing = new Set<string>();
    const walk = (d: any): void => {
      if (!d) return;
      for (const [key, child] of Object.entries<any>(d.keys || {})) {
        if (child.type !== 'boolean' && !SYSTEM.includes(key) && !labels[key.replace(/\./g, '_')]) missing.add(key);
        walk(child);
      }
      (d.items || []).forEach(walk);
      (d.matches || []).forEach((m: any) => [m.schema, m.then, m.otherwise].forEach(walk));
    };
    for (const schema of Object.values<any>(schemas)) if (schema?.describe) walk(schema.describe());
    expect([...missing].sort()).toEqual([]);
  });
});
