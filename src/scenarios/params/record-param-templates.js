/**
 * Record parameter templates (design 55 §4).
 *
 * A declarative registry, keyed by record type, that names which record fields
 * become generated parameters. `ScenarioParamGenerator` walks the live domain
 * records and emits one typed param entry per (record × template-field) at
 * Build/Rebuild time, so account/people/property counts and types are flexible
 * without hand-editing `INTL_RETIREMENT_PARAM_SCHEMA`.
 *
 * Each field entry mirrors the metadata a static schema entry carries, plus a
 * `field` naming the record property it binds:
 *   { field, label, type, mc, opt, money?, nullable? }
 *     - field    : record property this param reads/writes (also the node.field)
 *     - label    : field-level label; combined with the record's display name
 *                  into the full param label ("Roth IRA — Balance")
 *     - type     : UI/param type ('Number' | 'Date' | 'Boolean' | 'Enum' | 'Money')
 *     - mc / opt : Monte-Carlo / optimization target flags (carried onto the entry
 *                  so the MC/Opt config UIs can discover the param). What they mean
 *                  (design 98 W2 — the same rules as static paramSchema() entries,
 *                  see param-schema-utils.js):
 *                    mc: true  — a SCALAR (Number / Integer / Money / Date) whose value
 *                                is UNCERTAIN at plan time: a rate, level, volatility,
 *                                timing or amount the household does not control.
 *                    opt: true — a scalar or enum (incl. Boolean) the household CHOOSES.
 *                    neither   — arrays/objects, identities and bases, calendar
 *                                minutiae, employer-set terms, and anything whose change
 *                                is a data correction rather than a what-if.
 *     - money    : when true the generator seeds design-10 Money metadata
 *                  (defaultCurrency + currencyStateKeys) from the record's native
 *                  currency. Phase 1 keeps balances as plain Number for byte-for-byte
 *                  display parity with the static params they replace; Phase 2 (§8)
 *                  flips this on alongside per-account rates.
 *     - nullable : field legitimately holds null (e.g. plannedSaleDate = "never")
 *     - sweepUnset : null means the EVENT DOES NOT HAPPEN (a sale year left blank), so an
 *                  unset value is still offered as a disabled MC/Opt row — sweeping it
 *                  is the what-if "and if it did, when?". Opt searches a default range
 *                  over the plan window; MC has no center until the user types one. Not
 *                  for a null that means "use the default" (`lumpYear`, `fillCeiling`),
 *                  which has no event to switch on (design 98 W3.2 rule 3 amendment) —
 *                  EXCEPT an Enum whose options are every alternative to the blank
 *                  default (`ssClaimAge`, design 118): its row is the option list, so it
 *                  needs no center, and without the flag a blank plan has no lever.
 *
 * Phase 1 (design 55 §12) covered balances/basis, person wage/retirementDate, and
 * property value/appreciation/sale-year; Phase 2 added the per-account rates; Phase 3
 * adds the SAVINGS/CHECKING isTransactionAccount flag; minimumBalance is now a
 * per-account SAVINGS/CHECKING field so the cash floor travels with the flagged
 * transaction account (§7.4) instead of the old global us/auSavingsMinBalance params.
 */
import { ACCOUNT_TYPE } from '../../finance/assets/account.js';
import { DIVIDEND_ELECTION_ROLES } from '../../finance/state/account-roles.js';
import { SS_CLAIM_AGES } from '../../finance/account-rules/us/us-social-security-rules.js';
import { SEASON_MULTIPLIERS, categoryMultiplierField } from '../../finance/farm/farm-records.js';
import { FARM_CALIBRATION } from '../../finance/farm/farm-calibration.js';
import { PRODUCT_CATEGORIES } from '../../finance/farm/schedule-f.js';

// Retirement-account ledger scalar exposed as a param (design 53 §2 / account-basis
// two-concepts). Per-lot holdings and cost basis stay in the account editor (design 25).
// A ledger fact, not a decision: neither flag (design 98 W2).
const CONTRIBUTION_BASIS = {
  field: 'contributionBasis', label: 'Contribution Basis',
  type: 'Number', mc: false, opt: false,
  description: 'After-tax contribution basis for this retirement account — the portion ' +
    'already taxed. Withdrawals of basis come out tax-free; the balance above it is the ' +
    'taxable earnings.',
};

// Cash / investment balance — the field every account type exposes. `mc: 'amount'`, not
// `true`: inference reads a Number whose |center| ≤ 1 as a RATE, so a $0 account (an
// uninherited bequest, an empty IRA) was offered as a 0% rate with a ±0.005 spread. As an
// amount, a zero center has no multiplicative spread and gets no row at all.
const BALANCE = { field: 'balance', label: 'Balance', type: 'Number', mc: 'amount', opt: false,
  description: 'Current total balance of this account.' };

