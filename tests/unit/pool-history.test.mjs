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
 * POOL-HISTORY (design 97 §20.11) — the journal replay behind the Liquidity Pools panel.
 *
 * The panel's every series is a RECONSTRUCTION, so what has to be pinned is not "does it
 * draw" but "does the reconstruction equal the run":
 *
 * HIST-1 seed         : the cube's first write is one whole-object diff, and it seeds every pool
 * HIST-2 carry-forward: a field with no diff this period keeps its value — that IS the reading
 * HIST-3 non-events   : gatedFlows become log rows, once each, not once per endpoint
 * HIST-4 veto         : poolRefillPlan.vetoed is a log row of its own
 * HIST-5 fired        : POOL_FLOW_APPLY is read from action.data, and from a raw action
 * HIST-6 order        : the graph's pool order wins over first-seen
 * HIST-7 tie          : a drifted replay is REPORTED, and an absent live cube is 'unchecked'
 * HIST-8 end-to-end   : replaying a real run's journal reproduces its live cube exactly
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { buildPoolHistory, poolHistoryRows, poolSeries, tiePoolHistory, poolShapeSpans, poolTargetScaleSteps,
         POOL_EVENT_KIND }
  from '../../src/finance/pools/pool-history.js';
import { PoolFlowReducer } from '../../src/finance/pools/pool-flow-reducer.js';
import { normalizeLiquidityGraph } from '../../src/finance/pools/liquidity-graph.js';
import { diffStates } from '../../src/simulation-framework/state-utils.js';
import { ACCOUNT_TYPE, USD } from '../../src/finance/assets/account.js';

let _seq = 0;
const entry = (dateISO, stateDiff, action = { type: 'US_PERIOD_ADVANCE' }) =>
  ({ seq: _seq++, date: new Date(dateISO), action, stateDiff });

const CUBE = (over = {}) => ({
  balance: 100, capacity: 100, utilised: 100, target: 120, yearsOfCover: 2, high: 100,
  marketReturn: 0.05, marketReturnYear: 2030, priorYearReturn: null,
  inflow: 0, outflow: 0, gatedFlows: [], lastFired: {}, ...over,
});

test('HIST-1: the cube\'s first write is one whole-object diff, and it seeds every pool', () => {
  const h = buildPoolHistory({ journal: [entry('2030-01-01', [
    { field: 'liquidityPools', before: null, after: { cash: CUBE(), growth: CUBE({ balance: 900 }) } },
  ])] });

  assert.equal(h.hasCube, true);
  assert.equal(h.periods.length, 1);
  assert.deepEqual(h.poolIds.sort(), ['cash', 'growth']);
  assert.equal(h.periods[0].pools.growth.balance, 900);
  // Derived, never stored (§12.1): headroom is what §20.4b's conflation made identically zero.
  assert.equal(h.periods[0].pools.cash.headroom, 0);
  assert.equal(h.periods[0].pools.cash.shortfall, 20);
});

test('HIST-2: a field with no diff this period keeps its value, and the record is per PERIOD', () => {
  const h = buildPoolHistory({ journal: [
    entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { cash: CUBE() } }]),
    // Only the balance moved. `capacity` and `target` are re-derived to the same numbers by
    // the reducer, so carrying them forward is the honest reading, not an approximation.
    entry('2030-07-01', [{ field: 'liquidityPools.cash.balance', before: 100, after: 60, delta: -40 }]),
    entry('2031-01-01', [{ field: 'liquidityPools.cash.balance', before: 60, after: 45, delta: -15 }]),
  ] });

  assert.equal(h.periods.length, 3);
  assert.deepEqual(poolSeries(h, 'balance').series.cash, [100, 60, 45]);
  assert.deepEqual(poolSeries(h, 'target').series.cash, [120, 120, 120]);
  // Two advances in one calendar year, so the axis is a DATE: a year axis would draw the
  // July AU advance on top of the January US one.
  assert.deepEqual(poolSeries(h, 'balance').labels, ['2030-01-01', '2030-07-01', '2031-01-01']);
  assert.deepEqual(poolSeries(h, 'balance').years, [2030, 2030, 2031]);
});

