import { optionalPhoneInput } from '@clinik/shared';
import { describe, expect, it } from 'vitest';
import { createBranchInput, updateBranchInput } from '../../src/modules/tenancy/tenancy.dto';

describe('international phone input', () => {
  it.each([
    '+919800000000',
    '+91 9800000000',
    '+91 98000 00000',
    '+91-98000-00000',
    '+91(98000) 00000',
    '(+91) 98000-00000',
    '+91 [98000] 00000',
    '  +91\u00a098000\u201100000  ',
  ])('normalizes %s to the same stored value', (phone) => {
    expect(optionalPhoneInput.parse(phone)).toBe('+919800000000');
  });

  it.each([
    '9800000000',
    '+0 1234567',
    '++91 9800000000',
    '+91 98O0000000',
    '+91 (98000 00000',
    '+91 9800000000 ext 1',
    '+1 555',
    '+1 23456 78901 23456',
    '---',
  ])('rejects invalid input %s', (phone) => {
    expect(optionalPhoneInput.safeParse(phone).success).toBe(false);
  });

  it('applies the same rule on branch creation, edits and clearing', () => {
    const branch = { name: 'Synthetic', code: 'ABC', timezone: 'UTC', phone: '+1 (202) 555-0101' };
    expect(createBranchInput.parse(branch).phone).toBe('+12025550101');
    expect(updateBranchInput.parse({ phone: '+1 202-555-0102' }).phone).toBe('+12025550102');
    expect(updateBranchInput.parse({ phone: '  ' }).phone).toBeNull();
    expect(updateBranchInput.parse({ phone: null }).phone).toBeNull();
    expect(updateBranchInput.safeParse({ phone: '+12' }).success).toBe(false);
  });
});
