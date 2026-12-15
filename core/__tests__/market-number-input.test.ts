import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyAdditiveAmount,
  baseRawToScaledRaw,
  formatEditableNumberDisplay,
  formatNumericInputHint,
  formatScaledConversionHint,
  getNumericInputUnits,
  getNumericQuickPresets,
  getUnitMaxFractionDigits,
  reconcileNumericInputChange,
  reconcileScaledNumericInputChange,
  scaledRawToBaseRaw,
} from '../market-number-input.ts';

test('formatEditableNumberDisplay inserts thousands commas while preserving decimal editing states', () => {
  assert.equal(formatEditableNumberDisplay('', false), '');
  assert.equal(formatEditableNumberDisplay('', true), '');
  assert.equal(formatEditableNumberDisplay('0', false), '0');
  assert.equal(formatEditableNumberDisplay('0', true), '0');
  assert.equal(formatEditableNumberDisplay('999', false), '999');
  assert.equal(formatEditableNumberDisplay('1250000', false), '1,250,000');
  assert.equal(formatEditableNumberDisplay('25000.', true), '25,000.');
  assert.equal(formatEditableNumberDisplay('25000.50', true), '25,000.50');
  assert.equal(formatEditableNumberDisplay('0.005', true), '0.005');
  assert.equal(formatEditableNumberDisplay('1234567.890', true), '1,234,567.890');
  assert.equal(formatEditableNumberDisplay('999999999999', false), '999,999,999,999');
});

test('reconcileNumericInputChange removes adjacent left digit when backspacing a thousands comma', () => {
  // Middle comma in 1,234,567 -> deleting second comma removes '4' + ','
  assert.equal(
    reconcileNumericInputChange('1234567', '1,234567', {allowDecimal: false}),
    '123567',
  );
  // First comma in 1,234 -> deleting comma removes '1' + ','
  assert.equal(
    reconcileNumericInputChange('1234', '1234', {allowDecimal: false}),
    '234',
  );
  // First comma in 1,000 -> deleting comma removes '1' + ',' leaving '000' -> normalized to '0'
  assert.equal(
    reconcileNumericInputChange('1000', '1000', {allowDecimal: false}),
    '0',
  );
  // Comma before decimal part in 12,345.67 -> deleting comma removes '2' + ','
  assert.equal(
    reconcileNumericInputChange('12345.67', '12345.67', {allowDecimal: true}),
    '1345.67',
  );
  // Comma before trailing dot in 1,000. -> deleting comma leaves '000.' -> '0.'
  assert.equal(
    reconcileNumericInputChange('1000.', '1000.', {allowDecimal: true}),
    '0.',
  );
});

test('reconcileNumericInputChange handles normal typing, trailing decimal comma, limits and leading zeros', () => {
  // Clearing input
  assert.equal(reconcileNumericInputChange('1234', '', {allowDecimal: false}), '');
  assert.equal(reconcileNumericInputChange('1234', '   ', {allowDecimal: true}), '');

  // Trailing comma treated as decimal separator only when decimal allowed and no dot exists yet
  assert.equal(reconcileNumericInputChange('1234', '1,234,', {allowDecimal: true}), '1234.');
  assert.equal(reconcileNumericInputChange('', ',', {allowDecimal: true}), '0.');
  // Existing thousands commas are never turned into decimal points
  assert.equal(reconcileNumericInputChange('1234', '1,2345', {allowDecimal: true}), '12345');
  assert.equal(reconcileNumericInputChange('1234.5', '1,234.5,', {allowDecimal: true}), '1234.5');
  assert.equal(reconcileNumericInputChange('1234', '1,234,', {allowDecimal: false}), '1234');

  // Decimal precision limit (default 3)
  assert.equal(reconcileNumericInputChange('12.34', '12.345', {allowDecimal: true}), '12.345');
  assert.equal(reconcileNumericInputChange('12.345', '12.3456', {allowDecimal: true}), null);
  assert.equal(reconcileNumericInputChange('12', '12.', {allowDecimal: false}), null);

  // Max integer digits (default 12)
  assert.equal(
    reconcileNumericInputChange('99999999999', '99,999,999,9999', {allowDecimal: false}),
    '999999999999',
  );
  assert.equal(
    reconcileNumericInputChange('999999999999', '999,999,999,9990', {allowDecimal: false}),
    null,
  );

  // Leading zero and standalone dot normalization
  assert.equal(reconcileNumericInputChange('0', '05', {allowDecimal: false}), '5');
  assert.equal(reconcileNumericInputChange('0', '00', {allowDecimal: false}), '0');
  assert.equal(reconcileNumericInputChange('', '0', {allowDecimal: true}), '0');
  assert.equal(reconcileNumericInputChange('0', '0.', {allowDecimal: true}), '0.');
  assert.equal(reconcileNumericInputChange('0.0', '0.05', {allowDecimal: true}), '0.05');
  assert.equal(reconcileNumericInputChange('', '.', {allowDecimal: true}), '0.');
  assert.equal(reconcileNumericInputChange('', '.5', {allowDecimal: true}), '0.5');
  assert.equal(reconcileNumericInputChange('12.5', '12.50', {allowDecimal: true}), '12.50');
});