test('HIST-3: a gated flow is one log row per period, not one per endpoint', () => {
  // The reducer records the same gated flow on BOTH pools it touches, which is right for the
  // cube and would double every row of the log.
  const g = { id: 'g2c', from: 'growth', to: 'cash', reason: 'source growth is returning -20.0%', wanted: 500 };
  const h = buildPoolHistory({ journal: [entry('2033-01-01', [
    { field: 'liquidityPools', before: null,
      after: { cash: CUBE({ gatedFlows: [g] }), growth: CUBE({ gatedFlows: [g] }) } },
  ])] });

  const gated = h.events.filter(e => e.kind === POOL_EVENT_KIND.GATED);
  assert.equal(gated.length, 1);
  assert.equal(gated[0].reason, g.reason);
  assert.equal(gated[0].wanted, 500);
  assert.equal(gated[0].amount, null);   // a gated flow moved nothing, and must never read as if it had
});

test('HIST-4: a rebalance veto is a log row of its own', () => {
  const h = buildPoolHistory({ journal: [entry('2033-01-01', [
    { field: 'liquidityPools', before: null, after: { growth: CUBE() } },
    { field: 'poolRefillPlan', before: null, after: { shortfall: {}, vetoed: ['growth'], gated: [] } },
  ])] });

  const veto = h.events.filter(e => e.kind === POOL_EVENT_KIND.VETOED);
  assert.equal(veto.length, 1);
  assert.equal(veto[0].from, 'growth');
  assert.equal(h.periods[0].vetoed[0], 'growth');
  assert.equal(poolHistoryRows(h)[0].vetoed, 1);
});

test('HIST-5: a fired transfer is read from action.data, and from a raw action', () => {
  const h = buildPoolHistory({ journal: [
    entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { cash: CUBE() } }]),
    entry('2030-01-01', [], { type: 'POOL_FLOW_APPLY',
      data: { flowId: 'g2c', from: 'growth', to: 'cash', amountBase: 1234.5 } }),
    // A journal built without a TypeRegistry carries the raw action instead.
    entry('2031-01-01', [], { type: 'POOL_FLOW_APPLY', flowId: 'g2c', from: 'growth', to: 'cash', amountBase: 99 }),
  ] });

  const fired = h.events.filter(e => e.kind === POOL_EVENT_KIND.FIRED);
  assert.deepEqual(fired.map(e => e.amount), [1234.5, 99]);
  assert.equal(fired[0].flowId, 'g2c');
});

test('HIST-5c (#893): a rebalancer refill is one log row, naming no flow', () => {
  const h = buildPoolHistory({ journal: [
    entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { cash: CUBE() } }]),
    entry('2030-01-01', [{ field: 'liquidityPools.cash.rebalancedIn', before: undefined, after: 5000 }]),
    // Something else touches the cube later in the period; the value is carried, not repeated.
    entry('2030-07-01', [{ field: 'liquidityPools.cash.balance', before: 1, after: 2 }]),
  ] });
  const rows = h.events.filter(e => /rebalancer/.test(e.reason ?? ''));
  assert.deepEqual(rows.map(e => [e.kind, e.flowId, e.to, e.amount]), [[POOL_EVENT_KIND.FIRED, null, 'cash', 5000]]);
});

