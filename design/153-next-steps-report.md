# Design 153: The next steps report

**Status:** proposed, 25 Dec 2026 (issue #899). Nothing is built.

## 1. The problem

A plan is only useful if it can be followed. The simulation decides every trade, transfer, conversion and
payment, but it records them as thousands of journal entries a year, most of which nobody acts on
(earnings, index steps, balance records). Turning them into instructions has so far been done by hand, as a
playbook written once for one plan, which goes stale as soon as the plan or the balances change.

The report answers one question: **what do I do next, if I follow the plan to the letter?**

## 2. What it shows

| Section | Contents |
|---|---|
| **Check first** | Why the list might be wrong: old balances, unconfirmed purchases, missing inputs |
| **Do** | Dated instructions in the window, each with an amount, the accounts and a reason |
| **Happens by itself** | Payments and receipts that need no action but should be expected |
| **Watch** | Conditions that would trigger an action, with the threshold |
| **Coming up** | The next few events after the window, as rules rather than amounts |
| **Unrecognised** | Actions with no wording yet. Empty in a finished build |

The window is 30 days, 90 days or 1 year from a chosen date, which defaults to today.

## 3. Decisions

- **D1. A translator, not a second rules engine.** The report reads the journal of an ordinary run. It never
  recomputes a target, a gate or a tax figure, so it cannot disagree with the simulation.
- **D2. Amounts are what happened, not what was asked for.** `POOL_FLOW_APPLY` carries the request, which
  can be far larger than the purchase. Trades are derived from the change in each account's holdings, as
  `buildHoldingActivity` (`holding-activity.js`) already does for the Holdings panel. That helper needs two
  things before the report can rely on it:
  - It tells trades from market moves by action name and value, so a price fall that arrives as a
    `HOLDING_TRANSACT` reads as a sale. The report must use the change in **units** where a lot has them.
  - It names the action that touched the lot, often the generic `HOLDING_TRANSACT`. The reason (D9) comes from the
    action that caused it, so the row must follow the journal's lineage to its parent.
- **D3. Trades are netted.** Buys and sells of one asset on one day are combined within an account. Where the
  run sells and rebuys the same asset, the person sees only the difference. Dated bonds are never netted across
  maturities. The netted-away amount is kept in the data, so the line can be explained.
- **D4. Near dates get amounts, later dates get rules.** Amounts come from a deterministic run and are firm only
  for the window. "Coming up" states the rule and its trigger.
- **D5. The spending budget is set once a year,** on the paycheck date. The engine re-solves some spending
  rules at each country's period start, so twice a year in a cross-border plan. The other reset is shown under
  "Coming up" as information, not as an instruction.
- **D6. Bonds are named by maturity and amount, not by CUSIP.** The engine buys par bonds at the market yield
  and knows no real security. A lot that already names one (an imported holding) keeps its name. Naming a
  purchase needs live quotes and is left for later.
- **D7. Small lines are folded, not hidden.** A trade below a threshold goes into one "small trades" line with
  its count and total. The threshold is a report option, not a plan parameter; it starts at the larger of
  \$500 or 0.05% of the book.
- **D8. Nothing is dropped silently.** Every action type is one of: an instruction, automatic, ignored on
  purpose, or unrecognised. The last group is printed. A test fails when the engine emits a type the table does
  not classify.
- **D9. Every line gives its reason,** naming the pool flow, strategy or setting behind it.
- **D10. Hand-made exceptions are notes on the plan,** a flat table of date, account and text, shown beside the
  line they concern. They do not change the run. An exception that should change the run belongs in the plan.

## 4. How actions become lines

| Class | Action types |
|---|---|
| Instruction | holding trades caused by `REBALANCE_TO_TARGET_APPLY`, `POOL_FLOW_APPLY` and a harvest; `K401_TO_IRA_CONVERSION_APPLY`; Roth conversions; `SPENDING_REFILL`; `INTL_TRANSFER_RECORD`; tax payments and instalments |
| Automatic | `LOAN_PAYMENT_APPLY`, wages, rent, coupons, dividends, `BOND_MATURITY_APPLY` |
| Ignored on purpose | earnings, interest, accretion, index steps, period advances, `RECORD_BALANCE`, tax classification |

Monthly repeats of one instruction become one line ("each month, about X"). Reinvesting a matured bond's cash
is an instruction even though the maturity is automatic.

The table is data in one module, one row per type: class, wording, and which fields feed it.

## 5. Check first

The report warns when:

- the plan's start date is more than 45 days before the report date;
- a holding is still marked as planned rather than held (this needs a flag on the lot; today it is only text in
  a label);
- the plan starts part-way through a tax year with no income to date entered (design 152);
- random returns are switched on, in which case the report uses a deterministic copy and says so.

A plan that starts mid-year also has a known fault in its first January's price level (issue #898), which moves the
real amounts in the first report until it is fixed.

## 6. Did it get done? (phase 3)

Each report is saved as data as well as text: one row per instruction, with a stable key (date, account, action,
asset). A fresh broker export is compared with it:

- **done** when the position moved by at least 95% of the amount;
- **partly done** with what is left;
- **missed** when the date has passed and nothing moved; it carries over to the next report.

Matching goes on positions, not transactions, because the exports are position lists. Market movement is removed by
comparing units, not values. A line that cannot be matched is shown for the user to tick.

## 7. Structure

- `src/finance/next-steps/`: the classification table and a pure function from journal, state and window to report
  data. No DOM and no I/O, so the script, the panel and the tests share it.
- `scripts/scenario/next-steps.mjs`: runs a plan file and prints markdown or JSON.
- A workbench panel that renders the same data, with print and export.

It is not a `ReportDefinition` (`src/finance/journal-reporting/`): those group and total entries, and this one sequences
and nets them.

## 8. Phases

| Phase | What | Done when |
|---|---|---|
| 1 | Translator and script | Every line agrees with a hand-written playbook for the same plan, or the difference is explained |
| 2 | Panel, print and export | Panel and script give the same list |
| 3 | Comparison with broker exports | A partly filled order is reported as partly done |
| 4 | Watch list with thresholds and agreed responses | A crossed threshold moves its line to the top |

## 9. Tests

- Each action type the golden scenarios emit is classified (D8).
- For each account and asset, the instructions, small trades and netted-away amounts add up to the change made by
  trades in the run.
- A sell and rebuy on one day gives no line.
- A flow that asks for more than it gets reports what it got.
- Producing a report leaves the run's final state byte-identical.

## 10. Not covered

- Advice. The report repeats the plan and does not judge it.
- Placing orders.
- Choosing tax lots beyond naming the plan's lot rule. The run's lots can be listed, but the broker's lots are
  the ones sold.
