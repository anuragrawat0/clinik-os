import { describe, expect, it } from 'vitest';
import { countryOptions, splitPhone } from '@/features/patients/demographic-options';
import { readDemographics } from '@/features/patients/demographics';

const today = '2026-11-30';
const phoneMessage = 'Enter a phone number with its country code, such as +12025550101.';

function read(overrides: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    firstName: 'Synthetic',
    lastName: 'Orchid',
    dateOfBirth: '1992-02-14',
    ...overrides,
  })) {
    data.set(key, value);
  }
  return readDemographics(data, today);
}

describe('patient demographics coverage', () => {
  it('offers all 249 ISO country codes with India first', () => {
    const values = countryOptions.map(({ value }) => value).filter(Boolean);
    expect(countryOptions[0]).toEqual({ value: 'IN', label: 'India' });
    expect(values).toHaveLength(249);
    expect(new Set(values).size).toBe(249);
  });

  it.each([
    ['+12025550123', '+1', '2025550123'],
    ['+442071234567', '+44', '2071234567'],
    ['+971501234567', '+971', '501234567'],
    ['+919876543210', '+91', '9876543210'],
  ])('splits %s with %s', (phone, dialCode, nationalNumber) => {
    expect(splitPhone(phone)).toEqual({ dialCode, nationalNumber });
  });

  it.each(['98000 00000', '(98000) 00000', '98000-00000', '+919800000000', '+91 98000-00000'])(
    'combines the staff dial code exactly once for %s',
    (phone) => {
      expect(read({ dialCode: '+91', phone })).toMatchObject({ phone: '+919800000000' });
    },
  );

  it('rejects a number entered without a dial code', () => {
    expect(read({ dialCode: '', phone: '9876543210' })).toEqual({
      errors: { phone: phoneMessage },
    });
  });

  it('rejects an unknown dial code instead of guessing', () => {
    expect(read({ dialCode: '+9', phone: '9876543210' })).toEqual({
      errors: { phone: phoneMessage },
    });
  });

  it('requires text when the gender is Other', () => {
    expect(read({ gender: 'Other', otherGender: '' })).toEqual({
      errors: { gender: 'Enter a gender.' },
    });
  });
});