test('HIST-5b: firedFlows on the cube is authoritative and covers BOTH executors', () => {
  // The action stream records only cross-account edges, so an in-portfolio edge that fired
  // every year its gate was open reads as one that never fired. Measured on a real plan
  // before this existed: 81 gated, 4 firings, reported as 81 and 0.
  const f = [{ id: 'g2b', from: 'growth', to: 'buffer', amount: 317_203, executor: 'REBALANCE' },
             { id: 'b2c', from: 'buffer', to: 'cash',   amount: 12_000,  executor: 'TRANSFER' }];
  const h = buildPoolHistory({ journal: [
    entry('2039-01-01', [{ field: 'liquidityPools', before: null, after: {
      growth: CUBE({ firedFlows: [f[0]] }),
      buffer: CUBE({ firedFlows: f }),
      cash:   CUBE({ firedFlows: [f[1]] }),
    } }]),
    // The same transfer also lands as an action. It must NOT be counted twice.
    entry('2039-01-01', [], { type: 'POOL_FLOW_APPLY',
      data: { flowId: 'b2c', from: 'buffer', to: 'cash', amountBase: 12_000 } }),
  ] });

  const fired = h.events.filter(e => e.kind === POOL_EVENT_KIND.FIRED);
  assert.equal(h.firedFromCube, true);
  assert.equal(fired.length, 2);
  assert.deepEqual(fired.map(e => e.flowId).sort(), ['b2c', 'g2b']);
  assert.equal(fired.find(e => e.flowId === 'g2b').executor, 'REBALANCE');
  assert.equal(fired.find(e => e.flowId === 'g2b').amount, 317_203);
});

test('HIST-5c: a run predating firedFlows falls back to the action stream, and says so', () => {
  const h = buildPoolHistory({ journal: [
    entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { cash: CUBE() } }]),
    entry('2030-01-01', [], { type: 'POOL_FLOW_APPLY',
      data: { flowId: 'g2c', from: 'growth', to: 'cash', amountBase: 500 } }),
  ] });
  assert.equal(h.firedFromCube, false);
  assert.equal(h.events.filter(e => e.kind === POOL_EVENT_KIND.FIRED).length, 1);
});

test('HIST-6: the graph\'s pool order wins over first-seen, and labels come with it', () => {
  const journal = [entry('2030-01-01', [
    { field: 'liquidityPools', before: null, after: { growth: CUBE(), cash: CUBE() } },
  ])];
  const graph = { pools: [{ id: 'cash', label: 'Bucket 1' }, { id: 'growth', label: 'Bucket 3' }], flows: [] };

  assert.deepEqual(buildPoolHistory({ journal, graph }).poolIds, ['cash', 'growth']);
  assert.equal(buildPoolHistory({ journal, graph }).labels.growth, 'Bucket 3');
  // No graph ⇒ first-seen, and the id is its own label. A history read off the journal alone
  // cannot know the author's spend order.
  assert.deepEqual(buildPoolHistory({ journal }).poolIds, ['growth', 'cash']);
  assert.equal(buildPoolHistory({ journal }).labels.cash, 'cash');
});

test('HIST-7: a drifted replay is reported, and an absent live cube is unchecked, not failed', () => {
  const h = buildPoolHistory({ journal: [entry('2030-01-01', [
    { field: 'liquidityPools', before: null, after: { cash: CUBE() } },
  ])] });

  assert.equal(tiePoolHistory(h, { liquidityPools: { cash: CUBE() } }).ok, true);

  const bad = tiePoolHistory(h, { liquidityPools: { cash: CUBE({ balance: 101 }) } });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.mismatches[0], { pool: 'cash', field: 'balance', live: 101, replayed: 100 });

  // `unchecked` is NOT a failure and must not be painted as one: a stub, or a run with no
  // graph, has nothing to tie against.
  assert.equal(tiePoolHistory(h, {}).unchecked, true);
  assert.equal(tiePoolHistory(h, {}).ok, true);
});

