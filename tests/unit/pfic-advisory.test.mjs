/**
 * Issue #780 phase 1 — the PFIC advisory: a US citizen who owns an AU brokerage account is told
 * that AU-domiciled funds are PFICs and are under-taxed by the model.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pficExposureWarnings } from '../../src/scenarios/pfic-advisory.js';

const au = (o = {}) => ({ stateKey: 'auStock', name: 'AU Shares', role: 'au-stock', ...o });

test('PFIC-1: a US citizen who owns an AU brokerage account is warned', () => {
  const w = pficExposureWarnings({ persons: [{ id: 'p1', name: 'Ann', citizen: ['US', 'AU'] }],
    accounts: [au({ ownerId: 'p1' }), { stateKey: 'usStock', role: 'us-stock', ownerId: 'p1' }] });
  assert.equal(w.length, 1);
  assert.match(w[0], /"Ann" is a US citizen .* "AU Shares".*PFIC.*#780/);
});

test('PFIC-2: no warning for an AU-only citizen, or with no AU brokerage account', () => {
  assert.deepEqual(pficExposureWarnings({ persons: [{ id: 'p1', citizen: ['AU'] }],
    accounts: [au({ ownerId: 'p1' })] }), []);
  assert.deepEqual(pficExposureWarnings({ persons: [{ id: 'p1', citizen: ['US'] }],
    accounts: [{ stateKey: 'usStock', role: 'us-stock', ownerId: 'p1' }] }), []);
});

test('PFIC-3: a joint account names each US citizen; a missing citizen list means US (Person default)', () => {
  const w = pficExposureWarnings({ persons: [{ id: 'a', citizen: ['AU'] }, { id: 'b' }, { id: 'c', citizen: ['US'] }],
    accounts: [au()] });
  assert.equal(w.length, 2);
  assert.match(w[0], /"b"/);
  assert.match(w[1], /"c"/);
});

test('PFIC-4 (design 150 D10): declared securities silence it; an undeclared one is named', () => {
  const persons = [{ id: 'p1', name: 'Ann', citizen: ['US'] }];
  const securities = [{ id: 'VAS', usTaxVehicle: 'PFIC_MTM' }, { id: 'BHP', usTaxVehicle: 'DIRECT' }, { id: 'IOZ' }];
  const lot = (securityId) => ({ allocation: 'EQUITY', securityId, marketValue: 1 });
  assert.deepEqual(pficExposureWarnings({ persons, securities,
    accounts: [au({ ownerId: 'p1', holdings: [lot('VAS'), lot('BHP'), { allocation: 'CASH', marketValue: 5 }] })] }), []);
  const w = pficExposureWarnings({ persons, securities,
    accounts: [au({ ownerId: 'p1', holdings: [lot('VAS'), lot('IOZ'), { allocation: 'EQUITY', marketValue: 1 }] })] });
  assert.equal(w.length, 1);
  assert.match(w[0], /undeclared: IOZ \(issue #780, design 150\)/);
  assert.equal(pficExposureWarnings({ persons, securities, accounts: [au({ ownerId: 'p1', holdings: [] })] }).length, 1,
    'an empty account still warns: what it will buy is unknown');
});
