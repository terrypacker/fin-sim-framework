/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * evt-age-65.test.mjs — #863: the deductions for a person on the return who is 65.
 *
 * From the sources on disk:
 *   - §63(f)(1), (3) (docs/us-tax/USCODE-2024-…-sec63.txt): an additional standard deduction for
 *     each, higher for an individual "not married and … not a surviving spouse". Amounts from the
 *     Rev. Procs: 2024 1,550/1,950; 2025 1,600/2,000; 2026 1,650/2,050; 2027 1,700/2,100.
 *   - §151(d)(5)(C), P.L. 119-21 §70103: \$6,000 for each, tax years beginning before 2029, less
 *     6% of MAGI over \$75,000 (\$150,000 joint); a married individual only on a joint return.
 *   - Age: 65 on the day before the 65th birthday; a decedent only if 65 at death (Pub. 501;
 *     Form 1040 instructions, Schedule 1-A Part V, with its 13/12 February 2025 example).
 *   - Nebraska's line 6 chart (2025 booklet): one addition per 65-or-older box.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { reached65By, usAge65Count } from '../../src/finance/tax/us/us-age-65.js';
import { UsTaxRates2025 } from '../../src/finance/tax/us/us-tax-rates-2025.js';
import { UsTaxRates2026 } from '../../src/finance/tax/us/us-tax-rates-2026.js';
import { UsTaxRates2027 } from '../../src/finance/tax/us/us-tax-rates-2027.js';
import { InflationAdjustedUsTaxRates } from '../../src/finance/tax/inflation-adjusted-tax-rates.js';
import { TaxSettleService } from '../../src/finance/tax-settle-service.js';
import { NeStateTaxRates2025 } from '../../src/finance/tax/state/ne/ne-state-tax-rates-2025.js';
import { PersonDiedApplyReducer } from '../../src/finance/reducers/person-died-apply-reducer.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);
const period = (y) => ({ US: { startMs: Date.UTC(y, 0, 1) } });
const OLD = '1955-06-01';
const YOUNG = '1975-06-01';
const couple = (y, a = OLD, b = OLD, o = {}) => ({
  currentPeriods: period(y), deceased: {},
  people: { primary: { birthDate: a }, spouse: { birthDate: b } },
  ...o,
});
const single = (y, born = OLD, o = {}) => ({
  currentPeriods: period(y), deceased: {}, usFilingSingle: true,
  people: { primary: { birthDate: born } },
  ...o,
});

test('AGE65-1: 65 on the day before the 65th birthday; a decedent by the day of death', () => {
  // "born before January 2, 1961" for 2025.
  assert.equal(reached65By('1961-01-01', Date.UTC(2025, 11, 31)), true);
  assert.equal(reached65By('1961-01-02', Date.UTC(2025, 11, 31)), false);
  // The Schedule 1-A Part V example: born 14 February 1960.
  assert.equal(reached65By('1960-02-14', Date.UTC(2025, 1, 13)), true);
  assert.equal(reached65By('1960-02-14', Date.UTC(2025, 1, 12)), false);
  assert.equal(reached65By(null, Date.UTC(2025, 11, 31)), false);
});

test('AGE65-2: who counts — the living, a decedent of the year who was 65, not the off-return spouse', () => {
  assert.equal(usAge65Count(couple(2026, OLD, YOUNG), 2026), 1);
  assert.equal(usAge65Count(couple(2026), null), 0);
  const died = (date, birthDate) => ({ people: { primary: { birthDate: OLD } },
    deceased: { spouse: { date, birthDate } } });
  assert.equal(usAge65Count(died('2025-02-13T00:00:00.000Z', '1960-02-14'), 2025), 2);
  assert.equal(usAge65Count(died('2025-02-12T00:00:00.000Z', '1960-02-14'), 2025), 1);
  assert.equal(usAge65Count(died('2024-06-01T00:00:00.000Z', '1950-01-01'), 2025), 1, 'died last year');
  assert.equal(usAge65Count({ ...couple(2026), usOffReturnPersons: ['spouse'] }, 2026), 1, 'design 146');
});

test('AGE65-3: a joint return, both 65, in 2026: 2 × \$1,650 on the standard deduction and 2 × \$6,000', () => {
  const r = new UsTaxRates2026().computeTax({ ...couple(2026), usOrdinaryIncomeYTD: 100_000 });
  assert.deepEqual(r.inputs.agedAddition, { persons: 2, perPerson: 1_650, amount: 3_300 });
  assert.equal(r.inputs.standardDeduction, 32_200 + 3_300);
  assert.equal(r.inputs.seniorDeduction, 12_000);
  assert.equal(r.taxableIncome, 100_000 - 35_500 - 12_000);
  assert.ok(r.lineItems.some(li => li.label.startsWith('Enhanced Deduction for Seniors') && li.amount === -12_000));
});