test('HIST-8: replaying a real reducer\'s diffs reproduces its state exactly', () => {
  // The check the panel makes for real, run against the reducer rather than a fixture: the
  // history is only quotable if applying the journal's diffs lands on the state the run holds.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   claims: [{ key: 'usSavingsAccount' }], spendOrder: 10,
        target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'spare',  claims: [{ key: 'auSavingsAccount' }], spendOrder: 20 },
    ],
    flows: [{ id: 's2c', from: 'spare', to: 'cash', amount: { toTarget: true }, priority: 10 }],
  }, [
    { stateKey: 'usSavingsAccount', type: ACCOUNT_TYPE.SAVINGS },
    { stateKey: 'auSavingsAccount', type: ACCOUNT_TYPE.SAVINGS },
  ]);

  const reducer = new PoolFlowReducer({ graph, expensesCurrency: 'USD' });
  let state = {
    usSavingsAccount: { balance: 150_000, currency: USD, holdings: [] },
    auSavingsAccount: { balance: 80_000, currency: USD, holdings: [] },
    monthlyExpenses: 5_000,
    currentPeriods: { US: { startMs: Date.UTC(2030, 0, 1) } },
  };

  const journal = [];
  for (const year of [2030, 2031]) {
    const before = { ...state, currentPeriods: { US: { startMs: Date.UTC(year, 0, 1) } } };
    // The reducer writes the state it is given (design 137), so hand it a top-level copy;
    // outside the engine it puts emitted actions on `next`, stripped so the diff is over
    // state alone, exactly as the simulation records it.
    const { next, ...after } = reducer.reduce(
      { ...before }, { type: 'US_PERIOD_ADVANCE', date: new Date(Date.UTC(year, 0, 1)) },
      new Date(Date.UTC(year, 0, 1)));
    journal.push(entry(`${year}-01-01`, diffStates(before, after)));
    state = after;
  }

  const h = buildPoolHistory({ journal, graph });
  assert.equal(h.periods.length, 2);
  const tie = tiePoolHistory(h, state);
  assert.equal(tie.ok, true, JSON.stringify(tie.mismatches));
  assert.ok(tie.checked > 0);
});

// ─── the household reserve (design 97 §22.3, extended) ───────────────────────────────
//
// The line exists because the pool cube and the household's real cover diverge, and the
// divergence is invisible from either number alone. These pin the divergence itself, not
// just the plumbing: a test that only checked the field round-trips would pass on a metric
// that silently counted the wrong money.

const RESERVE_ACCOUNTS = () => ({
  // Claimed by the pool: bonds in a taxable brokerage.
  usBrokerage: { balance: 100_000, currency: USD, type: ACCOUNT_TYPE.BROKERAGE, drawdownPriority: 4,
                 holdings: [{ allocation: 'BOND', marketValue: 100_000 }] },
  // NOT claimed by any pool, and past its age gate: the reserve the cube cannot see.
  k401:        { balance: 400_000, currency: USD, type: ACCOUNT_TYPE.K401, drawdownPriority: 2,
                 minimumAge: 59.5, allowsEarlyWithdrawal: false,
                 holdings: [{ allocation: 'BOND', marketValue: 300_000 },
                            { allocation: 'EQUITY', marketValue: 100_000 }] },
  people:         { primary: { birthDate: new Date('1950-01-01') } },
  monthlyExpenses: 10_000,                                   // $120k/yr
  currentPeriods: { US: { startMs: Date.UTC(2030, 0, 1) } },
});

const RESERVE_GRAPH = () => normalizeLiquidityGraph({
  pools: [{ id: 'buffer', claims: [{ key: 'usBrokerage', sleeves: ['BOND'] }], spendOrder: 10 }],
  flows: [],
}, [{ stateKey: 'usBrokerage', type: ACCOUNT_TYPE.BROKERAGE }]);

const runReserve = (state, graph, dateMs = Date.UTC(2030, 0, 1)) => {
  const reducer = new PoolFlowReducer({ graph, expensesCurrency: 'USD' });
  const before  = { ...state, currentPeriods: { US: { startMs: dateMs } } };
  // The reducer writes the state it is given (design 137): hand it a top-level copy.
  const { next, ...after } = reducer.reduce(
    { ...before }, { type: 'US_PERIOD_ADVANCE', date: new Date(dateMs) }, new Date(dateMs));
  return { before, after };
};

