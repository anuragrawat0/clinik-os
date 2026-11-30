import { expect, it } from 'vitest';
import { dialCodes, splitPhone } from '@/features/patients/demographic-options';

it('prefers +971 to a shorter matching prefix', () => {
  // The real geographic codes do not overlap here. Put a synthetic prefix first
  // to exercise the ordering independently of how the options are listed.
  dialCodes.unshift('+97');
  try {
    expect(splitPhone('+971501234567')).toEqual({
      dialCode: '+971',
      nationalNumber: '501234567',
    });
  } finally {
    dialCodes.shift();
  }
});

it('leaves an unknown stored phone number unsplit', () => {
  expect(splitPhone('+999987654321')).toEqual({
    dialCode: '',
    nationalNumber: '+999987654321',
  });
});
