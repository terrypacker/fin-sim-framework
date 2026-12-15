/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { PRIORITY } from '../../simulation-framework/reducers.js';
import { reduceOnUsReturn } from './us/us-return-share.js';

/**
 * BaseTaxModule — abstract base for country+year tax classification modules.
 *
 * Subclasses implement getReducerFns() returning a Map of actionType → reducer
 * function.  registerReducers() is a default implementation that iterates that
 * map and registers each entry — used for static (single-year) wiring.
 *
 * TaxEngine.registerDynamic() uses getReducerFns() directly to build per-year
 * runtime dispatchers, which is the preferred path for multi-year simulations.
 */
export class BaseTaxModule {
  /** @returns {string}  e.g. 'US' or 'AU' */
  get countryCode() {
    throw new Error(`${this.constructor.name}: countryCode not implemented`);
  }

  /** @returns {number}  e.g. 2025 or 2026 */
  get year() {
    throw new Error(`${this.constructor.name}: year not implemented`);
  }

  /**
   * Returns a Map of actionType → reducer function for this country+year module.
   * Each function has signature: (state, action, date) => newState
   *
   * This is the primary extension point for subclasses.
   *
   * @returns {Map<string, function(object, object, Date): object>}
   */
  getReducerFns() {
    throw new Error(`${this.constructor.name}: getReducerFns() not implemented`);
  }

  /**
   * The reducer for one action type, from a Map built once per module instance (#857).
   * The tax dispatchers call this on every tax action; getReducerFns() builds a new Map of
   * new closures on each call. Caching is safe because the modules hold no state: every
   * handler reads only its arguments and the module's methods.
   *
   * @param {string} actionType
   * @returns {function(object, object, Date): object|undefined}
   */
  reducerFn(actionType) {
    return (this._reducerFns ??= this.getReducerFns()).get(actionType);
  }

  /**
   * Register all Stage-2 (TAX_CALC priority) reducers with the simulation's
   * ReducerPipeline.  Default implementation delegates to getReducerFns().
   * Used for static single-year wiring; prefer TaxEngine.registerDynamic()
   * for multi-year simulations.
   *
   * @param {import('../../simulation-framework/reducers.js').ReducerPipeline} pipeline
   */
  registerReducers(pipeline) {
    for (const [type, fn] of this.getReducerFns()) {
      pipeline.register(type, (state, action, date) => reduceOnUsReturn(fn, state, action, date),
        PRIORITY.TAX_CALC, `${type}@${this.countryCode}${this.year}`);
    }
  }
}