test('reconcileNumericInputChange cleans pasted strings, parses unit shorthands, and rejects invalid text', () => {
  // Formatted pastes & full-width characters
  assert.equal(reconcileNumericInputChange('', '1,250,000', {allowDecimal: false}), '1250000');
  assert.equal(reconcileNumericInputChange('', '1 000 000', {allowDecimal: false}), '1000000');
  assert.equal(reconcileNumericInputChange('', '1_000_000', {allowDecimal: false}), '1000000');
  assert.equal(reconcileNumericInputChange('', '25,000.5 Cr', {allowDecimal: true}), '25000.5');
  assert.equal(reconcileNumericInputChange('', '１２３４。５', {allowDecimal: true}), '1234.5');

  // Unit shorthands (case-insensitive, Chinese & English, with Cr suffix)
  assert.equal(reconcileNumericInputChange('', '50k', {allowDecimal: false}), '50000');
  assert.equal(reconcileNumericInputChange('', '1.5M', {allowDecimal: false}), '1500000');
  assert.equal(reconcileNumericInputChange('', '2b', {allowDecimal: false}), '2000000000');
  assert.equal(reconcileNumericInputChange('', '20w', {allowDecimal: false}), '200000');
  assert.equal(reconcileNumericInputChange('', '10万', {allowDecimal: false}), '100000');
  assert.equal(reconcileNumericInputChange('', '1.2亿', {allowDecimal: false}), '120000000');
  assert.equal(reconcileNumericInputChange('', '5千', {allowDecimal: false}), '5000');
  assert.equal(reconcileNumericInputChange('', '1,200k', {allowDecimal: false}), '1200000');
  assert.equal(reconcileNumericInputChange('', '25万 Cr', {allowDecimal: true}), '250000');

  // Exact decimal scaling (no floating-point noise) & integer rounding
  assert.equal(reconcileNumericInputChange('', '1.1k', {allowDecimal: true}), '1100');
  assert.equal(reconcileNumericInputChange('', '1.2345k', {allowDecimal: false}), '1235');
  assert.equal(reconcileNumericInputChange('', '1.2344k', {allowDecimal: false}), '1234');
  assert.equal(reconcileNumericInputChange('', '1.2345678k', {allowDecimal: true}), '1234.568');
  assert.equal(reconcileNumericInputChange('', '0.0001k', {allowDecimal: false}), null);
  assert.equal(reconcileNumericInputChange('', '0k', {allowDecimal: true}), null);
  assert.equal(reconcileNumericInputChange('', '1000b', {allowDecimal: false}), null);

  // Invalid pastes rejected
  for (const invalid of ['abc', '-100', '1.2.3', '1e5', 'Cr', ',,,', '50x', '100constructor']) {
    assert.equal(reconcileNumericInputChange('10', invalid, {allowDecimal: true}), null);
  }
});