// Holdings-bearing balance MC/Opt lever (design 55 §13). A holdings-bearing account's
// `balance` is DERIVED from Σ holdings.marketValue and is therefore NOT emitted as a
// plain param (a stale `balance` would rescale holdings on Rebuild and revert editor
// edits — the very bug design 55 fixed). To still let Monte-Carlo sweep an account's
// total, the generator swaps the skipped `balance` field for this hidden, compile-only
// `balanceTarget`: it is honored ONLY when explicitly injected into cfg.parameters (by
// the MC/Opt runner), where the loader cascade rescales the holdings to it
// non-destructively. `hidden: true` keeps it out of the param editor AND out of the
// persisted cfg.params (see ScenarioLoader._mergeParamSchema), so it never round-trips
// as a stale value. The generator seeds its defaultValue from the record's balance.
export const BALANCE_TARGET = {
  field: 'balanceTarget', label: 'Balance', type: 'Number',
  mc: 'amount', opt: false, hidden: true, deriveDefaultFrom: 'balance',   // amount: see BALANCE
};

// Cash floor (design 55 §7 / §13). The replenish threshold that drives
// REPLENISH_SAVINGS. Per-account so it travels with the flagged transaction
// account (§7.4) instead of being pinned to the canonical savings account by the
// old global usSavingsMinBalance / auSavingsMinBalance params. Plain Number: the
// floor is always in the account's native currency (no cross-currency display
// conversion), so the currency is inferred from the account, not the param. Cash
// accounts only — `account-rules/cash-floor.js` is the authority for what reads it.
const MINIMUM_BALANCE = { field: 'minimumBalance', label: 'Minimum Balance', type: 'Number', mc: false, opt: true,
  description: 'Cash floor for this account (checking, savings or offset only). Any payment out of it — ' +
    'spending, a tax bill, a contribution, a transfer — first sells from the drawdown chain so the ' +
    'account is left at this floor, and a draw to fund another account never takes it below. When ' +
    'nothing is left to sell, the payment still goes out of the floor rather than failing.' };

// Per-account growth and dividend rates (design 55 §8) are RETIRED by design 99 P2: an
// equity account earns what its holdings' markets earn (Market Rates). No template
// generates them any more; `retireRateParams` drops a saved one on load.
// Per-account cash interest rate (CHECKING/SAVINGS). Retired as an MC lever (design 56
// Decision 6 / §3.1): a cash account's rate is now Prime + primeSpread, so the systemic
// rate sweep is Prime, not this per-account knob — retiring it removes the MC double-move
// at the source. Still a live editable/seed field (mc:false, opt:false).
const INTEREST_RATE = { field: 'interestRate', label: 'Interest Rate', type: 'Number', mc: false, opt: false,
  description: 'Annual cash interest rate for this account, as a fraction (0.03 = 3%). ' +
    'Leave blank to track the country\'s Prime rate plus this account\'s spread.' };

// Transaction-account flag (design 55 §7 / Phase 3). Marks the cash account that
// expenses debit and cross-border sweeps replenish for its country of residence.
// Boolean, never an MC/Opt target; the cascade writes it onto the account record
// and StateRegistry.resolveTransactionAccountKey reads it (SAVINGS-role fallback).
const IS_TRANSACTION_ACCOUNT = {
  field: 'isTransactionAccount', label: 'Transaction Account',
  type: 'Boolean', mc: false, opt: false,
  description: 'When on, this is the cash account that expenses debit and cross-border ' +
    'transfers replenish for its country of residence. Flag exactly one account per country.',
};

// Dividend-reinvestment election (design 106 §4). A household CHOICE, and a scalar,
// so `opt: true` and `mc: false` per design 98 W2 — the household decides whether this
// broker reinvests; nothing about it is uncertain. Sweepable for real: generated
// `acct.` keys reach the optimizer/MPC candidate path since design 98 W0.
//
// `appliesTo` restricts it to the accounts where the election actually routes anything
// (DIVIDEND_ELECTION_ROLES). Every brokerage TYPE would otherwise generate one —
// including fixed-income and, until phase 1b, AU stock — and a param that changes
// nothing is worse than no param: it reads as a lever, sweeps as a lever, and returns
// byte-identical rollouts.
//
// defaultValue comes from the record, so an unelected account's param is null and the
// cascade writing it back is a no-op. Setting it in the param editor is by nature an
// explicit election (the Boolean control has two states, not three); "inherit the
// household default" is expressed by the account editor's third option.
const REINVEST_DIVIDENDS = {
  field: 'reinvestDividends', label: 'Reinvest Dividends',
  type: 'Boolean', mc: false, opt: true, nullable: true,
  appliesTo: (a) => DIVIDEND_ELECTION_ROLES.has(a?.role),
  description: 'When on, this account\'s dividends buy more of its holdings; when off, ' +
    'they are paid out as cash to the country\'s transaction account. Leave unset to ' +
    'follow the plan-wide Reinvest Dividends default.',
};

