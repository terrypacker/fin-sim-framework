# Design 153: The next steps report

**Status:** proposed, 25 Dec 2026; revised 27 Dec 2026 after a prototype was run on a real plan (issue #899).
Nothing is built in `src/`. §11 lists what the prototype changed. The owner decided
D11, D12, D13 and D15 the same day. No questions are open.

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
  recomputes a target, a gate or a tax figure, so it cannot disagree with the simulation. The run needs the
  `diffs` telemetry level: `journal` keeps the actions but not the state changes the amounts come from.
- **D2. Amounts are what happened, not what was asked for.** `POOL_FLOW_APPLY` carries the request, which
  can be far larger than the purchase. Trades are derived from the change in each account's holdings, as
  `buildHoldingActivity` (`holding-activity.js`) already does for the Holdings panel. That helper needs two
  things before the report can rely on it:
  - It tells trades from market moves by action name and value, so a price fall that arrives as a
    `HOLDING_TRANSACT` reads as a sale. The report must use the change in **units** where a lot has them.
    Units are not enough alone. Reinvested distributions add units without a trade, so the cause must be on the
    instruction list (§4). Gold and cash lots carry no units, so there a trade is a lot that is new, closed or
    has a changed cost basis.
  - It names the action that touched the lot, often the generic `HOLDING_TRANSACT`. The reason (D9) comes from the
    action that caused it, so the row must follow the journal's lineage to its parent.
- **D3. Trades are netted, across nearby dates as well as within a day.** The run often splits one job in two: a
  bond matures and is reinvested one week, and shares are sold for the ladder the next. Trades within 14 days are
  one job, dated on the last of them. Within a job, buys and sells of one asset are combined for each account.
  Dated bonds are never netted across maturities. The netted-away amount is kept in the data, so the line can be
  explained.
- **D3a. An asset is what the plan has a target for.** With no US/international split set, all shares are one asset:
  which fund the run sold only reflects its tax-lot rule. With a split set, each side is its own asset.
- **D4. Near dates get amounts, later dates get rules.** Amounts come from a deterministic run and are firm only
  for the window. "Coming up" states the rule and its trigger.
- **D5. The spending budget is set once a year,** on the paycheck date. The engine re-solves some spending
  rules at each country's period start, so twice a year in a cross-border plan. The one that falls on a
  `SPENDING_REFILL` date counts, and its final value that day, because an index step and the re-solve can both
  move it. The other reset is shown under "Coming up" as information, not as an instruction.
- **D6. Bonds are named by maturity and amount, not by CUSIP.** The engine buys par bonds at the market yield
  and knows no real security. A lot that already names one (an imported holding) keeps its name. Naming a
  purchase needs live quotes and is left for later. For an inflation-linked bond the amount is **principal in
  today's money**, and the line says so, because a bond below par costs less.
- **D7. Small lines are folded, not hidden.** A trade below a threshold goes into one "small trades" line with
  its count and total. The threshold is a report option, not a plan parameter; it starts at the larger of
  \$500 or 0.05% of the book.
- **D8. Nothing is dropped silently.** Every action type is one of: an instruction, automatic, ignored on
  purpose, or unrecognised. The last group is printed. A test fails when the engine emits a type the table does
  not classify.
- **D9. Every line gives its reason,** naming the pool flow, strategy or setting behind it.
- **D10. Hand-made exceptions are notes on the plan,** a flat table of date, account and text, shown beside the
  line they concern. They do not change the run. An exception that should change the run belongs in the plan.
- **D11. A planned purchase is a dated plan entry that names what pays for it** (decided 27 Dec 2026). The entry
  has a date, an account, an asset, an amount and its funding: cash, or a named holding to sell. The run makes both
  trades on that date, so they reach the report through the journal like any other. Until then the plan holds the
  cash or the old holding, not the purchase. A purchase entered as a lot already held hides both the order and the
  sale that funds it. A "planned" flag on a held lot was rejected because it would still hide the sale.
- **D12. A holding can carry a "not before" date, and the engine respects it** (decided 27 Dec 2026). Until that date
  spending, rebalancing, pool flows and the bond ladder leave the holding alone and use the next source, so the
  plan's cash is right as well as the report. It covers cases such as a savings bond inside its minimum holding
  period. It is not `holdToMaturity`: the holding is ordinary again once the date passes.
  The report keeps a small table for what does not change the money: market holidays, and a tax booked at year end
  but payable with the return. Such a line is marked with the date it can be done.
- **D13. The plan has a balance date** (decided 27 Dec 2026): the day its balances were true, set by an import and
  editable. It can differ from the start date, and a blank one means the start date. Trades between the balance date
  and today are included and marked, because they may not have been done. It informs the report only and does not
  move the start of the run.
- **D14. Every job balances.** For each job, purchases less sales plus the change in cash is zero, once transfers
  to other accounts are counted. The script checks this on every run and refuses to print a list that does not add up.
- **D15. An account can name the real account it sits in** (decided 27 Dec 2026), in an optional "held at" field. A plan
  may split one real account in two, such as a bond ladder kept apart from the brokerage that holds it. Accounts with
  the same name are printed together, and a transfer between them is not an instruction. Trades are still netted per
  plan account, so the reasons stay separate. Blank means the account stands alone. The run ignores the field.

## 4. How actions become lines

| Class | Action types |
|---|---|
| Instruction | holding trades caused by `REBALANCE_TO_TARGET_APPLY`, `POOL_FLOW_APPLY`, a harvest, or a period advance (which can open and close ladder rungs); `K401_TO_IRA_CONVERSION_APPLY`; Roth conversions; `SPENDING_REFILL`; `INTL_TRANSFER_RECORD`; tax payments and instalments |
| Automatic | `LOAN_PAYMENT_APPLY`, `EXPENSE_DEBIT`, wages, rent, coupons, dividends, Social Security, refunds, `BOND_MATURITY_APPLY` |
| One-off events | a residency change, a house sale, a repair, a death, a tax filing |
| Ignored on purpose | earnings, interest, accretion, index steps, period advances, `RECORD_BALANCE`, tax classification |

Monthly repeats of one instruction become one line ("each month, about X"). Reinvesting a matured bond's cash
is an instruction even though the maturity is automatic.

The table is data in one module, one row per type: class, wording, and which fields feed it. It must be checked over
the whole plan, not one window: the prototype's first table covered every type in the first year, and a full run
then emitted fourteen more.

One action can have several journal entries, one per reducer. Amounts read from the action are counted once per
action, and trades are read from every entry.

## 5. Check first

The report warns when:

- the plan's start date is more than 45 days before the report date, or well before its balance date, because
  growth and spending between the two are then counted twice;
- a planned purchase (D11) is dated before the report date, so it should have been made and the plan updated;
- the plan starts part-way through a tax year with no income to date entered (design 152);
- random returns are switched on, in which case the report uses a deterministic copy and says so.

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
| 0 | Engine: planned purchases (D11) and the "not before" date (D12), and two fields the run ignores: the balance date (D13) and "held at" (D15). Each has its form field | The §9 tests for D11 to D15 pass, and a plan using none of them is byte-identical |
| 1 | Translator and script | Every line agrees with a hand-written playbook for the same plan, or the difference is explained |
| 2 | Panel, print and export | Panel and script give the same list |
| 3 | Comparison with broker exports | A partly filled order is reported as partly done |
| 4 | Watch list with thresholds and agreed responses | A crossed threshold moves its line to the top |

## 9. Tests

- Each action type the golden scenarios emit is classified (D8).
- For each account and asset, the instructions, small trades and netted-away amounts add up to the change made by
  trades in the run.
- A sell and rebuy inside one job gives no line.
- Each job balances (D14).
- A planned purchase and its funding sale both happen on the entry's date, and both appear in the report (D11).
- Before its "not before" date a holding is untouched by spending, rebalancing, pool flows and the ladder, and the next
  source is used; from that date it is ordinary. A plan with no such date is byte-identical (D12).
- Setting a balance date or "held at" leaves the run byte-identical (D13, D15).
- A trade dated between the balance date and the report date is included and marked (D13).
- A transfer between two accounts held at one real account gives no line (D15).
- A line that falls on a market holiday is marked with the next trading day.
- A flow that asks for more than it gets reports what it got.
- Producing a report leaves the run's final state byte-identical.

## 10. Not covered

- Advice. The report repeats the plan and does not judge it.
- Placing orders.
- Choosing tax lots beyond naming the plan's lot rule. The run's lots can be listed, but the broker's lots are
  the ones sold.

## 11. What the prototype changed, 27 Dec 2026

It was run on one real cross-border plan for four windows: the next 90 days, the year after, the month of the move,
and a later year abroad.

| Finding | Decision |
|---|---|
| The final state was byte-identical with and without the report, and every job with trades balanced | D1, D14 |
| Most of the noise in the first list was one job split over two dates | D3 |
| A sale of one share fund beside a larger purchase of another was only a tax-lot choice | D3a |
| Orders already in the plan as held lots were missing, and so was the sale paying for one of them | D11 |
| One instruction, a savings bond redemption, was not allowed yet, and the plan's cash relied on it | D12 |
| A purchase needed for the first rebalance was in neither the hand-written playbook nor the order list | The report earns its place |
| The plan keeps a ladder in its own account although it sits inside a real brokerage account | D15 |
