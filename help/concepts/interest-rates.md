---
id: interest-rates
kind: concept
title: Interest Rates and the Yield Curve
panels: [chart, holdings]
params: [usPrimeRate, auPrimeRate, primeRateModel, primeSchedule, primeInflationResponseUs, primeInflationResponseAu, primeInflationSmoothingUs, primeInflationSmoothingAu, primeFloorUs, primeFloorAu, primePolicyNoiseUs, primePolicyNoiseAu, mcPrimeRateModel, usYieldCurveShape, auYieldCurveShape, yieldCurveSchedule, yieldCurveStochastic, yieldCurveVol, yieldCurveReversionSpeed, usSavingsInterestRate, auSavingsInterestRate, fixedIncomeInterestRate, auFixedIncomeInterestRate]
design: [56-prime-relative-rates.md, 67-bond-yield-curve.md]
stamps:
  param:usPrimeRate: e3aac5
  param:auPrimeRate: 3a01b9
  param:primeRateModel: 9b66da
  param:primeSchedule: 3fb735
  param:primeInflationResponseUs: 5b642e
  param:primeInflationResponseAu: 06418f
  param:primeInflationSmoothingUs: 85daaa
  param:primeInflationSmoothingAu: 6f658a
  param:primeFloorUs: 160578
  param:primeFloorAu: c201cc
  param:primePolicyNoiseUs: aea152
  param:primePolicyNoiseAu: a631cb
  param:mcPrimeRateModel: e04a0a
  param:usYieldCurveShape: a0687b
  param:auYieldCurveShape: ee0262
  param:yieldCurveSchedule: 5ee5f6
  param:yieldCurveStochastic: e56522
  param:yieldCurveVol: 598f5a
  param:yieldCurveReversionSpeed: 0c9daf
  param:usSavingsInterestRate: 207bf7
  param:auSavingsInterestRate: 513d33
  param:fixedIncomeInterestRate: 4a59bb
  param:auFixedIncomeInterestRate: ae422c
  panel:chart: db45f8
  panel:holdings: 962055
---

Two layers that are easy to confuse: the **policy rate** each central bank sets, and
the **term structure** that prices bonds of different maturities.

**The policy rate** drives borrowing costs — mortgages, offset accounts, anything
quoted relative to prime. It can be held flat, stepped through a hand-authored path
year by year, or made to follow inflation. The last of those is the interesting one,
because it closes a loop: inflation rises, policy responds, mortgage costs rise, and
the plan feels the second effect as well as the first. A fixed rate silently assumes
a central bank that ignores the inflation you just modelled.

Not every loan follows it. Each loan has a **rate type**: a variable loan pays prime
plus its margin and moves with every policy step; a loan fixed for its whole term —
the usual US 15- or 30-year mortgage — ignores policy entirely; and a fixed period —
the usual Australian three-to-five-year fix, or a US adjustable-rate mortgage — holds
its rate until a stated year and then reverts to a variable margin over prime. So
in a plan where inflation drives policy, a fixed-rate borrower is protected and a
variable one is not, which is the real difference between the two products.

The response is a long-run relationship with smoothing, not an instant one: a
sustained move in inflation eventually moves policy by a multiple of it, arriving
gradually. A floor exists because policy rates stop near zero rather than going
wherever arithmetic sends them. Optional policy noise adds the part of central-bank
behaviour that inflation does not explain; at zero the rate is a pure function of the
inflation path, which is cleaner for an A/B and less realistic.

**The term structure** is a set of spreads over the fixed-income level, interpolated
across tenors. Authored as a shape it is static; scheduled, it steps year by year;
made stochastic, the whole level wanders with mean reversion, which is what gives
bonds genuine year-to-year rate risk rather than a smooth accrual.

Both layers can start away from their long-run level: see Starting Conditions.

Savings and fixed-income rates are the simple case: flat account-level yields that do
not participate in either layer.