// Super draw date (design 119 §6.1). A household choice, so `opt: true`; a free date,
// searched as a month count like the 401(k) rollover. Blank means "from the release date",
// a default rather than an event that does not happen, so there is no `sweepUnset`.
const DRAW_START_DATE = {
  field: 'drawStartDate', label: 'Draw Start Date', type: 'Date',
  mc: false, opt: true, nullable: true,
  description: 'The day this super account starts paying, which also starts pension phase: '
    + 'its earnings are taxed at 0% from then, and at 15% before. Blank means as soon as the '
    + 'law releases it. A date before that is moved to it.',
};

// MSBS pension share (design 119 D7). A household choice made once, at the election:
// opt only. A rate-kind lever, since 1 is its usual centre and a multiplicative sweep of
// 1 can only overshoot the r 52(1)(c) range the loader enforces.
const PENSION_SHARE = {
  field: 'pensionShare', label: 'MSBS Pension Share', type: 'Number',
  mc: false, opt: 'rate',
  appliesTo: (a) => a?.__type === 'MsbsAccount' || a?.scheme === 'MSBS',
  description: 'How much of the MSBS employer benefit becomes a pension at the election, '
    + 'from 0.5 to 1, or 0 for all of it as a lump sum. Default 1, a full pension.',
};

// Super tax-free component (ITAA 1997 s307-210, #690). A ledger fact read off the fund's
// statement, not a decision: neither flag, like the contribution basis. Not on an MSBS
// benefit, whose components come from the scheme rather than from contributions.
const TAX_FREE_COMPONENT = {
  field: 'taxFreeComponent', label: 'Tax-Free Component', type: 'Number',
  mc: false, opt: false, nullable: true,
  appliesTo: (a) => !(a?.__type === 'MsbsAccount' || a?.scheme === 'MSBS'),
  description: 'The tax-free component of this super account, from the fund\'s statement: '
    + 'non-concessional and downsizer contributions, plus any amount crystallised before '
    + 'July 2007. Later non-concessional and downsizer contributions add to it. It matters '
    + 'when super is paid to a non-dependant at death, where only the taxable component is '
    + 'taxed. Blank means none.',
};

export const ACCOUNT_PARAM_TEMPLATES = {
  [ACCOUNT_TYPE.CHECKING]:        [BALANCE, MINIMUM_BALANCE, INTEREST_RATE, IS_TRANSACTION_ACCOUNT],
  [ACCOUNT_TYPE.SAVINGS]:         [BALANCE, MINIMUM_BALANCE, INTEREST_RATE, IS_TRANSACTION_ACCOUNT],
  [ACCOUNT_TYPE.BROKERAGE]:       [BALANCE, REINVEST_DIVIDENDS],
  [ACCOUNT_TYPE.ROTH]:            [BALANCE, CONTRIBUTION_BASIS],
  [ACCOUNT_TYPE.TRADITIONAL_IRA]: [BALANCE, CONTRIBUTION_BASIS],
  [ACCOUNT_TYPE.FOUR_OH_ONE_K]:   [BALANCE, CONTRIBUTION_BASIS],
  [ACCOUNT_TYPE.SUPER]:           [BALANCE, CONTRIBUTION_BASIS, TAX_FREE_COMPONENT, DRAW_START_DATE, PENSION_SHARE],
  // Liability / linked-cash accounts (design 54) expose their balance too. The
  // loan's own interestRate is its *loan* rate (design 54), not an earnings rate,
  // so it stays out of this earnings-rate template.
  [ACCOUNT_TYPE.LOAN]:            [BALANCE],
  [ACCOUNT_TYPE.OFFSET]:          [BALANCE],
};