test('RES-1: the reserve counts BOND+CASH the pools do not claim — the whole point of the line', () => {
  const { after } = runReserve(RESERVE_ACCOUNTS(), RESERVE_GRAPH());

  // The pool sees only its own claim; the household sees the wrapper's bonds too.
  assert.equal(after.liquidityPools.buffer.balance, 100_000);
  assert.equal(after.liquidityPools.buffer.yearsOfCover, 0.833);
  assert.equal(after.liquidityReserve.accessible, 400_000);   // 100k taxable + 300k wrapper BOND
  assert.equal(after.liquidityReserve.locked, 0);
  // 400k / 120k — the divergence this whole feature exists to show: 0.8y vs 3.3y.
  assert.equal(after.liquidityReserve.yearsOfCover, 3.333);
});

test('RES-2: EQUITY is never reserve, however liquid the account holding it is', () => {
  const state = RESERVE_ACCOUNTS();
  // Move the wrapper wholly into equity. A reserve line that counted "accessible money"
  // rather than accessible CASH+BOND would not move at all.
  state.k401.holdings = [{ allocation: 'EQUITY', marketValue: 400_000 }];
  const { after } = runReserve(state, RESERVE_GRAPH());
  assert.equal(after.liquidityReserve.accessible, 100_000);
});

test('RES-3: an age-gated account is LOCKED, not counted — and the gate is the drawdown one', () => {
  const state = RESERVE_ACCOUNTS();
  state.people.primary.birthDate = new Date('1990-01-01');    // 40 in 2030, under the gate
  const { after } = runReserve(state, RESERVE_GRAPH());
  assert.equal(after.liquidityReserve.accessible, 100_000);
  assert.equal(after.liquidityReserve.locked, 300_000);
  // Cover is what is SPENDABLE, so the locked bonds must not appear in it.
  assert.equal(after.liquidityReserve.yearsOfCover, 0.833);
});

test('RES-4: a wrapper carrying a balance but NO lots contributes nothing', () => {
  const state = RESERVE_ACCOUNTS();
  state.k401.holdings = [];        // balance 400k, no allocation to read
  const { after } = runReserve(state, RESERVE_GRAPH());
  // Counting it whole would report a 401(k) as a bond reserve. Only cash-like types may
  // count on their balance alone.
  assert.equal(after.liquidityReserve.accessible, 100_000);
});

test('RES-5: a savings account with no lots DOES count — its balance is cash by definition', () => {
  const state = RESERVE_ACCOUNTS();
  state.savings = { balance: 60_000, currency: USD, type: ACCOUNT_TYPE.SAVINGS,
                    drawdownPriority: 0, holdings: [] };
  const { after } = runReserve(state, RESERVE_GRAPH());
  assert.equal(after.liquidityReserve.accessible, 460_000);
});

test('RES-6: an account opted OUT of drawdown is not cover', () => {
  const state = RESERVE_ACCOUNTS();
  state.k401.drawdownPriority = null;         // the drawdown chain will never touch it
  const { after } = runReserve(state, RESERVE_GRAPH());
  assert.equal(after.liquidityReserve.accessible, 100_000);
  assert.equal(after.liquidityReserve.locked, 300_000);
});

test('RES-7: the reserve replays off the journal and TIES to live state', () => {
  const graph = RESERVE_GRAPH();
  let state = RESERVE_ACCOUNTS();
  const journal = [];
  for (const year of [2030, 2031]) {
    const { before, after } = runReserve(state, graph, Date.UTC(year, 0, 1));
    journal.push(entry(`${year}-01-01`, diffStates(before, after)));
    state = after;
  }
  const h = buildPoolHistory({ journal, graph });
  assert.equal(h.hasReserve, true);
  assert.equal(h.periods.at(-1).reserve.accessible, 400_000);
  // The tie is what makes the panel quotable: a drifted reserve is exactly as misleading as
  // a drifted pool, so it is checked on the same terms.
  const tie = tiePoolHistory(h, state);
  assert.equal(tie.ok, true, JSON.stringify(tie.mismatches));
});