test('getUnitMaxFractionDigits computes exact precision ceilings for base and scaled units', () => {
  assert.equal(getUnitMaxFractionDigits(0, false), 0);
  assert.equal(getUnitMaxFractionDigits(0, true), 3);
  assert.equal(getUnitMaxFractionDigits(0, true, 2), 2);

  // Quantity (allowBaseDecimal = false): allows up to unitPower decimals so base stays integer
  assert.equal(getUnitMaxFractionDigits(3, false), 3);
  assert.equal(getUnitMaxFractionDigits(4, false), 4);
  assert.equal(getUnitMaxFractionDigits(6, false), 6);
  assert.equal(getUnitMaxFractionDigits(8, false), 8);
  assert.equal(getUnitMaxFractionDigits(9, false), 9);

  // Price (allowBaseDecimal = true): preserves full base precision losslessly
  assert.equal(getUnitMaxFractionDigits(3, true), 6);
  assert.equal(getUnitMaxFractionDigits(4, true), 7);
  assert.equal(getUnitMaxFractionDigits(6, true), 9);
  assert.equal(getUnitMaxFractionDigits(8, true), 11);
  assert.equal(getUnitMaxFractionDigits(9, true), 12);
});

test('baseRawToScaledRaw and scaledRawToBaseRaw round-trip losslessly across zh and en units without float drift', () => {
  // Empty and base unit pass-through
  assert.equal(baseRawToScaledRaw('', 4, {allowDecimal: true}), '');
  assert.equal(baseRawToScaledRaw('2530000', 0, {allowDecimal: true}), '2530000');
  assert.equal(scaledRawToBaseRaw('', 4, {allowDecimal: true}), '');
  assert.equal(scaledRawToBaseRaw('2530000.5', 0, {allowDecimal: true}), '2530000.5');

  // zh units (个=0, 万=4, 亿=8)
  assert.equal(baseRawToScaledRaw('2530000', 4, {allowDecimal: true}), '253');
  assert.equal(baseRawToScaledRaw('2535000', 4, {allowDecimal: true}), '253.5');
  assert.equal(baseRawToScaledRaw('15000', 4, {allowDecimal: false}), '1.5');
  assert.equal(baseRawToScaledRaw('0', 4, {allowDecimal: false}), '0');
  assert.equal(baseRawToScaledRaw('2530000.125', 4, {allowDecimal: true}), '253.0000125');
  assert.equal(scaledRawToBaseRaw('253.0000125', 4, {allowDecimal: true}), '2530000.125');
  assert.equal(baseRawToScaledRaw('125000000.005', 8, {allowDecimal: true}), '1.25000000005');
  assert.equal(scaledRawToBaseRaw('1.25000000005', 8, {allowDecimal: true}), '125000000.005');

  // en units (1=0, K=3, M=6, B=9)
  const billionUnit = getNumericInputUnits('en').find(u => u.power === 9);
  assert.ok(billionUnit);
  assert.equal(baseRawToScaledRaw('1500', 3, {allowDecimal: false}), '1.5');
  assert.equal(baseRawToScaledRaw('250', 3, {allowDecimal: false}), '0.25');
  assert.equal(baseRawToScaledRaw('2500000.125', 6, {allowDecimal: true}), '2.500000125');
  assert.equal(scaledRawToBaseRaw('2.500000125', 6, {allowDecimal: true}), '2500000.125');
  assert.equal(baseRawToScaledRaw('1500000000', billionUnit.power, {allowDecimal: false}), '1.5');
  assert.equal(scaledRawToBaseRaw('1.5', billionUnit.power, {allowDecimal: false}), '1500000000');
  assert.equal(baseRawToScaledRaw('250000000', billionUnit.power, {allowDecimal: false}), '0.25');
  assert.equal(scaledRawToBaseRaw('0.25', billionUnit.power, {allowDecimal: false}), '250000000');
  assert.equal(scaledRawToBaseRaw('1.25', billionUnit.power, {allowDecimal: false}), '1250000000');
  assert.equal(
    baseRawToScaledRaw('1500000000.125', billionUnit.power, {allowDecimal: true}),
    '1.500000000125',
  );
  assert.equal(
    scaledRawToBaseRaw('1.500000000125', billionUnit.power, {allowDecimal: true}),
    '1500000000.125',
  );

  // Decimal scaled input resolving to exact integers without binary float noise (e.g. 2.5 * 10000, 1.1 * 1000)
  assert.equal(scaledRawToBaseRaw('1.5', 4, {allowDecimal: false}), '15000');
  assert.equal(scaledRawToBaseRaw('0.25', 4, {allowDecimal: false}), '2500');
  assert.equal(scaledRawToBaseRaw('0.25', 3, {allowDecimal: false}), '250');
  assert.equal(scaledRawToBaseRaw('1.1', 3, {allowDecimal: true}), '1100');
  assert.equal(scaledRawToBaseRaw('2.3', 6, {allowDecimal: false}), '2300000');

  // Trailing dot and trailing zeros compute clean base values
  assert.equal(scaledRawToBaseRaw('2.', 4, {allowDecimal: true}), '20000');
  assert.equal(scaledRawToBaseRaw('250.', 4, {allowDecimal: true}), '2500000');
  assert.equal(scaledRawToBaseRaw('2.50', 4, {allowDecimal: false}), '25000');

  // Overflow beyond maxIntegerDigits (default 12) rejected
  assert.equal(scaledRawToBaseRaw('99999999', 4, {allowDecimal: false}), '999999990000');
  assert.equal(scaledRawToBaseRaw('100000000', 4, {allowDecimal: false}), null);
  assert.equal(scaledRawToBaseRaw('10000', 8, {allowDecimal: true}), null);
  assert.equal(scaledRawToBaseRaw('10000000', 6, {allowDecimal: false}), null);
  assert.equal(scaledRawToBaseRaw('999', 9, {allowDecimal: false}), '999000000000');
  assert.equal(scaledRawToBaseRaw('999.999999999', 9, {allowDecimal: false}), '999999999999');
  assert.equal(scaledRawToBaseRaw('1000', 9, {allowDecimal: false}), null);
  assert.equal(scaledRawToBaseRaw('1000', 9, {allowDecimal: true}), null);
  assert.equal(scaledRawToBaseRaw('1000000000000', 0, {allowDecimal: false}), null);
});