export const PERSON_PARAM_TEMPLATE = [
  { field: 'monthlyWage',   label: 'Monthly Wage',    type: 'Number', mc: true,  opt: true,
    description: 'Gross monthly employment wage for this person, before tax, in their native currency.' },
  // opt: false. The optimizer has had a Date variable since design 117 phase 1, but when a
  // person stops work moves with design 116's employment spells; it is flagged there.
  { field: 'retirementDate', label: 'Retirement Date', type: 'Date',  mc: false, opt: false,
    description: 'Date this person stops earning wages (their last working month).' },
  // The 401(k)→IRA rollover (design 117 D9). It was three scenario params shared by every
  // owner, each blank part filled from that owner's retirement date — so one setting meant
  // a different day per person. Per person, it is one date. Swept by Opt, as its year was.
  // Social Security claim age (design 118 D1/D5): whole years, so the optimizer and the
  // decision graph see nine values. Blank claims at full retirement age, which the
  // option list does not name, so the row is offered while blank (`sweepUnset`).
  { field: 'ssClaimAge', label: 'SS Claim Age', type: 'Enum', options: SS_CLAIM_AGES,
    mc: false, opt: true, nullable: true, sweepUnset: true,
    description: 'Age this person claims Social Security, in whole years from 62 to 70. '
      + 'Blank claims at full retirement age (67 for anyone born from 2 Jan 1960). An '
      + 'earlier claim is reduced for life, about 30% at 62 for a full retirement age of '
      + '67; each year of delay past it adds 8%, to 124% at 70.' },
  { field: 'k401ToIraConversionDate', label: '401(k)→IRA Rollover Date', type: 'Date',
    mc: false, opt: true, nullable: true,
    description: 'The day this person\'s 401(k) rolls into their first IRA. Blank means on '
      + 'the day they stop work. A date before that is moved to it: a 401(k) cannot be '
      + 'rolled over while still employed by its sponsor.' },

  // ── Payroll elections (design 95 §7.1, phase 1) ────────────────────────────
  // Every one is nullable, and the null is meaningful: EMPTY inherits the
  // household default from the retirement toolset, while an explicit 0 elects
  // nothing. Setting one of these to 0 is how a person opts out of a household
  // rate — clearing it back to empty puts them back on the household default.
  { field: 'k401DeferralPct', label: '401(k) Deferral', type: 'Number',
    mc: false, opt: true, nullable: true,
    description: 'This person\'s 401(k) deferral as a fraction of annual pay (0.10 = 10%). Pre-tax: it reduces income tax but NOT FICA (\u00a73121(a) has no \u00a7402(g) exclusion). Empty inherits the household rate; 0 means they defer nothing.' },
  // Employer-set terms (match, non-elective, Super Guarantee) are not household
  // choices: neither flag (design 98 W2).
  { field: 'k401EmployerMatchPct', label: '401(k) Employer Match', type: 'Number',
    mc: false, opt: false, nullable: true,
    description: 'Employer match on this person\'s plan, read as a 100% match on the first N% of pay. Employer-funded: never debits household cash and is not their deduction. Superseded for this person by a match formula (tiers), if one is set. Empty inherits the household rate.' },
  { field: 'k401NonElectivePct', label: '401(k) Non-Elective', type: 'Number',
    mc: false, opt: false, nullable: true,
    description: 'Employer contribution for this person as a fraction of annual pay that does not depend on them deferring anything (profit-sharing / safe-harbor non-elective). Not a match. Empty inherits the household rate.' },
  // `k401MatchTiers` is deliberately NOT in this template: it is structured data
  // ([{matchRate, uptoPctOfComp}]) and the record-param editor renders scalars. Set
  // it on the Person record directly, or use the household-level match formula.
  { field: 'k401AnnualCap', label: '401(k) Annual Cap', type: 'Number',
    mc: false, opt: false, nullable: true,
    description: 'Annual dollar cap applied to this person\'s deferral and match separately. Empty inherits the household cap. A scenario assumption, not a statutory limit: \u00a7402(g), \u00a7414(v), \u00a7415(c) and \u00a7401(a)(17) apply on top of it and are never disabled by leaving it blank — see design 95 phase 3.' },
  { field: 'iraAnnualContribution', label: 'IRA Annual Contribution', type: 'Number',
    mc: false, opt: true, nullable: true,
    description: 'Deductible Traditional IRA contribution per year for this person, paid in twelfths. Empty inherits the household amount.' },
  { field: 'rothAnnualContribution', label: 'Roth Annual Contribution', type: 'Number',
    mc: false, opt: true, nullable: true,
    description: 'After-tax Roth contribution per year for this person, paid in twelfths. Empty inherits the household amount. No income phase-out is modelled.' },
  { field: 'superGuaranteePct', label: 'Super Guarantee Rate', type: 'Number',
    mc: false, opt: false, nullable: true,
    description: 'Employer Superannuation Guarantee for this person as a fraction of annual pay (0.12 = 12%). Employer-funded and on top of salary, computed on PRE-sacrifice pay (SGAA s10A(1)(h)) and truncated at the s10A(5) maximum contributions base. Empty inherits the household rate.' },
  { field: 'superAnnualCap', label: 'Super Annual Cap', type: 'Number',
    mc: false, opt: false, nullable: true,
    description: 'A scenario cap on this person\'s EMPLOYER SG alone, measured against their own SG for the financial year. The Div 291 concessional cap applies separately and is never disabled by leaving this blank. Empty inherits the household cap.' },
];

/**
 * Design 116 phase 4 — the sweepable fields of a `job` record (`job.<id>.<field>`).
 *
 * The DATES follow design 116 Q2: one variable per fact. A start is a lever whenever it is
 * set, and owns a boundary it shares with the previous job's end; an end is a lever only
 * when no job starts on it. The generator drops the rest, and gives each date row the reach
 * that keeps it from meeting a neighbour (`jobDateLevers`). Optimizer only: a career move is
 * a decision, not an uncertainty (`mc: false`). The employer terms are absent for the reason
 * they are on the Person template (design 98 W2): they are set by an employer.
 */