test('RES-8: a run recorded BEFORE the field existed reports hasReserve=false, not a zero line', () => {
  const h = buildPoolHistory({ journal: [entry('2030-01-01', [
    { field: 'liquidityPools', before: null, after: { cash: CUBE() } },
  ])] });
  // A flat zero line would read as "you have no reserve", which is a different claim from
  // "this run did not record one".
  assert.equal(h.hasReserve, false);
  assert.equal(h.periods[0].reserve.accessible, undefined);
});

test('RES-9: the reserve columns reach the CSV fact table, repeated per pool row', () => {
  const graph = RESERVE_GRAPH();
  const state = RESERVE_ACCOUNTS();
  const { before, after } = runReserve(state, graph);
  const h = buildPoolHistory({ journal: [entry('2030-01-01', diffStates(before, after))], graph });
  const rows = poolHistoryRows(h);
  assert.ok(rows.length > 0);
  assert.equal(rows[0].reserveAccessible, 400_000);
  assert.equal(rows[0].reserveYears, 3.333);
});


// ─── §12.4c — the EDGE veto is on the panel's ledger too ─────────────────────────────

test('RES-10: a `capped` pool logs a veto row of its own, from the OTHER end', () => {
  const h = buildPoolHistory({ journal: [
    entry('2030-01-01', [
      { field: 'liquidityPools', before: null, after: { buffer: CUBE(), growth: CUBE() } },
      { field: 'poolRefillPlan', before: null,
        after: { shortfall: {}, vetoed: ['growth'], capped: ['buffer'], gated: [] } },
    ]),
  ] });
  const vetoes = h.events.filter(e => e.kind === POOL_EVENT_KIND.VETOED);
  assert.equal(vetoes.length, 2, 'a SOURCE veto and an EDGE cap are two decisions, not one');

  // The direction is the whole distinction: `from` = may not be SOLD, `to` = may not be GROWN.
  const sold  = vetoes.find(e => e.from === 'growth');
  const grown = vetoes.find(e => e.to === 'buffer');
  assert.ok(sold && grown);
  assert.equal(sold.to, null);
  assert.equal(grown.from, null);
  assert.match(sold.reason,  /sale of growth vetoed/);
  assert.match(grown.reason, /fill of buffer capped/);
});

test('RES-11: a run with no EDGE-scoped gate carries no `capped` — absent, not empty', () => {
  const h = buildPoolHistory({ journal: [
    entry('2030-01-01', [
      { field: 'liquidityPools', before: null, after: { growth: CUBE() } },
      { field: 'poolRefillPlan', before: null, after: { shortfall: {}, vetoed: ['growth'], gated: [] } },
    ]),
  ] });
  assert.deepEqual(h.periods[0].capped, []);
  assert.equal(h.events.filter(e => e.kind === POOL_EVENT_KIND.VETOED).length, 1);
  // The per-pool CSV flags stay distinct: a pool that could not be SOLD is not a pool that
  // could not be GROWN, and merging them would make the scope unreadable off the fact table.
  const row = poolHistoryRows(h).find(r => r.pool === 'growth');
  assert.equal(row.vetoed, 1);
  assert.equal(row.capped, 0);
});

// ═════════════════════════════════════════════════════════════════════════════
// HIST-9 / design 110 §5.3 — poolShapeSpans: every shape, with the date it took over
//
// ONE derivation for three consumers (the strip, the chart markers, the CSV column). The
// §23.6 precedent is the reason it lives here and not in the panel: two derivations of one
// list is where a picker starts offering a line the chart does not draw.
// ═════════════════════════════════════════════════════════════════════════════

