/**
 * Issue #780 phase 1 — the PFIC advisory.
 *
 * An Australian-domiciled ETF or managed fund held by a US citizen is a passive foreign
 * investment company: a foreign corporation (Reg. §301.7701-3(b)(2)(i)(B)) whose income is
 * passive (§1297(a), §954(c)). The US taxes its gain as ordinary income, either yearly under a
 * §1296 mark-to-market election or at sale as an excess distribution under §1291 (top rate plus
 * an interest charge). The model taxes every AU brokerage lot like any other capital asset, at
 * US capital-gain rates (design 115 §13.2), so a plan where a US citizen holds AU funds
 * understates US tax. Until PFIC treatment is modelled, the loader says so.
 *
 * Direct shares in an Australian company are not PFICs (an operating company fails §1297(a)).
 * Design 150 D10: a security now says which it is (`usTaxVehicle`), and a declared one is
 * taxed as declared, so the advisory names only what is still undeclared: a lot whose
 * security declares no vehicle, or names no security at all. An account with no lots still
 * warns, because what it will buy is not known.
 */
import { ACCOUNT_ROLES } from '../finance/state/account-roles.js';

// Person's own default: a record with no citizen list is a US citizen (person.js).
const isUsCitizen = (p) => (Array.isArray(p?.citizen) ? p.citizen : ['US']).includes('US');

/**
 * One message per (US-citizen owner, AU brokerage account). An account with no ownerId in a
 * one-person plan belongs to that person; in a plan with more people it is joint, and each US
 * citizen among them is named.
 *
 * @param {object} cfg - a scenario config (accounts, persons)
 * @returns {string[]}
 */
export function pficExposureWarnings(cfg) {
  const persons = cfg?.persons ?? [];
  const secs = new Map((Array.isArray(cfg?.securities) ? cfg.securities : Object.values(cfg?.securities ?? {}))
    .filter(s => s?.id != null).map(s => [s.id, s]));
  const out = [];
  for (const a of cfg?.accounts ?? []) {
    if (a?.role !== ACCOUNT_ROLES.AU_STOCK) continue;
    const lots = (a.holdings ?? []).filter(h => h?.allocation !== 'CASH');
    const undeclared = lots.filter(h => secs.get(h.securityId)?.usTaxVehicle == null);
    if (lots.length > 0 && undeclared.length === 0) continue;
    const named = [...new Set(undeclared.map(h => h.securityId).filter(id => id != null))];
    const owners = a.ownerId != null ? persons.filter(p => p?.id === a.ownerId) : persons;
    for (const p of owners.filter(isUsCitizen)) {
      out.push(`Person "${p.name ?? p.id}" is a US citizen and owns the Australian brokerage `
        + `account "${a.name ?? a.stateKey ?? a.id}". If it holds Australian-domiciled funds `
        + '(ETFs or managed funds), the US taxes them as PFICs: gains are ordinary income '
        + '(§1296 mark-to-market each year, or §1291 at sale with an interest charge), filed on '
        + 'Form 8621. The model taxes them at US capital-gain rates, so US tax on them is '
        + 'understated. Direct Australian shares are not affected. Set each security\'s US tax '
        + 'vehicle (PFIC_MTM or DIRECT) to say which it is'
        + (named.length > 0 ? `; undeclared: ${named.join(', ')}` : '')
        + ' (issue #780, design 150).');
    }
  }
  return out;
}