export const JOB_PARAM_TEMPLATE = [
  { field: 'monthlyWage', label: 'Monthly Wage', type: 'Number', mc: true, opt: true,
    description: 'Gross monthly pay for this job in today\'s money, before tax, in the job\'s '
      + 'own currency. Each year it rises with that currency\'s inflation, plus this job\'s '
      + 'real growth.' },
  // An ADDITIVE rate centred on 0 for most jobs, so the kind is named: inferred, a 0 center
  // is still a rate, but a multiplicative sweep of 0 would be a dead axis.
  { field: 'realGrowth', label: 'Real Wage Growth', type: 'Number', mc: 'rate', opt: 'rate',
    description: 'Yearly raise above inflation for this job, compounding on each anniversary '
      + 'of its start (0.02 = 2% a year). 0 keeps the job level with inflation.' },
  { field: 'startDate', label: 'Start Date', type: 'Date', mc: false, opt: true,
    description: 'The first day of this job. Blank means it runs from the start of the plan. '
      + 'When the previous job ends on this day, moving it moves that end too.' },
  { field: 'endDate', label: 'End Date', type: 'Date', mc: false, opt: true,
    description: 'The day this job stops, not worked. Blank means it never ends, which for '
      + 'the last job means working until death.' },
];

/**
 * Design 143 — a residency move's lever, `move.<id>.date`. Filed in Cross Border beside the
 * legacy Move Date. Any day since phase 1b (part-year residency). The generator adds
 * `dateReach`, so a sweep never reorders two moves.
 */
export const RESIDENCY_MOVE_PARAM_TEMPLATE = [
  { field: 'date', label: 'Move Date', type: 'Date', mc: true, opt: true, group: 'Cross Border',
    description: 'The first day the household lives in the new country. Any day: a move '
      + 'inside an AU income year makes it a part-year residency year. A sweep keeps each move '
      + 'at least a year from its neighbours.' },
];

/** The `JOB_PARAM_TEMPLATE` fields that are dates. */
export const JOB_DATE_PARAM_FIELDS = new Set(['startDate', 'endDate']);

export const REAL_PROPERTY_PARAM_TEMPLATE = [
  { field: 'value',            label: 'Value',            type: 'Number', mc: true,  opt: false,
    description: 'Current market value of this property.' },
  { field: 'appreciationRate', label: 'Appreciation Rate', type: 'Number', mc: true, opt: false,
    description: 'Annual appreciation rate for this property, as a fraction (0.04 = 4%).' },
  { field: 'plannedSaleDate',  label: 'Planned Sale Date', type: 'Date', mc: true, opt: true, nullable: true,
    sweepUnset: true,
    description: 'The day this property is sold. Leave blank for no planned sale.' },
  // Rental income (design 48). Gated on `rentalEnabled`: with the switch off neither
  // field is read, and a lever that moves nothing is worse than no lever. Rent is an
  // `amount` for the BALANCE reason (a $0 rent would otherwise infer as a rate); the
  // loader rounds it to whole units and the rental month clamps occupancy to [0, 1],
  // since a rate-kind sweep centred on 0.95 draws either side of 1.
  { field: 'monthlyRent', label: 'Monthly Rent', type: 'Number', mc: 'amount', opt: 'amount',
    appliesTo: (p) => p?.rentalEnabled === true,
    description: 'Gross rent at full occupancy, in the property\'s currency, in today\'s ' +
      'money. It inflates over the run; what is actually received is this multiplied by ' +
      'the occupancy rate.' },
  { field: 'occupancyRate', label: 'Occupancy', type: 'Number', mc: 'rate', opt: 'rate',
    appliesTo: (p) => p?.rentalEnabled === true,
    description: 'The fraction of gross rent actually realised, covering vacancy, arrears ' +
      'and turnover. A long-term let is around 0.95; a short-term let is far lower, near ' +
      '0.55, which is the honest cost of the higher headline rent.' },
  // The move-in date (`mainResidenceFrom`, design 83 G7), swept as a Date (design 117
  // phase 6) and filed in Cross Border beside moveDate. Sweep it against the sale date:
  // the AU s118-185 exemption is a smooth day count, but the US §121 2-of-5 use test is a
  // cliff at 730 days, and a 1-month Opt step can land either side of it. Blank (no
  // move-in date) harvests no lever — there is no centre to sweep around.
  { field: 'mainResidenceFrom', label: 'Main Residence From', type: 'Date', mc: true, opt: true,
    nullable: true, group: 'Cross Border',
    description: 'When this dwelling first became the main residence. Australia exempts only ' +
      'the fraction of ownership days it actually was one, so moving into a long-rented house ' +
      'late buys a small fraction of the exemption and not the whole of it. Blank when it has none.' },
  // Primary-residence flag (design 55 §4). Boolean, never an MC/Opt target. Drives the
  // capital-gains exclusion at sale — US IRC §121 ($250k Single / $500k MFJ) and, for a
  // foreign dwelling of an AU resident, the AU main-residence absence rule. Exposing it
  // as a linked param lets a scenario flip primary status over time (e.g. model moving
  // residences) via the standard param cascade.
  { field: 'isPrimaryResidence', label: 'Primary Residence', type: 'Boolean', mc: false, opt: false,
    description: 'When on, this is the owner\'s primary residence and qualifies for the ' +
      'capital-gains exclusion at sale (US IRC §121; AU main-residence rules). Turn off for ' +
      'an investment or second home, whose full gain is taxable.' },
];

