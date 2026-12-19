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
 * wash-sale-golden.test.mjs — design 94 §8.1o. What the `wash-sale-harvest` golden is FOR,
 * asserted directly.
 *
 * ── why this exists alongside the fixture ────────────────────────────────────
 *
 * The fixture pins the end state, so it catches any change to this plan. What it cannot do
 * is say which of its 161 keys is the point: break §1091 and the diff reads as "these
 * fields moved", not "the wash-sale disallowance stopped happening". Worse, most ways of
 * breaking it make the golden LOOK healthier — a disallowance that silently stops firing
 * removes a tax payment and raises terminal net worth, which is the shape of a diff a
 * reader is inclined to accept.
 *
 * So this file names the mechanism. Each assertion is a link in the chain §8.1o found
 * untested end to end: two reducers write the ledger, the settle schedules the filing and
 * snapshots the return, the April filing resolves the window and assesses the difference,
 * and the payment leaves the account.
 *
 * ── what it deliberately does not assert ─────────────────────────────────────
 *
 * Nothing about the SIZE of the disallowance beyond its sign and its presence. That number
 * is a property of this plan — the crash's depth, the glidepath's slope, the size of the
 * wrappers — and pinning it here would duplicate the fixture while adding a second thing
 * to update whenever the plan is retuned. The fixture holds the number; this holds the
 * mechanism.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { specByName }   from '../helpers/golden-specs.js';
import { getGoldenRun } from '../helpers/golden-harness.js';

const run     = getGoldenRun(specByName('wash-sale-harvest'));
const journal = run.sim.journal.journal;
/** A journal action's payload — the fields live under `data` once it is journalled. */
const payload = (e) => e.action?.data ?? e.action ?? {};
const ofType  = (type) => journal.filter(e => e.action?.type === type).map(payload);
/**
 * The filings as the filing reducer applied them. The journal writes one entry per reducer an
 * action reaches, and `AccumulateTaxesPaidReducer` also reduces the filing (#846), so filtering
 * on the action type alone would count every filing twice.
 */
const isFiling = (e) => e.action?.type === 'US_TAX_FILE_APPLY' && e.reducer?.name === 'US Tax File Apply';
const filings = journal.filter(isFiling).map(payload);

// The §1091(d) twin: same plan, one more taxable book, so the replacement is taxable and the
// loss is DEFERRED into its basis rather than destroyed (§8.1p).
const twin        = getGoldenRun(specByName('wash-sale-two-books'));
const twinFilings = twin.sim.journal.journal
  .filter(isFiling).map(payload);
/** The twin's TAXABLE washes. Its first wash (#838) is matched in the Roth and defers nothing. */
const twinDeferredFilings = twinFilings
  .filter(f => f.disallowed > 0 && f.ledger.some(r => (r.deferred ?? 0) > 0));

