import { labInterpretationConflict } from '@clinik/shared';
import { describe, expect, it } from 'vitest';

describe('lab label check', () => {
  it.each([
    // value, low, high, label, result
    ['5', '4', '6', 'normal', null],
    ['4', '4', '6', 'normal', null],
    ['6.0', '4', '6', 'normal', null],
    ['6.0000000001', '4', '6', 'normal', 'above'],
    ['3.9', '4', '6', 'normal', 'below'],
    ['7', '4', '6', 'low', 'above'],
    ['3', '4', '6', 'high', 'below'],
    ['5', '4', '6', 'high', 'within'],
    ['5', '4', '6', 'low', 'within'],
    ['5', '4', '6', 'critical', 'within'],
    ['5', '4', '6', 'abnormal', 'within'],
    ['7', '4', '6', 'high', null],
    ['7', '4', '6', 'critical', null],
    ['3', '4', '6', 'low', null],
    ['3', '4', '6', 'abnormal', null],
    ['-2', '-1', '1', 'normal', 'below'],
    ['-0.5', '-1', '1', 'normal', null],
    // 2^53 and above, where floating point rounds.
    ['9007199254740993', '1', '9007199254740992', 'normal', 'above'],
    // One side open: only what the known side proves.
    ['7', '', '6', 'normal', 'above'],
    ['3', '4', '', 'normal', 'below'],
    ['5', '', '6', 'low', null],
    ['5', '4', '', 'high', null],
    ['5', '4', '', 'critical', null],
    // Nothing to compare.
    ['5', '', '', 'high', null],
    ['', '4', '6', 'high', null],
    ['Negative', '4', '6', 'high', null],
    ['5', '6', '4', 'high', null],
    ['5', '4', '6', '', null],
    ['9', '4', '6', '', null],
  ])('%s in %s to %s as "%s" gives %s', (value, low, high, label, result) => {
    expect(labInterpretationConflict(value, low, high, label)).toBe(result);
  });
});