// A collectible's optional planned sale date — parallels REAL_PROPERTY_PARAM_TEMPLATE.
// A set date liquidates the collectible to cash; blank leaves it held (it still
// appreciates + counts toward net worth). This is also the sale-date knob for an
// inherited collectible, which is now a first-class collectible record (design 63
// §14 — the bequest-specific `saleAsset.` template is retired in favor of this).
export const COLLECTIBLE_PARAM_TEMPLATE    = [
  { field: 'plannedSaleDate',  label: 'Planned Sale Date', type: 'Date', mc: true, opt: true, nullable: true,
    sweepUnset: true,
    description: 'The day this collectible is sold (proceeds → cash). Leave blank for no planned sale.' },
];
// A company stake's liquidity event (design 117 phase 2). It replaced the static
// `companySaleYear`, which could name only the reference plan's `companyEquityAccount`.
// Not swept, as the static key was not: when a private stake exits is rarely the
// household's choice.
export const COMPANY_EQUITY_PARAM_TEMPLATE = [
  { field: 'plannedSaleDate',  label: 'Planned Sale Date', type: 'Date', mc: false, opt: false, nullable: true,
    description: 'The day of the liquidity event. Leave blank for no planned sale: the stake '
      + 'then appreciates forever and counts only toward net worth.' },
];

// ── Inheritance (design 63 §12.3) ────────────────────────────────────────────
// Per-record params derived from Bequest records + their inherited retirement
// assets, so the inheritance param surface exists only when an inheritance does
// and each knob carries a `node` (linked, design 32) — parallel to accounts.

// Per Bequest: the activation date (a year with a hidden month/day until design 117).
// Blank ⇒ inert (no INHERIT event, no seed).
export const BEQUEST_PARAM_TEMPLATE = [
  { field: 'inheritanceDate', label: 'Inheritance Date', type: 'Date', mc: false, opt: false, nullable: true,
    description: 'The day this bequest is inherited. Leave blank to keep it inert — the ' +
      'inherited assets stay invisible (no net-worth, no drawdown) until a date is set.' },
];

// Per inherited retirement account (IRA / 401(k) / Roth): the SECURE 10-year
// drawdown strategy + its tuning (design 63 §6.2). Blank fields fall back to the
// handler defaults (bracketFill / $100k / year 0), mirroring the per-account
// "blank = use the default" rate convention above.
export const INHERITED_RA_PARAM_TEMPLATE = [
  { field: 'distributionMode', label: 'RA Distribution Strategy', type: 'Enum',
    options: ['equal', 'lump', 'maxDefer', 'bracketFill', 'weights'],
    mc: false, opt: false, nullable: true,
    description: 'SECURE 10-year drawdown strategy for this inherited retirement account. ' +
      'Blank = bracketFill (fill ordinary income to the ceiling, spill the rest to year 9).' },
  { field: 'fillCeiling', label: 'RA Fill Ceiling (real USD)', type: 'Number', mc: false, opt: true, nullable: true,
    description: 'bracketFill ordinary-income ceiling in REAL base-year USD (the reducer inflates ' +
      'it to nominal). Blank = the $100k default. The primary optimized scalar.' },
  { field: 'lumpYear', label: 'RA Lump Year', type: 'Number', mc: false, opt: true, nullable: true,
    description: 'lump strategy: the window year (0–9) the whole account is distributed in. Blank = year 0.' },
];

// NOTE (design 63 §14): the former INHERITED_SALE_PARAM_TEMPLATE / `saleAsset.`
// prefix is retired. Inherited real property / collectible are now first-class
// service records, so their sale-date knob is the standard REAL_PROPERTY /
// COLLECTIBLE `plannedSaleDate` param above — one source, shared with owned assets.

/**
 * Design 134 §5.1 / §6 — the sweepable fields of the farm records, one template per
 * `cfg.farm` table, generated as `farm.<kind>.<id>.<field>` (`kind` is the key below).
 *
 * Only a field a mechanic reads is here, for the dead-axis reason on the job template: a
 * contract's bushels and price are fixed by the contract (Q8b), so a contract has no row, and
 * the share contracted is a phase 2 lever over the crop rather than a field of one contract.
 * `mc` marks what design 134 §6 says varies; `opt` what it lists as an optimizer lever.
 */
