import { assertHealthDates } from '../../src/services/MedicalRecordService';
import { businessDaysFromToday, businessToday } from '../../src/utils/businessDate';

// U22/U23: a health record cannot be dated after today, and a next-due date cannot come before the day given.
describe('assertHealthDates', () => {
  it('accepts today and earlier days', () => {
    expect(() => assertHealthDates(businessToday())).not.toThrow();
    expect(() => assertHealthDates('2024-01-05', '2025-01-05')).not.toThrow();
    expect(() => assertHealthDates(undefined)).not.toThrow();
  });
  it('refuses a day after today', () => {
    expect(() => assertHealthDates(businessDaysFromToday(1))).toThrow(expect.objectContaining({ errorCode: 'MD_DATE_FUTURE' }));
  });
  it('refuses a next-due date before the day given', () => {
    expect(() => assertHealthDates('2025-03-10', '2025-03-01')).toThrow(expect.objectContaining({ errorCode: 'MD_NEXT_DUE_BEFORE' }));
  });
  it('accepts a next-due date in the future', () => {
    expect(() => assertHealthDates(businessToday(), businessDaysFromToday(30))).not.toThrow();
  });
});