describe('the wash-sale-harvest golden reaches §1091 end to end (§8.1o)', () => {
  test('the plan actually harvests — otherwise every assertion below is vacuous', () => {
    // The scenario-shaped trap: a golden whose strategy silently stops firing still passes
    // every assertion about what it does not do (see mpc-lever-tests-scenario-shaped).
    assert.ok(ofType('STOCK_HARVEST_APPLY').length >= 3,
      'TAX_LOSS_HARVEST must fire — a book with no realized loss cannot wash anything');
  });

  test('a §1091 window opens, so the settle schedules an April filing', () => {
    // `TAX_FILE_US` is scheduled ONLY when `washPendingLosses` is non-empty at the settle
    // (§8.1m), so the existence of these filings is itself the assertion that both writers'
    // entries reached state.
    assert.ok(filings.length >= 2, `expected several April filings, got ${filings.length}`);
    assert.deepEqual([...new Set(filings.map(f => typeof f.taxYear))], ['number']);
  });

  test('one filing DISALLOWS a loss, and the loss leaves the return through the carryforward', () => {
    const washed = filings.filter(f => f.disallowed > 0);
    assert.equal(washed.length, 1, 'this plan has exactly one matched wash');
    const [f] = washed;
    assert.equal(f.ledger.length, 1);
    assert.equal(f.ledger[0].matchedFraction, 1, 'the replacement covers every unit sold');

    // Since #890 the harvester also runs on the first 31 Dec, and that harvest takes the
    // washed year past the \$3,000 §1211(b) allowance. Adding the disallowed loss back then
    // costs nothing that year: every dollar of it comes off the §1212(b) carryforward
    // instead. The other form, a balance due paid in April, is pinned on the twin below.
    const carried = (cl) => (cl?.closingShort ?? 0) + (cl?.closingLong ?? 0);
    assert.equal(f.delta, 0, 'a year past the allowance owes nothing more');
    assert.equal(+(carried(f.capitalLossAsFiled) - carried(f.capitalLoss)).toFixed(2), +f.disallowed.toFixed(2),
      'every disallowed dollar is a dollar of loss the return no longer carries');
  });

  test('BOTH writers reach the ledger — the harvester and the rebalancer', () => {
    // §8.1n's finding was that `washPendingLosses` had one writer and needed two. The
    // rebalancer writes on a period boundary (1 January / 1 July) as it relocates equity
    // into a wrapper; the harvester writes on 31 December. So the DATE of an entry says
    // which reducer wrote it, and this golden must contain both kinds.
    const entryDates = [
      ...(run.state.washSaleLedger ?? []).map(e => new Date(e.ms)),
      ...(run.state.washPendingLosses ?? []).map(e => new Date(e.ms)),
    ];
    assert.ok(entryDates.length >= 2, 'the fixture must hold entries from more than one year');
    const isYearEnd = (d) => d.getUTCMonth() === 11 && d.getUTCDate() === 31;
    assert.ok(entryDates.some(isYearEnd),  'no harvester entry (31 December)');
    assert.ok(entryDates.some(d => !isYearEnd(d)), 'no rebalancer entry (a period boundary)');
  });

  test('the filings that match NOTHING still file, and cost nothing', () => {
    // The branch that retires the snapshot with a zero delta. Without it the same year is
    // re-filed every April against a state that has moved on (§8.1l).
    const quiet = filings.filter(f => f.disallowed === 0);
    assert.ok(quiet.length >= 1);
    for (const f of quiet) assert.equal(f.delta, 0);

    // Exactly ONE snapshot survives the run, and it is the LAST CLOSED year's: the
    // 31-December settle left it for an April filing the run ends before, while the
    // 1-January advance has already moved the live period on. Every earlier snapshot was
    // retired by the filing it served — a stale one means a year would be re-filed.
    const snapshot = run.state.usPendingReturn;
    assert.ok(snapshot, 'the final year opened a window, so its return is still unfiled');
    const snapshotYear = new Date(snapshot.currentPeriods.US.startMs).getUTCFullYear();
    const liveYear     = new Date(run.state.currentPeriods.US.startMs).getUTCFullYear();
    assert.equal(snapshotYear, liveYear - 1,
      'the surviving snapshot must be the year just closed, not an unretired older one');
  });

  test('an entry whose return is not yet filed is still PENDING at simEnd', () => {
    // The carry, in the fixture: the last harvest's losses belong to a return that the run
    // ends before April of. Pinning it is what stops `remaining` being quietly dropped.
    //
    // Asserted as a RULE rather than as a count. It was `length === 1` until design 106 §5
    // gave the AU brokerage reinvestment vintage lots, which gave the harvester a second
    // (tiny, AU-sourced) position to work with in the same window — so the run legitimately
    // ends with two. What must hold is that every survivor belongs to the year whose return
    // is still unfiled: an entry from an EARLIER year would be the leak the sibling test
    // above guards, and a count cannot tell those two cases apart.
    const pending = run.state.washPendingLosses ?? [];
    assert.ok(pending.length >= 1, 'the final year harvested, so something must be pending');
    const unfiledYear = new Date(run.state.usPendingReturn.currentPeriods.US.startMs).getUTCFullYear();
    for (const p of pending) {
      assert.ok(p.group && p.units > 0 && p.ms > 0,
        'a pending entry must name its identity group, its units and its sale date');
      assert.equal(new Date(p.ms).getUTCFullYear(), unfiledYear,
        'a pending entry older than the unfiled return is one a filing failed to retire');
    }
  });

  test('the audit ledger records the disallowance against the year it was FILED', () => {
    const ledger = run.state.washSaleLedger ?? [];
    assert.equal(ledger.length, 1);
    const [row] = ledger;
    assert.equal(row.filedYear, new Date(row.ms).getUTCFullYear(),
      '§1091 disallows on the return for the year of SALE, not the year of filing');
    assert.ok(row.disallowedShort + row.disallowedLong > 0);
  });
});