/** base graph → bridge (mid-2035) → late (mid-2040). */
const SHAPE_RUN = () => [
  entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { a: CUBE() } }]),
  entry('2032-01-01', [{ field: 'liquidityPools.a.balance', before: 100, after: 110 }]),
  entry('2035-07-01', [
    { field: 'liquidityShapeId', before: null, after: 'bridge' },
    { field: 'liquidityPools.a.balance', before: 110, after: 120 },
  ]),
  entry('2040-07-01', [
    { field: 'liquidityShapeId', before: 'bridge', after: 'late' },
    { field: 'liquidityPools.a.balance', before: 120, after: 130 },
  ]),
];

test('HIST-9: one span per shape, in order, with the date the switch landed on', () => {
  const spans = poolShapeSpans(buildPoolHistory({ journal: SHAPE_RUN() }));
  assert.deepEqual(spans.map(s => [s.shapeId, s.at.toISOString().slice(0, 10), s.opening]), [
    // The opening span is RECONSTRUCTED: `PoolShapeScheduleReducer` writes `liquidityShapeId`
    // only on a change, so the years before the first switch record nothing at all. A strip
    // that started its story at the first switch would describe the run by its ending.
    [null,     '2030-01-01', true],
    ['bridge', '2035-07-01', false],
    ['late',   '2040-07-01', false],
  ]);
});

test('HIST-9: a period that does not change the shape starts no new span', () => {
  // The run has four periods and three spans — 2032 sits inside the opening one.
  const spans = poolShapeSpans(buildPoolHistory({ journal: SHAPE_RUN() }));
  assert.equal(spans.length, 3);
});

test('HIST-9: a run with NO schedule reports no spans', () => {
  // Nothing ever stamps the field, so there is no boundary to draw and no second shape to
  // name. Distinct from a run that sat on the base graph throughout with a schedule — which
  // also stamps nothing, and for which reporting no boundary is equally right.
  const run = [entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { a: CUBE() } }])];
  assert.deepEqual(poolShapeSpans(buildPoolHistory({ journal: run })), []);
});

test('HIST-9: a run that starts already ON a shape has ONE span, marked opening', () => {
  // The schedule's first row is live at the start, so the reducer stamps on period 0 and
  // there is no base-graph stretch. It is still not a switch: nothing precedes it.
  const run = [
    entry('2030-01-01', [
      { field: 'liquidityShapeId', before: undefined, after: 'bridge' },
      { field: 'liquidityPools', before: null, after: { a: CUBE() } },
    ]),
    entry('2031-01-01', [{ field: 'liquidityPools.a.balance', before: 100, after: 110 }]),
  ];
  const spans = poolShapeSpans(buildPoolHistory({ journal: run }));
  assert.equal(spans.length, 1);
  assert.equal(spans[0].shapeId, 'bridge');
  assert.equal(spans[0].opening, true);
});

test('HIST-9: a shape that comes BACK is a new span, not a continuation', () => {
  // Design 109 §9: leaving and returning RETIRES the pools and starts them cold. Two spans
  // with the same id is the honest reading — the second is a different stretch of the run,
  // and collapsing them would hide the boundary the marker exists to draw.
  const run = [
    entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { a: CUBE() } }]),
    entry('2035-01-01', [{ field: 'liquidityShapeId', before: null, after: 'bridge' }]),
    entry('2040-01-01', [{ field: 'liquidityShapeId', before: 'bridge', after: 'late' }]),
    entry('2045-01-01', [{ field: 'liquidityShapeId', before: 'late', after: 'bridge' }]),
  ];
  const spans = poolShapeSpans(buildPoolHistory({ journal: run }));
  assert.deepEqual(spans.map(s => s.shapeId), [null, 'bridge', 'late', 'bridge']);
});