test('reconcileScaledNumericInputChange preserves editing states, handles comma backspace, and prevents double-scaling on unit paste', () => {
  // Normal typing in 万 (power 4) with trailing dot and trailing zero preserved
  assert.deepEqual(
    reconcileScaledNumericInputChange('2', '2.', {unitPower: 4, allowDecimal: true}),
    {scaledRaw: '2.', baseRaw: '20000', resetUnitToBase: false},
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('2.5', '2.50', {unitPower: 4, allowDecimal: false}),
    {scaledRaw: '2.50', baseRaw: '25000', resetUnitToBase: false},
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('', '1.5', {unitPower: 4, allowDecimal: false}),
    {scaledRaw: '1.5', baseRaw: '15000', resetUnitToBase: false},
  );
  // Rejects decimal digits finer than 1 base unit on integer quantity input
  assert.equal(
    reconcileScaledNumericInputChange('0.0001', '0.00015', {unitPower: 4, allowDecimal: false}),
    null,
  );
  assert.equal(
    reconcileScaledNumericInputChange('0.001', '0.0015', {unitPower: 3, allowDecimal: false}),
    null,
  );

  // Backspace across thousands separator comma in scaled display (1,234 -> 1234 removes '1' + ',')
  assert.deepEqual(
    reconcileScaledNumericInputChange('1234', '1234', {unitPower: 4, allowDecimal: false}),
    {scaledRaw: '234', baseRaw: '2340000', resetUnitToBase: false},
  );

  // Pasting unit shorthand while in 万 or M resets to base and never multiplies twice
  assert.deepEqual(
    reconcileScaledNumericInputChange('2', '50k', {unitPower: 4, allowDecimal: false}),
    {scaledRaw: '50000', baseRaw: '50000', resetUnitToBase: true},
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('', '10万', {unitPower: 4, allowDecimal: false}),
    {scaledRaw: '100000', baseRaw: '100000', resetUnitToBase: true},
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('1', '1.5m', {unitPower: 6, allowDecimal: false}),
    {scaledRaw: '1500000', baseRaw: '1500000', resetUnitToBase: true},
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('', '250万 Cr', {unitPower: 4, allowDecimal: true}),
    {scaledRaw: '2500000', baseRaw: '2500000', resetUnitToBase: true},
  );
  // Overflowing unit shorthand paste rejected cleanly
  assert.equal(
    reconcileScaledNumericInputChange('', '1000b', {unitPower: 4, allowDecimal: false}),
    null,
  );

  // Clearing keeps current unit (resetUnitToBase: false)
  assert.deepEqual(
    reconcileScaledNumericInputChange('250', '', {unitPower: 4, allowDecimal: true}),
    {scaledRaw: '', baseRaw: '', resetUnitToBase: false},
  );

  // Editing decimals and pasting unit shorthand in B (power 9)
  assert.deepEqual(
    reconcileScaledNumericInputChange('1', '1.', {unitPower: 9, allowDecimal: false}),
    {scaledRaw: '1.', baseRaw: '1000000000', resetUnitToBase: false},
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('1.', '1.25', {unitPower: 9, allowDecimal: false}),
    {scaledRaw: '1.25', baseRaw: '1250000000', resetUnitToBase: false},
  );
  assert.equal(
    reconcileScaledNumericInputChange('0.000000001', '0.0000000015', {
      unitPower: 9,
      allowDecimal: false,
    }),
    null,
  );
  assert.equal(
    reconcileScaledNumericInputChange('100', '1000', {unitPower: 9, allowDecimal: false}),
    null,
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('1', '2.5B', {unitPower: 9, allowDecimal: false}),
    {scaledRaw: '2500000000', baseRaw: '2500000000', resetUnitToBase: true},
  );
  assert.deepEqual(
    reconcileScaledNumericInputChange('', '1.5b', {unitPower: 9, allowDecimal: true}),
    {scaledRaw: '1500000000', baseRaw: '1500000000', resetUnitToBase: true},
  );
  assert.equal(
    reconcileScaledNumericInputChange('', '1000B', {unitPower: 9, allowDecimal: false}),
    null,
  );

  // Base digit limit overflow rejected under scaled unit
  assert.equal(
    reconcileScaledNumericInputChange('99999999', '99,999,9990', {
      unitPower: 4,
      allowDecimal: false,
    }),
    null,
  );
});