describe('the §1091(d) twin defers the loss into basis (§8.1p)', () => {
  test('the disallowance is DEFERRED, not destroyed — and the ledger says so', () => {
    // Asserted as a RULE over every taxable wash filing, not as a count. It was `length === 1`
    // until design 127 recalibrated the crash under monthly crediting: the two books then
    // harvest past each other in two years rather than one, which is the fact pattern this
    // golden exists for, repeated. What must hold is that every taxable wash is deferred whole.
    const washed = twinDeferredFilings;
    assert.ok(washed.length >= 1);
    for (const f of washed) {
      // Every row of these filings is a taxable match, so the deferred total IS the
      // disallowance. That is the contrast with `wash-sale-harvest`, whose single row carries
      // no `deferred` at all.
      const deferred = f.ledger.reduce((s2, r) => s2 + (r.deferred ?? 0), 0);
      assert.equal(+deferred.toFixed(2), +f.disallowed.toFixed(2));
    }
    assert.ok(washed.some(f => f.ledger.length >= 2), 'two books harvesting past each other produce several rows');
    assert.equal(filings.filter(x => x.disallowed > 0)[0].ledger[0].deferred, undefined,
      'the sheltered golden defers nothing — the two goldens must not be measuring one thing');
  });

  test('#838 — the glidepath leg\'s loss lot, rebought in the Roth the same day, is destroyed', () => {
    // The first rebalance sells a mix of gain and loss lots in the taxable book while the Roth
    // buys the same security. Netted, the leg showed no loss and wrote no entry; per lot, the
    // loss lot's loss is a wash against the Roth, and Rev. Rul. 2008-5 destroys it: no
    // `deferred`, because there is no taxable replacement for it to land in.
    const sheltered = twinFilings.filter(f => f.disallowed > 0
      && f.ledger.every(r => r.deferred == null));
    assert.equal(sheltered.length, 1);
    assert.equal(sheltered[0].ledger[0].matchedFraction, 1);
  });

  test('§1091(a) still bites: the disallowed loss leaves the return', () => {
    // Deferral is about where the money GOES, not about whether the deduction survives. A
    // reading that let a taxable wash cost nothing would be the rule inverted.
    //
    // The bite takes one of two forms, depending on the year rather than on §1091: a higher
    // liability if the add-back tips the year into a net gain, or a SMALLER §1212(b)
    // carryforward if it still nets a loss past the \$3,000 allowance. Either is the rule
    // working, so either passes. Which one this plan takes moves with ordinary retuning:
    // pricing the harvest rebuy by its own security (not a blend across the account) cut
    // an over-matched \$107k disallowance to \$63k, and the year went from the first form
    // to the second. The April payment step is pinned by the next test.
    const [f] = twinDeferredFilings;
    const carried = (cl) => (cl?.closingShort ?? 0) + (cl?.closingLong ?? 0);
    const carryShrank = carried(f.capitalLossAsFiled) - carried(f.capitalLoss);
    assert.ok(f.delta > 0 || carryShrank > 0,
      `the disallowance must raise the liability or shrink the carryforward; got delta ${f.delta}, `
      + `carryforward ${carried(f.capitalLossAsFiled)} → ${carried(f.capitalLoss)}`);

    if (f.delta > 0) {
      const paidInApril = twin.sim.journal.journal.filter(e =>
        e.action?.type === 'US_TAX_PAYMENT_DEBIT'
        && new Date(e.date).getUTCMonth() === 3
        && Math.abs(payload(e).amount - f.delta) < 0.005);
      assert.equal(paidInApril.length, 1, 'the balance due is chained as an April payment');
    } else {
      // Every disallowed dollar is a dollar of loss the return no longer carries.
      assert.equal(+carryShrank.toFixed(2), +f.disallowed.toFixed(2));
    }
  });

  test('a wash that tips its year into tax assesses a balance due, paid the following April', () => {
    // The payment half of the filing (design 94 §8.1l): the money leaves the account on the
    // filing date rather than the settle's. Pinned here since #890, when `wash-sale-harvest`'s
    // only wash moved into a year past the §1211(b) allowance and stopped owing anything.
    const due = twinFilings.filter(f => f.disallowed > 0 && f.delta > 0);
    assert.ok(due.length >= 1, 'some taxable wash must raise a year\'s liability');
    for (const f of due) {
      const paidInApril = twin.sim.journal.journal.filter(e =>
        e.action?.type === 'US_TAX_PAYMENT_DEBIT'
        && new Date(e.date).getUTCMonth() === 3
        && new Date(e.date).getUTCFullYear() === f.taxYear + 1
        && Math.abs(payload(e).amount - f.delta) < 0.005);
      assert.equal(paidInApril.length, 1, `the ${f.taxYear} balance due is chained as an April payment`);
    }
  });

  test('every deferred dollar found a lot to land in', () => {
    // `washDeferralUnplaced` is written only when a basis transfer had nowhere to go — the
    // replacement was sold, swept or compacted in the four months before the filing. It
    // should be absent, and if it ever is not, the fixture will say how much was lost.
    assert.equal(twin.state.washDeferralUnplaced, undefined);
    const adjustments = twinFilings.flatMap(f => f.basisAdjustments ?? []);
    assert.ok(adjustments.length >= 2);
    for (const a of adjustments) {
      assert.ok(a.amount > 0 && a.units > 0);
      assert.ok(Array.isArray(twin.state[a.stateKey]?.holdings),
        `${a.stateKey} must be an account the reducer could write to`);
    }
  });

  test('the wash is large enough that a defect in applying it could not hide', () => {
    // Materiality, stated carefully because the two halves are worth very different amounts.
    //
    // The DISALLOWANCE is real money the year it happens: it is six figures here, and the
    // April balance due is the cash. The basis TRANSFER is only worth something when the
    // replacement is eventually sold — measured by stubbing `_applyBasisTransfers` (on the
    // earlier \$500k-spouse-book plan; the order of magnitude is what matters), the
    // fixture moves 123 fields but terminal net worth moves by about \$154 on a \$6.7m book,
    // because most of the re-based lots are never disposed of inside the horizon. That is
    // what "timing, not money" means when the horizon is finite, and it is why this golden
    // exists to pin the MECHANISM rather than to defend a number.
    const [f] = twinDeferredFilings;
    assert.ok(f.disallowed > 10_000,
      'a plan whose disallowance is trivial cannot detect a defect in how it is applied');
  });
});