test('HIST-9: the CSV row carries the shape, empty before the first switch', () => {
  const rows = poolHistoryRows(buildPoolHistory({ journal: SHAPE_RUN() }));
  const shapeOn = (d) => rows.find(r => r.date === d).shape;
  assert.equal(shapeOn('2030-01-01'), '', 'the base graph is not a NAMED shape');
  assert.equal(shapeOn('2032-01-01'), '');
  assert.equal(shapeOn('2035-07-01'), 'bridge');
  assert.equal(shapeOn('2040-07-01'), 'late');
});

test('HIST-9: an empty history reports no spans rather than throwing', () => {
  assert.deepEqual(poolShapeSpans(buildPoolHistory({ journal: [] })), []);
  assert.deepEqual(poolShapeSpans(null), []);
});

// ═════════════════════════════════════════════════════════════════════════════
// HIST-10 / design 112 R11 — poolTargetScaleSteps: the dated SIZE changes, replayed
// ═════════════════════════════════════════════════════════════════════════════

/**
 * The three diff shapes `diffStates` produces for `liquidityTargetScales`: a whole object from
 * absent (first stamp), per-key rows between two objects, and a whole null (last factor lapsed).
 */
const SCALE_RUN = () => [
  entry('2030-01-01', [{ field: 'liquidityPools', before: null, after: { a: CUBE(), b: CUBE() } }]),
  entry('2031-01-01', [
    { field: 'liquidityTargetScales', before: null, after: { a: 1.5 } },
    { field: 'liquidityPools.a.balance', before: 100, after: 110 },
  ]),
  entry('2033-01-01', [
    { field: 'liquidityTargetScales.a', before: 1.5, after: 1.25 },
    { field: 'liquidityTargetScales.b', before: null, after: 0.5 },
  ]),
  entry('2035-01-01', [{ field: 'liquidityTargetScales', before: { a: 1.25, b: 0.5 }, after: null }]),
];

test('HIST-10: size steps are replayed from all three diff shapes, with from → to per pool', () => {
  const h = buildPoolHistory({ journal: SCALE_RUN() });
  assert.equal('targetScales' in h.periods[0], false, 'absent until first stamped');
  assert.deepEqual(h.periods.map(p => p.targetScales ?? null), [null, { a: 1.5 }, { a: 1.25, b: 0.5 }, null]);
  const { opening, steps } = poolTargetScaleSteps(h);
  assert.equal(opening, null, 'nothing in force at the run start');
  assert.deepEqual(steps.map(s => [s.at.toISOString().slice(0, 10), s.changes]), [
    ['2031-01-01', [{ pool: 'a', from: 1, to: 1.5 }]],
    ['2033-01-01', [{ pool: 'a', from: 1.5, to: 1.25 }, { pool: 'b', from: 1, to: 0.5 }]],
    ['2035-01-01', [{ pool: 'a', from: 1.25, to: 1 }, { pool: 'b', from: 0.5, to: 1 }]],
  ]);
});

test('HIST-10: a factor in force at the run start is the opening, not a step', () => {
  const run = [entry('2030-01-01', [
    { field: 'liquidityTargetScales', before: null, after: { a: 2 } },
    { field: 'liquidityPools', before: null, after: { a: CUBE() } },
  ])];
  const { opening, steps } = poolTargetScaleSteps(buildPoolHistory({ journal: run }));
  assert.deepEqual(opening, { a: 2 });
  assert.deepEqual(steps, []);
});

test('HIST-10: a run with no target rows has no steps and an empty CSV column', () => {
  const h = buildPoolHistory({ journal: SHAPE_RUN() });
  assert.deepEqual(poolTargetScaleSteps(h), { opening: null, steps: [] });
  assert.ok(poolHistoryRows(h).every(r => r.targetScale === ''));
  const rows = poolHistoryRows(buildPoolHistory({ journal: SCALE_RUN() }));
  assert.deepEqual(rows.filter(r => r.pool === 'a').map(r => r.targetScale), ['', 1.5, 1.25, '']);
});