test('formatNumericInputHint and formatScaledConversionHint show approximate hints at base and exact values when scaled', () => {
  // Below threshold or non-positive -> null
  assert.equal(
    formatNumericInputHint('', {locale: 'zh-Hans', compactNumberStylePreference: 'auto'}),
    null,
  );
  assert.equal(
    formatNumericInputHint('0', {locale: 'zh-Hans', compactNumberStylePreference: 'auto'}),
    null,
  );
  assert.equal(
    formatNumericInputHint('9999', {locale: 'zh-Hans', compactNumberStylePreference: 'zh'}),
    null,
  );
  assert.equal(
    formatNumericInputHint('999', {locale: 'en', compactNumberStylePreference: 'en'}),
    null,
  );

  // zh style
  assert.equal(
    formatNumericInputHint('10000', {locale: 'zh-Hans', compactNumberStylePreference: 'auto'}),
    '≈ 1万',
  );
  assert.equal(
    formatNumericInputHint('125000', {
      locale: 'zh-Hans',
      compactNumberStylePreference: 'auto',
      suffix: '能量',
    }),
    '≈ 12.5万 能量',
  );
  assert.equal(
    formatNumericInputHint('123456', {locale: 'zh-Hans', compactNumberStylePreference: 'zh'}),
    '≈ 12.35万',
  );
  assert.equal(
    formatNumericInputHint('150000000', {locale: 'zh-Hans', compactNumberStylePreference: 'zh'}),
    '≈ 1.5亿',
  );
  // zh carry-over boundary (never 10000万)
  assert.equal(
    formatNumericInputHint('99999999', {locale: 'zh-Hans', compactNumberStylePreference: 'zh'}),
    '≈ 1亿',
  );
  assert.equal(
    formatNumericInputHint('999999999999', {
      locale: 'zh-Hans',
      compactNumberStylePreference: 'zh',
    }),
    '≈ 1万亿',
  );

  // en style (including preference override regardless of UI locale)
  assert.equal(
    formatNumericInputHint('1000', {locale: 'zh-Hans', compactNumberStylePreference: 'en'}),
    '≈ 1K',
  );
  assert.equal(
    formatNumericInputHint('1500000', {
      locale: 'en',
      compactNumberStylePreference: 'auto',
      suffix: 'Cr',
    }),
    '≈ 1.5M Cr',
  );
  // en carry-over boundaries (never 1000K / 1000B)
  assert.equal(
    formatNumericInputHint('999999', {locale: 'en', compactNumberStylePreference: 'en'}),
    '≈ 1M',
  );
  assert.equal(
    formatNumericInputHint('999999999999', {locale: 'en', compactNumberStylePreference: 'en'}),
    '≈ 1T',
  );

  // formatScaledConversionHint: unitPower === 0 uses ≈ hint; unitPower > 0 uses exact grouped = value
  assert.equal(
    formatScaledConversionHint('500', {
      unitPower: 0,
      allowDecimal: true,
      locale: 'zh-Hans',
      compactNumberStylePreference: 'zh',
      suffix: 'Cr',
    }),
    null,
  );
  assert.equal(
    formatScaledConversionHint('2500000', {
      unitPower: 0,
      allowDecimal: true,
      locale: 'zh-Hans',
      compactNumberStylePreference: 'zh',
      suffix: 'Cr',
    }),
    '≈ 250万 Cr',
  );
  assert.equal(
    formatScaledConversionHint('2500000', {
      unitPower: 0,
      allowDecimal: true,
      locale: 'en',
      compactNumberStylePreference: 'en',
      suffix: 'Cr',
    }),
    '≈ 2.5M Cr',
  );
  assert.equal(
    formatScaledConversionHint('2500000', {
      unitPower: 4,
      allowDecimal: true,
      locale: 'zh-Hans',
      compactNumberStylePreference: 'zh',
      suffix: 'Cr',
    }),
    '= 2,500,000 Cr',
  );
  assert.equal(
    formatScaledConversionHint('1500000', {
      unitPower: 6,
      allowDecimal: false,
      locale: 'zh-Hans',
      compactNumberStylePreference: 'en',
      suffix: '能量',
    }),
    '= 1,500,000 能量',
  );
  assert.equal(
    formatScaledConversionHint('1500.5', {
      unitPower: 3,
      allowDecimal: true,
      locale: 'en',
      compactNumberStylePreference: 'en',
    }),
    '= 1,500.5',
  );
  assert.equal(
    formatScaledConversionHint('1500000000', {
      unitPower: 9,
      allowDecimal: true,
      locale: 'en',
      compactNumberStylePreference: 'en',
      suffix: 'Cr',
    }),
    '= 1,500,000,000 Cr',
  );
  assert.equal(
    formatScaledConversionHint('', {
      unitPower: 4,
      allowDecimal: true,
      locale: 'zh-Hans',
      compactNumberStylePreference: 'zh',
      suffix: 'Cr',
    }),
    null,
  );
  assert.equal(
    formatScaledConversionHint('0', {
      unitPower: 4,
      allowDecimal: false,
      locale: 'zh-Hans',
      compactNumberStylePreference: 'zh',
      suffix: '能量',
    }),
    null,
  );
});

test('applyAdditiveAmount supports empty start, clamping and overflow protection', () => {
  assert.equal(applyAdditiveAmount('', 10_000), '10000');
  assert.equal(applyAdditiveAmount('25000', 100_000), '125000');
  assert.equal(applyAdditiveAmount('0', 1_000, {max: 250}), '250');
  assert.equal(applyAdditiveAmount('9500', 1_000, {max: 10_000}), '10000');
  assert.equal(applyAdditiveAmount('80000', 50_000, {max: 100_000}), '100000');
  assert.equal(applyAdditiveAmount('999999999990', 100), '999999999999');
});

test('getNumericInputUnits and getNumericQuickPresets resolve zh and en unit ladders', () => {
  assert.deepEqual(
    getNumericInputUnits('zh').map(u => u.power),
    [0, 4, 8],
  );
  assert.deepEqual(
    getNumericInputUnits('en').map(u => u.power),
    [0, 3, 6, 9],
  );
  assert.deepEqual(
    getNumericQuickPresets('zh').addSteps.map(s => s.value),
    [1_000, 10_000, 100_000, 500_000],
  );
  assert.deepEqual(
    getNumericQuickPresets('en').addSteps.map(s => s.value),
    [1_000, 10_000, 50_000, 100_000],
  );
});