test('AGE65-4: the phase-out reads MAGI with the gains in it; a single filer takes the higher §63(f)', () => {
  // 2025 single: 80,000 ordinary + 20,000 long-term gain = 100,000 MAGI; 6,000 − 6% × 25,000.
  const r = new UsTaxRates2025().computeTax({ ...single(2025), usOrdinaryIncomeYTD: 80_000, usCapitalGainsYTD: 20_000 });
  assert.equal(r.inputs.agedAddition.amount, 2_000);
  near(r.inputs.seniorDeduction, 4_500, 'senior');
  // Gone at 75,000 + 100,000.
  const gone = new UsTaxRates2025().computeTax({ ...single(2025), usOrdinaryIncomeYTD: 175_000 });
  assert.equal(gone.inputs.seniorDeduction, 0);
  // Joint: each \$6,000 is reduced, from 150,000.
  const joint = new UsTaxRates2025().computeTax({ ...couple(2025), usOrdinaryIncomeYTD: 200_000 });
  near(joint.inputs.seniorDeduction, 2 * (6_000 - 0.06 * 50_000), 'joint');
});

test('AGE65-5: a separate return takes no senior deduction; a surviving spouse the married §63(f)', () => {
  const mfs = new UsTaxRates2026().computeTax({ ...couple(2026), usFilingSingle: true, usFilingStatus: 'MFS',
    usOffReturnPersons: ['spouse'], usOrdinaryIncomeYTD: 60_000 });
  assert.equal(mfs.inputs.seniorDeduction, 0);
  assert.deepEqual(mfs.inputs.agedAddition, { persons: 1, perPerson: 1_650, amount: 1_650 });
  const qss = new UsTaxRates2026().computeTax({ ...single(2026), usFilingStatus: 'QSS', usOrdinaryIncomeYTD: 60_000 });
  assert.equal(qss.inputs.agedAddition.perPerson, 1_650);
  assert.equal(qss.inputs.seniorDeduction, 6_000);
  const hoh = new UsTaxRates2026().computeTax({ ...single(2026), usFilingStatus: 'HOH', usOrdinaryIncomeYTD: 60_000 });
  assert.equal(hoh.inputs.agedAddition.perPerson, 2_050);
});

test('AGE65-6: from 2029 the senior deduction ends; the §63(f) amount rides the bracket index, the \$6,000 does not', () => {
  const wrapped = new InflationAdjustedUsTaxRates(new UsTaxRates2027(), 1.1);
  assert.equal(wrapped._agedAddition_married, 1_700 * 1.1);
  assert.equal(wrapped._agedAddition_unmarried, 2_100 * 1.1);
  assert.equal(wrapped._seniorDeduction, 6_000);
  const y2028 = wrapped.computeTax({ ...couple(2028), usOrdinaryIncomeYTD: 100_000 });
  assert.equal(y2028.inputs.seniorDeduction, 12_000);
  const y2029 = wrapped.computeTax({ ...couple(2029), usOrdinaryIncomeYTD: 100_000 });
  assert.equal(y2029.inputs.seniorDeduction, 0);
  near(y2029.inputs.standardDeduction, (33_200 + 2 * 1_700) * 1.1, '2029 standard deduction');
});

test('AGE65-7: the settle helpers measure taxable income with the §63(f) amount', () => {
  const svc = new TaxSettleService();
  assert.equal(svc.usStandardDeduction(couple(2026)), 32_200 + 3_300);
  assert.equal(svc.usStandardDeduction(couple(2026, YOUNG, YOUNG)), 32_200);
  assert.equal(svc.usBracketGrossCeilingForState(couple(2026), 0.12) - svc.usBracketGrossCeilingForState(
    couple(2026, YOUNG, YOUNG), 0.12), 3_300);
});

test('AGE65-8: Nebraska adds one amount per 65-or-older box (2025 line 6 chart)', () => {
  const ne = new NeStateTaxRates2025();
  const ded = (s) => ne.computeTax({ stateOrdinaryIncomeYTD: 50_000, ...s }).inputs.standardDeduction;
  assert.equal(ded(couple(2025)), 20_500);
  assert.equal(ded(couple(2025, OLD, YOUNG)), 18_850);
  assert.equal(ded(single(2025)), 10_600);
  assert.equal(ded(single(2025, OLD, { usFilingStatus: 'HOH' })), 14_600);
  assert.equal(ded(single(2025, OLD, { usFilingStatus: 'QSS' })), 18_850);
  assert.equal(ded(single(2025, YOUNG)), 8_600);
});

test('AGE65-9: a death keeps the birth date, so the joint return of that year still counts them', () => {
  const r = new PersonDiedApplyReducer();
  const next = r.reduce({ ...couple(2025), deceased: {} },
    { type: 'PERSON_DIED_APPLY', personId: 'spouse', date: '2025-03-01T00:00:00.000Z', taxJurisdiction: 'US',
      birthDate: OLD });
  assert.equal(next.deceased.spouse.birthDate, OLD);
  assert.equal(usAge65Count(next, 2025), 2);
  // An action without one (an older saved plan) adds no key.
  const old = r.reduce({ ...couple(2025), deceased: {} },
    { type: 'PERSON_DIED_APPLY', personId: 'spouse', date: '2025-03-01T00:00:00.000Z', taxJurisdiction: 'US' });
  assert.equal('birthDate' in old.deceased.spouse, false);
});