export const FARM_PARAM_TEMPLATES = {
  field: [
    { field: 'rentPerAcre', label: 'Cash Rent per Acre', type: 'Number', mc: true, opt: false,
      appliesTo: r => r.tenure === 'CASH_RENT',
      description: 'Cash rent for this field in dollars per RENTED acre, paid in the spring and '
        + 'fall installments of the season calendar.' },
    { field: 'propertyTax', label: 'Property Tax', type: 'Number', mc: false, opt: false,
      appliesTo: r => (r.propertyTax ?? 0) > 0,
      description: 'This field\'s property tax for the year as billed, net of the credits on '
        + 'the statement, paid in two halves.' },
  ],
  product: [
    { field: 'unitPrice', label: 'Unit Price', type: 'Number', mc: true, opt: false,
      description: 'List price of one unit of this product before its discount. Every crop '
        + 'plan that prescribes it moves with it.' },
    { field: 'discountPct', label: 'Discount', type: 'Number', mc: false, opt: false,
      description: 'The discount taken off the unit price, as a fraction (0.08 = 8%).' },
  ],
  operation: [
    { field: 'customRatePerAcre', label: 'Custom Rate per Acre', type: 'Number', mc: true, opt: false,
      description: 'The custom-hire rate per acre per pass for this field operation. A costing '
        + 'rate for the operator\'s own machines: charged to each crop plan, never paid.' },
  ],
  season: [
    // Design 134 §13.3 — the farm-wide yield factor every field shares. Its spread is set by
    // FarmMcConfig, not the harvest; it is 0 (the plan) unless a run draws it.
    { field: 'yieldShock', label: 'Farm-wide Yield Shock', type: 'Number', mc: true, opt: false,
      blankValue: 0,
      description: 'The season\'s farm-wide yield deviation, as a fraction of expected yield '
        + '(−0.2 = every field 20% short). 0 harvests the plan.' },
    { field: 'irrigatedYieldShock', label: 'Irrigated Yield Shock', type: 'Number', mc: true, opt: false,
      blankValue: 0, appliesTo: r => r._hasIrrigated === true,
      description: 'The yield deviation every irrigated field shares and dry fields do not, as '
        + 'a fraction of expected yield (heat, pumping limits). 0 harvests the plan.' },
    { field: 'irrigatedYieldBeta', label: 'Irrigated Yield Beta', type: 'Number', mc: false, opt: false,
      blankValue: FARM_CALIBRATION.irrigatedYieldBeta, appliesTo: r => r._hasIrrigated === true,
      description: 'How much of the farm-wide yield shock an irrigated field takes: 1 the '
        + 'whole shock, 0 none of it. Dry fields always take all of it. Blank is the NASS '
        + 'calibration (design 134 §13.8).' },
    // Design 134 §17.8 — the machine labor wage. Only where an operation's hours are priced
    // (an acres per hour and a crew), else nothing reads it.
    { field: 'laborPerHour', label: 'Machine Labor Wage', type: 'Number', mc: true, opt: false,
      blankValue: 0, appliesTo: r => r._hasComputedLabor === true,
      description: 'The hourly wage of whoever runs the operator\'s own machines, in dollars. '
        + 'Each operation\'s hours (acres ÷ acres per hour × crew) are paid at it. 0 computes '
        + 'no machine labor.' },
    // Design 134 §13.6 — one lever per cost family. A product category's multiplier exists only
    // where the farm buys that category (the generator lists the categories on the season row).
    ...Object.entries(SEASON_MULTIPLIERS).map(([field, covers]) => ({
      field, label: _multiplierLabel(field), type: 'Number', mc: true, opt: false, blankValue: 1,
      ...(field === 'interestMultiplier' ? { appliesTo: r => r._hasVariableRate === true } : {}),
      ...(field === 'fuelMultiplier' ? { appliesTo: r => r._hasComputedFuel === true } : {}),
      description: `Multiplies ${covers} this season (1 = as authored, 1.2 = 20% more).`,
    })),
    ...Object.entries(PRODUCT_CATEGORIES).map(([cat, { label }]) => ({
      field: categoryMultiplierField(cat), label: `${label} Price Multiplier`, type: 'Number',
      mc: true, opt: false, blankValue: 1,
      appliesTo: r => (r._productCategories ?? []).includes(cat),
      description: `Multiplies the price of every ${label.toLowerCase()} product this season `
        + '(1 = as authored, 1.3 = 30% dearer).',
    })),
  ],
  plan: [
    // The PLAN yield, which the breakevens and the contracted share are measured against
    // (design 134 §5.4). Not an MC row: a short crop is a yield shock, below (§13.3).
    { field: 'expectedYield', label: 'Expected Yield', type: 'Number', mc: false, opt: false,
      description: 'Expected yield of this crop plan in bushels (or tons) per planted acre.' },
    { field: 'yieldShock', label: 'Yield Shock', type: 'Number', mc: true, opt: false,
      blankValue: 0,
      description: 'This field\'s own yield deviation this season, as a fraction of expected '
        + 'yield, on top of the farm-wide shock. 0 harvests the plan.' },
    { field: 'insurancePremiumPerAcre', label: 'Insurance Premium per Acre', type: 'Number', mc: false, opt: false,
      appliesTo: r => (r.insurancePremiumPerAcre ?? 0) > 0,
      description: 'The farmer-paid crop insurance premium per planted acre.' },
    { field: 'irrigationElectricity', label: 'Irrigation Electricity', type: 'Number', mc: true, opt: false,
      appliesTo: r => (r.irrigationElectricity ?? 0) > 0,
      description: 'This crop plan\'s metered irrigation electricity for the season, in dollars.' },
    // Design 134 §15.2 — the insurer's number, not the plan's. Only on a plan that has one.
    { field: 'aphYield', label: 'Approved (APH) Yield', type: 'Number', mc: false, opt: false,
      appliesTo: r => r.aphYield != null,
      description: 'The approved yield on this field\'s crop insurance, in bushels per acre: the '
        + 'yield history the guarantee is built on. Blank uses the expected yield.' },
  ],
  arcBase: [
    { field: 'baseAcres', label: 'Base Acres', type: 'Number', mc: false, opt: false,
      description: 'The FSA farm\'s base acres of this crop, on which ARC-County pays (85% of '
        + 'them are payment acres), whatever is planted.' },
  ],
  arcCounty: [
    // Design 134 §15.3 — the county's EXPECTED yield; a season's yield shocks move it.
    { field: 'expectedYield', label: 'Expected County Yield', type: 'Number', mc: false, opt: false,
      description: 'The county yield expected this season for this crop and practice, in bushels '
        + 'per planted acre. Blank uses the benchmark yield.' },
  ],
  insurance: [
    // Design 134 §15.2 — the coverage choice is the operator's, so an optimizer lever.
    { field: 'coverageLevel', label: 'Coverage Level', type: 'Number', mc: false, opt: true,
      description: 'The share of the approved yield this policy insures, from 0.5 to 0.85 in '
        + 'steps of 0.05. A higher level pays sooner and costs more premium.' },
  ],
  machinery: [
    { field: 'amount', label: 'Machinery Cost', type: 'Number', mc: true, opt: false,
      description: 'The operator\'s real machinery cost for the year in dollars: ownership, '
        + 'repairs, fuel and any machine bought this year at its full price.' },
  ],
  overhead: [
    { field: 'amount', label: 'Amount', type: 'Number', mc: false, opt: false,
      description: 'This overhead pool\'s amount for the year, allocated to its operator\'s '
        + 'crop plans by its basis.' },
  ],
  contract: [
    // Q18 — the share of the expected crop contracted, only on a contract sized that way.
    { field: 'shareOfExpected', label: 'Share of Expected Crop', type: 'Number', mc: true, opt: true,
      appliesTo: r => r.shareOfExpected != null,
      description: 'This contract\'s bushels as a share of the operator\'s expected crop of it '
        + '(0.4 = 40%). Fixed at plan time: a short crop leaves a shortfall to settle.' },
  ],
  price: [
    // The EXPECTED path (design 134 §13.5). Not an MC row: drawing each row on its own moves a
    // crop's harvest and winter prices independently. A run moves the path through `shock`.
    { field: 'price', label: 'Cash Price', type: 'Number', mc: false, opt: false,
      description: 'The local cash price per bushel from this date until the next price row '
        + 'for the same crop.' },
    { field: 'shock', label: 'Price Shock', type: 'Number', mc: true, opt: false,
      blankValue: 0,
      description: 'The standard-normal draw that moves the crop\'s price path over the interval '
        + 'ending at this row, scaled by the season\'s price volatility. 0 keeps the table.' },
  ],
  storage: [
    { field: 'costPerBuMonth', label: 'Storage per Bushel-Month', type: 'Number', mc: true, opt: false,
      description: 'The cost of holding one bushel of this crop for one month.' },
  ],
  sale: [
    { field: 'share', label: 'Share of Unpriced', type: 'Number', mc: false, opt: true,
      description: 'The share of the crop not under contract that this planned sale sells.' },
    { field: 'price', label: 'Sale Price', type: 'Number', mc: true, opt: false,
      appliesTo: r => r.price != null,
      description: 'The price per bushel this sale gets. Blank uses the cash price on the sale date.' },
  ],
  otherIncome: [
    { field: 'amount', label: 'Amount', type: 'Number', mc: false, opt: false,
      description: 'The amount of this payment in dollars.' },
  ],
  carryOut: [
    { field: 'amount', label: 'Prepay Amount', type: 'Number', mc: false, opt: true,
      description: 'Next season\'s inputs prepaid this December, in dollars. §464(d) defers '
        + 'any part above half the year\'s other farm expenses.' },
  ],
};

/** `FARM_PARAM_TEMPLATES` kind → its `cfg.farm` table. */
export const FARM_PARAM_TABLES = {
  season: 'seasons', contract: 'contracts', field: 'fields', product: 'products', operation: 'operations', plan: 'cropPlans',
  machinery: 'machinery', overhead: 'overhead', price: 'prices', storage: 'storage',
  sale: 'sales', otherIncome: 'otherIncome', carryOut: 'carryOut', insurance: 'insurance',
  arcBase: 'arcBase', arcCounty: 'arcCounties',
};

/** `customRateMultiplier` → `Custom Rate Multiplier`. */
function _multiplierLabel(field) {
  return field.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
}
