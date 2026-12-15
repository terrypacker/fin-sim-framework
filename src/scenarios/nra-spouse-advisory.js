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
 * Design 146 phase 3 — a load-time note for a US citizen married to someone who is not one,
 * filing without the §6013(g) election: what the US return will hold, the choice that
 * changes it, and what the model leaves out (§8 Q4, Q5).
 */
import { usNraSpouseRecord } from '../finance/tax/us/us-filing-status.js';

/**
 * @param {object} cfg - a scenario config (persons, accounts, parameters)
 * @returns {string[]} zero or one message
 */
export function nraSpouseWarnings(cfg) {
  const persons = cfg?.persons ?? [];
  const election = cfg?.parameters?.usNraSpouseElection;
  if (cfg?.parameters?.usFilingSingle === true) return [];
  const record = usNraSpouseRecord(persons, election, {});
  if (record == null) return [];
  const name = (id) => { const p = persons.find(q => q?.id === id); return p?.name || id; };
  const citizen = name(record.citizenKey);
  const spouse  = name(record.personKey);
  const unowned = (cfg?.accounts ?? [])
    .filter(a => a?.ownerId == null && !(a?.owners?.length > 0))
    .map(a => `"${a.name ?? a.stateKey ?? a.id}"`);
  return [`${spouse} is not a US citizen and ${citizen} is, and Non-Citizen Spouse Election is `
    + `NONE. In each year the household lives outside the US, ${citizen} files married filing `
    + `separately (head of household with a qualifying dependent), and ${spouse}'s income and `
    + 'Australian tax are kept off the US return. '
    + (unowned.length > 0
      ? `Accounts with no owner count as joint, so half of their income is on ${citizen}'s return: `
        + `${unowned.join(', ')}. `
      : '')
    + `${spouse}'s own US-source income, which would go on a nonresident return, is not taxed `
    + 'by the model. Set the election to ELECT to file jointly instead (design 146).'];
}
