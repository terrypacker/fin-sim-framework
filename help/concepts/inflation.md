---
id: inflation
kind: concept
title: Inflation
panels: [chart, mc-config]
params: [inflationRate, auInflationRate, auCpiRate, inflationStochastic, inflationModel, inflationPathVolUs, inflationPathVolAu, inflationReversionSpeedUs, inflationReversionSpeedAu, inflationPathCorrelation, inflationPathFloor, inflationLowerBoundUs, inflationLowerBoundAu, inflationGlobalShare, inflationGlobalReversionSpeed, inflationGlobalShareJoint, mcInflationPath, mcInflationModel]
design: [103-stochastic-inflation-and-joint-history.md, 125-tips-expected-inflation.md, 141-starting-conditions.md, 154-price-step-credits-time-elapsed.md]
stamps:
  param:inflationRate: 5ec06a
  param:auInflationRate: a5b483
  param:auCpiRate: f8fbcf
  param:inflationStochastic: 8a1787
  param:inflationModel: 20d6fe
  param:inflationPathVolUs: 22355b
  param:inflationPathVolAu: 3cf994
  param:inflationReversionSpeedUs: dcbc27
  param:inflationReversionSpeedAu: 997a54
  param:inflationPathCorrelation: e5448f
  param:inflationPathFloor: 935f7b
  param:inflationLowerBoundUs: 6770c7
  param:inflationLowerBoundAu: 94331f
  param:inflationGlobalShare: f2c286
  param:inflationGlobalReversionSpeed: 6772d8
  param:inflationGlobalShareJoint: 8ac4a0
  param:mcInflationPath: d1d79d
  param:mcInflationModel: 030215
  panel:chart: db45f8
  panel:mc-config: ad4956
---

Two anchors — one per country — and, optionally, a path that wanders around them.

Each anchor is where inflation settles, not where it is today. By default a plan starts at
today's inflation and fades toward the anchor (see Starting Conditions), and the anchors are
the forecasters' long-run figures, not a round 3%.

Inflation reaches almost everything: spending grows by it, tax brackets index to it,
policy rates respond to it, and real returns are defined against it. That breadth is
why a fixed anchor flatters a plan. A long retirement's real risk is not that prices
rise at a steady rate you guessed slightly wrong; it is a *decade* of high inflation
landing at the wrong moment, and only a path produces that.

Turning the path on gives each country a year-by-year walk with post-war
persistence, so a high year tends to be followed by another — which is exactly the
property that makes a bad decade possible.

Three things about the shape are worth knowing before reading a result:

- **It is asymmetric.** Inflation is modelled as a floor plus a skewed distance above
  it, so it spikes upward and only drifts down. Symmetric noise around an anchor
  would understate the risk that actually matters.
- **The two countries are linked**, both directly and through a slow global cycle.
  History has them high together in the 1970s and low together since — an
  uncorrelated pair would give a cross-border plan diversification it does not have.
- **Its persistence is also the plan's forecast.** A TIPS ladder's expected inflation
  fades at the same speeds and shares, so those settings matter even with the path off.
- **The clamp is a backstop**, not the shape. The path approaches its lower bound and
  rarely reaches the hard floor; the floor exists so that shocks and regimes applied
  afterwards cannot drive it somewhere absurd.

**Prices step once a year**, on 1 January in the US and 1 July in Australia. Each step
credits the time since the last one, at the inflation that ran over it. So a plan that
starts in October moves prices by about two months in January, not a year. Brackets,
contribution limits and Social Security still take a whole year's rise.

The AU capital-gains indexation rate tracks AU inflation unless you set it, since it
is a tax rule rather than a separate forecast.
