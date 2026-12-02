/*
 * Copyright (c) 2026 Terry Packer.
 *
 * This file is part of Terry Packer's Work.
 * See www.terrypacker.com for further info.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { SimGraphNode } from "../graph/sim-graph-node.js";
import { MutationTracker } from "./state-utils.js";

/**
 * Where `Reducer.newState` puts the actions a reducer emits while the engine is running
 * it (design 137 §4.1). The engine installs a fresh array around each reducer call and
 * queues whatever lands in it, so emitted actions never travel on the state. Null
 * outside the engine — a test calling `reduce()` directly — and then `newState` puts
 * them on the returned state as `next`, the older convention tests read.
 * @type {Array|null}
 */
let _emitSink = null;

/**
 * Install `sink` as the emitted-action sink and return the one it replaces, so the
 * engine can restore it (a reducer may run a nested simulation). Engine-internal.
 * @param {Array|null} sink
 * @returns {Array|null}
 */
export function swapEmitSink(sink) {
  const prev = _emitSink;
  _emitSink = sink;
  return prev;
}

export class ReducerPipeline {
  constructor() {
    this.map = new Map(); // actionType -> [{priority, fn}]
  }

  register(actionType, fn, priority = 100, name = 'anonymous') {
    if (!this.map.has(actionType)) {
      this.map.set(actionType, []);
    }

    const list = this.map.get(actionType);

    list.push({ fn, priority, name });

    // Keep sorted (lowest runs first)
    list.sort((a, b) => a.priority - b.priority);
  }

  /**
   * Register a Reducer instance, storing a back-reference so it can be found
   * and removed later (e.g. on priority or action-type change).
   */
  registerReducer(actionType, reducer) {
    if (!this.map.has(actionType)) this.map.set(actionType, []);
    const list = this.map.get(actionType);
    list.push({
      fn:      (s, a, d) => reducer.reduce(s, a, d),
      priority: reducer.priority,
      name:     reducer.name,
      reducer               // back-reference for unregisterAllForReducer
    });
    list.sort((a, b) => a.priority - b.priority);
  }

  /**
   * Remove every pipeline entry that was registered from the given Reducer
   * instance. Used before re-registering after a UI-driven property change.
   */
  unregisterAllForReducer(reducer) {
    for (const [actionType, entries] of this.map) {
      const filtered = entries.filter(e => e.reducer !== reducer);
      if (filtered.length < entries.length) {
        if (filtered.length === 0) {
          this.map.delete(actionType);
        } else {
          this.map.set(actionType, filtered);
        }
      }
    }
  }

  get(actionType) {
    return this.map.get(actionType) || [];
  }

  /**
   * Top count of n reducer entries
   * @return {{}}
   */
  getStats(n) {
    return [...this.map]
    .map(([key, value]) => ({type: key, count: value.length}))
    .sort((a, b) => b.count - a.count)
    .splice(0, n);
  }
}

export const PRIORITY = {
  PRE_PROCESS: 10,

  // Core financial mechanics
  CASH_FLOW: 20,
  POSITION_UPDATE: 30,
  COST_BASIS: 40,

  // Tax layer
  TAX_CALC: 60,
  TAX_APPLY: 70,

  // Derived / reporting
  METRICS: 90,
  LOGGING: 100
};

// ─── Base Reducer class ────────────────────────────────────────────────────────

const _NO_IN_PLACE = () => false;

/** The predicate `inPlacePredicateFor` returns for a reducer that does not write in place. */
export const NO_IN_PLACE = _NO_IN_PLACE;

/**
 * The in-place predicate the per-reducer diff uses for `reducer` (design 136 §6.6):
 * the scenario's own predicate when the reducer declares `mutatesInPlace` (or is a
 * plain function, which cannot declare), and "nothing" otherwise. Null stays null —
 * a sim with no predicate copies every object, the two-level snapshot exactly.
 *
 * Shared by the engine, SNAP-3 and `scripts/dev/diff-mutation-tracker.mjs`, so the
 * guards test the rule the engine applies rather than a copy of it.
 *
 * @param {*} reducer - `reducerWrapper.reducer`
 * @param {((value: object, key: string) => boolean)|null} predicate
 * @returns {((value: object, key: string) => boolean)|null}
 */
export function inPlacePredicateFor(reducer, predicate) {
  if (!predicate) return null;
  return (reducer instanceof Reducer && !reducer.constructor.mutatesInPlace) ? _NO_IN_PLACE : predicate;
}

/**
 * Base class for all reducer implementations.
 * Subclasses override reduce(state, action, date) and are registered via
 * registerWith(pipeline, actionType).
 */
export class Reducer extends SimGraphNode {
  static description = 'Abstract base class for all reducers; subclasses implement reduce(state, action, date) and register against an action type.';
  static type        = 'Reducer';
  static category    = 'reducer';

  /**
   * Does this reducer write a top-level state record IN PLACE (`account.balance = …`,
   * `accountService.transaction(…)`, a helper handed the account service)? Design 136
   * §6.6: the per-reducer diff copies the scenario's records before a declared reducer
   * runs, and holds everything by reference before any other one. False by default,
   * because most reducers are copy-on-write and are the high-volume ones.
   *
   * A reducer that writes in place WITHOUT declaring it gets an incomplete journal
   * entry. `SIM_VERIFY_DIFFS=on` (the test scripts) catches that at the reducer, and
   * SNAP-3 and `scripts/dev/diff-mutation-tracker.mjs` check it over whole runs; a
   * reducer that calls `accountService` or a helper given it should declare it.
   * Inherited, so a base class can declare for its subclasses.
   * @type {boolean}
   */
  static mutatesInPlace = false;

  constructor(name = 'anonymous', priority = PRIORITY.LOGGING) {
    super({id: null, kind: 'reducer', layer: 'config', name})
    this.priority = priority;
    this.reducedActionTypes        = [];   // string[] — action types this reducer handles
    this.generatedActionTypes      = [];   // string[] — action types this reducer may emit
    this.generatedActionDefinitions = [];  // ActionDefinition[] — runtime instantiation
  }

  /** @abstract */
  reduce(state, _action, _date) {
    throw new Error(`${this.constructor.name}.reduce() not implemented`);
  }

  /**
   * Write `toAdd` onto the state and emit `next` plus this reducer's generated actions
   * (design 137 §4). The state is the engine's working state and is written IN PLACE:
   * a reducer is a procedure on it, not a function to a new one. Records inside it stay
   * copy-on-write — build a new account object and put it in `toAdd`.
   *
   * Under the engine the emitted actions go to its sink and the state never carries
   * them. Called outside the engine (a test calling `reduce()` directly), they are put
   * on the returned state as `next`.
   *
   * @param {object} currentState - the working state; written and returned
   * @param {object} [toAdd]      - top-level keys to set
   * @param {Array}  [next]       - actions to emit, before the generated ones
   * @returns {object} `currentState`
   */
  newState(currentState, toAdd, next) {
    const state = currentState ?? {};
    if (toAdd) Object.assign(state, toAdd);
    const defs = this.generatedActionDefinitions;
    if (_emitSink) {
      if (next) for (const a of next) _emitSink.push(a);
      for (const def of defs) _emitSink.push(def.instantiate({}));
    } else {
      const nextArray = next ? [...next] : [];
      for (const def of defs) nextArray.push(def.instantiate({}));
      state.next = nextArray;
    }
    return state;
  }

  /**
   * Convenience: register this reducer instance with a ReducerPipeline.
   * Uses registerReducer so a back-reference is stored, enabling
   * unregisterAllForReducer to find and remove this entry later.
   */
  registerWith(pipeline, actionType) {
    pipeline.registerReducer(actionType, this);
    return this;
  }

  /** Always matches constructor.name — can never drift from the actual class. Don't let minification strip this out! */
  get reducerType() { return this.constructor.name; }

  static getDescription() {
    return this.description;
  }

  getDescription() {
    return this.constructor.getDescription();
  }

  toJSON() {
    const d = {
      __type:                     this.constructor.type,
      id:                         this.id,
      name:                       this.name,
      priority:                   this.priority  ?? null,
      fieldName:                  this.fieldName ?? null,
      value:                      this.value     ?? null,
      reducedActionTypes:         [...(this.reducedActionTypes ?? [])],
      generatedActionTypes:       [...(this.generatedActionTypes ?? [])],
      generatedActionDefinitions: (this.generatedActionDefinitions ?? []).map(
        def => ({ type: def.type, config: def.config })
      ),
    };
    if (this.script !== undefined) d.script = this.script;
    return d;
  }

  static fromJSON(d, _ctx) {
    const r = new this(d.name);
    r.id = d.id;
    if (d.priority  != null)    r.priority  = d.priority;
    if (d.fieldName != null)    r.fieldName = d.fieldName;
    if (d.value     != null)    r.value     = d.value;
    if (d.script    !== undefined) r.script  = d.script;
    return r;
  }

}

// ─── Common reducer subclasses ─────────────────────────────────────────────────

/**
 * A no-op reducer that returns state unchanged.
 * Used as a pipeline marker (e.g. RECORD_BALANCE) so that the resulting
 * ActionNode captures the fully-updated stateAfter for that event.
 */
export class NoOpReducer extends Reducer {
  static description = 'Returns state unchanged.';
  static type        = 'NoOpReducer';

  constructor(name = 'No-Op', priority = PRIORITY.LOGGING + 5) {
    super(name, priority);
  }

  reduce(state) {
    return this.newState(state);  //Pickup next actions
  }
}

/**
 * Reducer that is places a field in the state
 */
export class FieldReducer extends Reducer {
  static description = 'Replaces the value at state[fieldName] with the action value or the existing state value.  If no field name it uses the fieldName field value of the action';
  static type        = 'FieldReducer';

  constructor(name = 'Field Reducer', priority, fieldName = null) {
    super(name, priority);
    this.fieldName = fieldName;
  }

  /**
   * Give priority to the action field name
   * @param action
   */
  getReadFieldPath(action) {
    if(action.fieldName == null) {
      return this.fieldName;
    }else {
      return action.fieldName;
    }
  }
  /**
   * Get the path to the field, priority giving to our field name
   * @param action
   */
  getWriteFieldPath(action) {
    if(this.fieldName == null) {
      return action.fieldName;
    }else {
      return this.fieldName;
    }
  }

  getStateValue(state, action) {
    return action.value ? action.value :
        action.fieldName ? this.getValueByPath(state, action.fieldName) : this.getValueByPath(state, this.fieldName);
  }

  getValueByPath(obj, path) {
    return path.split('.').reduce((acc, part) => acc && acc[part], obj);
  }

  /**
   * Set the value at the path and return a new full copy of  obj, for immutable state
   * @param obj
   * @param path
   * @param value
   * @returns {{}}
   */
  setValueByPath(obj, path, value) {
    const parts = Array.isArray(path) ? path : path.split('.');

    const isIndex = (key) => {
      return typeof key === 'number' || String(Number(key)) === key;
    };

    const setRecursive = (current, i) => {
      const key = parts[i];
      const last = i === parts.length - 1;

      // Determine existing value
      const existing = current ?? (isIndex(key) ? [] : {});

      // Clone container (array or object)
      let clone;
      if (Array.isArray(existing)) {
        clone = [...existing];
      } else {
        clone = { ...existing };
      }

      if (last) {
        clone[key] = value;
        return clone;
      }

      const nextKey = parts[i + 1];
      const nextIsIndex = isIndex(nextKey);

      clone[key] = setRecursive(
          existing[key] !== undefined
              ? existing[key]
              : nextIsIndex
                  ? []
                  : {},
          i + 1
      );

      return clone;
    };

    if (MutationTracker.isActive) {
      const pathStr = Array.isArray(path) ? path.join('.') : path;
      const before = this.getValueByPath(obj, pathStr);
      const result = setRecursive(obj, 0);
      MutationTracker.record(pathStr, before, value);
      return result;
    }

    return setRecursive(obj, 0);
  }

  reduce(state, action, date) {
    const newState = this.newState(state);  //Pickup next actions
    return this.setValueByPath(newState, this.getWriteFieldPath(action), this.getStateValue(state, action))
  }

}

/**
 * Put a state field or action value into state.metrics
 */
export class MetricReducer extends FieldReducer {
  static type = 'MetricReducer';

  constructor(name = 'Metric Reducer', priority = PRIORITY.METRICS, fieldName = null) {
    super(name, priority, fieldName);
  }

  /**
   * Get the path to the field, priority giving to our field name
   * @param action
   */
  getWriteFieldPath(action) {
    return `metrics.${super.getWriteFieldPath(action)}`;
  }
}

/**
 * Reducer for RECORD_BALANCE actions: a pure no-op. RECORD_BALANCE is a pipeline-flush
 * marker.
 *
 * It used to copy `state[fieldPath]` into `state.metrics[metricKey]` for the chart.
 * Design 101 W-D10 retired those balance copies:
 *   - they duplicated `<stateKey>.balance`, which is itself chartable and watchable;
 *   - they went stale whenever growth, a shock or a rebalance moved a balance
 *     without a RECORD_BALANCE (29 of the 161 copies in the goldens disagreed with the
 *     account's final balance).
 *
 * The class and its registration stay, so the emit sites and saved scenarios that
 * name it are unchanged.
 */
export class BalanceSnapshotReducer extends FieldReducer {
  static description = 'No-op for RECORD_BALANCE, a pipeline-flush marker. The balance copy it once wrote into state.metrics is retired (design 101 W-D10).';
  static type        = 'BalanceSnapshotReducer';

  constructor(name = 'Balance Snapshot', priority = PRIORITY.METRICS) {
    super(name, priority, null);
  }

  reduce(state) {
    return this.newState(state);
  }
}

export class FieldValueReducer extends FieldReducer {
  static type = 'FieldValueReducer';

  constructor(name = 'Field Value Reducer', priority = PRIORITY.CASH_FLOW, fieldName = null, value = null) {
    super(name, priority, fieldName);
    this.value = value;
  }

  getInitialValue(state, action, defaultValue) {
    if (this.value) {
      return this.value;
    }
    // running total always lives at the write field, not at action.fieldName
    return (this.getValueByPath(state, this.getWriteFieldPath(action))) ?? defaultValue;
  }

  reduce(state, action) {
    const initialValue = this.getInitialValue(state, action, 0);
    const newState = this.newState(state);  //Pickup next actions
    return this.setValueByPath(newState, this.getWriteFieldPath(action), initialValue);
  }

}

/**
 * Append a value to an array field in state[this.fieldName] get the value for the metric by:
 * action.value if defined or state[this.fieldName]
 */
export class ArrayReducer extends FieldValueReducer {
  static description = 'Appends the action value to the array at state[fieldName], initialising the array if absent.';
  static type        = 'ArrayReducer';

  constructor(name = 'Array Reducer', priority = PRIORITY.METRICS,
     fieldName, fieldValue) {
    super(name, priority, fieldName, fieldValue);
  }

  reduce(state, action) {
    const initialValue = this.getInitialValue(state, action, []);
    const value = this.getStateValue(state, action);
    const newList = [...initialValue, value];
    const newState = this.newState(state);  //Pickup next actions
    return this.setValueByPath(newState, this.getWriteFieldPath(action), newList);
  }
}

export class NumericSumReducer extends FieldValueReducer {
  static description = 'Accumulates a running numeric total at state[fieldName] by adding each action value to the existing sum.';
  static type        = 'NumericSumReducer';

  constructor(name = 'Sum Reducer', priority = PRIORITY.METRICS,
      fieldName = null, value = null) {
    super(name, priority, fieldName, value);
  }

  reduce(state, action) {
    const initialValue = this.getInitialValue(state, action, 0);
    const value = this.getStateValue(state, action);
    const newState = this.newState(state);  //Pickup next actions
    return this.setValueByPath(newState, this.getWriteFieldPath(action), initialValue + value);
  }
}

export class MultiplicativeReducer extends FieldValueReducer {
  static description = 'Multiplies the current value at state[fieldName] by the action value, accumulating a compounding product over time.';
  static type        = 'MultiplicativeReducer';

  constructor(name = 'Multiplicative Reducer', priority = PRIORITY.METRICS,
      fieldName = null, value  = null) {
    super(name, priority, fieldName, value);
  }

  reduce(state, action) {
    const initialValue = this.getInitialValue(state, action, 0);
    const value = this.getStateValue(state, action);
    const newState = this.newState(state);  //Pickup next actions
    return this.setValueByPath(newState, this.getWriteFieldPath(action), initialValue * value);
  }
}

/**
 * Applies an AccountService transaction to a named account in state,
 * then returns the updated state.
 *
 * @param {string}         [name]
 * @param {number}         [priority]
 * @param {object}         [opts]
 * @param {AccountService} [opts.accountService] - Service used to apply the transaction
 * @param {string}         [opts.accountKey]     - Key into state, e.g. 'savingsAccount'
 * @param {Function}       [opts.getAmount]      - Maps action → amount (default: a => a.amount)
 */
export class AccountTransactionReducer extends Reducer {
  static description = 'Applies a debit or credit transaction to a named account in state via AccountService, then returns the updated state.';
  static type        = 'AccountTransactionReducer';

  constructor(name = 'Account Transaction', priority = PRIORITY.CASH_FLOW,
      { accountService, accountKey, getAmount = a => a.amount } = {}) {
    super(name, priority);
    this.accountService = accountService;
    this.accountKey     = accountKey;
    this.getAmount      = getAmount ?? (a => a.amount);
  }

  reduce(state, action, date) {
    const account = state[this.accountKey];
    const amount  = this.getAmount(action);
    const balanceBefore = account.balance;
    const newAccount = { ...account, balance: balanceBefore + amount };
    if (MutationTracker.isActive) {
      MutationTracker.record(`${this.accountKey}.balance`, balanceBefore, newAccount.balance);
    }
    return this.newState({ ...state, [this.accountKey]: newAccount });
  }
}

/**
 * A reducer that repeats another reducer,
 * reducer - what to repeat
 * countField state field . separated to get the count to repeat
 * count - number of times to repeat
 */
// ─── Class registry ────────────────────────────────────────────────────────────

/**
 * Maps reducerType string → class.
 * Used by ReducerService.replaceReducer to instantiate the correct subclass
 * when the user changes the type of an existing reducer in the UI.
 */
export const REDUCER_CLASSES = {};  // populated after class declarations below

export class RepeatingReducer extends FieldReducer {
  static description = 'Runs its child reducers N times in sequence (N from a fixed count or action[fieldName]), threading a combined state through every child and iteration and returning their merged emitted actions.';
  static type        = 'RepeatingReducer';

  constructor(name = 'Repeating Reducer', priority = PRIORITY.METRICS,
      reducers, fieldName = 'value', count = null) {
    super(name, priority, fieldName);
    this.reducers = reducers;
    this.count = count;
  }

  /**
   * Resolve the repeat count: a fixed `this.count` wins; otherwise read it from
   * `action[fieldName]` (the FieldReducer field). Absent both ⇒ 0.
   */
  _resolveCount(action) {
    if (this.count != null) return this.count;
    if (this.fieldName != null) return action[this.fieldName] ?? 0;
    return 0;
  }

  reduce(state, action, date) {
    const count = this._resolveCount(action);
    if (!(count > 0)) {
      return this.newState(state);
    }

    // Run the whole action `count` times, threading one combined state through
    // every child and every iteration: each child reduces the running state and
    // its result propagates to the next child and the next pass. A reducer return
    // exposes a single `next` array, so child-emitted actions are collected across
    // all iterations and returned together — the engine then queues every one.
    let threaded = state;
    const collectedNext = [];

    for (let i = 0; i < count; i++) {
      for (const element of this.reducers) {
        const result = element.reduce(threaded, action, date);
        if (!result) continue;                 // child opted out — no state change
        if (result.next != null) {
          const arr = Array.isArray(result.next) ? result.next : [result.next];
          collectedNext.push(...arr);
          const { next: _next, ...clean } = result;
          threaded = clean;
        } else {
          threaded = result;
        }
      }
    }

    return this.newState(threaded, {}, collectedNext);
  }
}

/**
 * A reducer whose logic is a user-supplied JS script string.
 * Intended for rapid prototyping before promoting logic into a dedicated class.
 *
 * Script signature (fieldName set):
 *   (state, action, date) => value
 *   The returned value is written to state at fieldName via setValueByPath.
 *
 * Script signature (no fieldName):
 *   (state, action, date) => partialState
 *   The returned object is spread into the current state.
 *
 * If the action is a ScriptedAction it exposes getValue(state, date); this
 * reducer calls that instead of action.value when both are scripted.
 *
 * The compiled function is cached in _fn and intentionally NOT serialized,
 * so deserialization triggers a clean recompile — making replays safe.
 */
export class ScriptedReducer extends FieldReducer {
  static description = 'Prototype reducer: supply a JS script instead of a baked-in class. Script receives (state, action, date).';
  static type        = 'ScriptedReducer';

  constructor(name = 'Scripted Reducer', priority = PRIORITY.POSITION_UPDATE,
      fieldName = '', script = '// return value (if fieldName set) or partial state object\nreturn {};') {
    super(name, priority, fieldName);
    this._script = script;
    this._fn = null;  // not serialized — recompiled on first reduce() call
  }

  get script() { return this._script; }
  set script(v) { this._script = v; this._fn = null; }  // invalidate cache on edit

  _compile() {
    if (!this._fn) {
      try {
        // eslint-disable-next-line no-new-func
        this._fn = new Function('state', 'action', 'date', this.script);
      } catch (e) {
        console.error('ScriptedReducer compile error:', e);
        this._fn = () => ({});
        throw e;
      }
    }
  }

  _compileAndExecute(state, action, date) {
    this._compile();
    return this._fn(state, action, date);
  }

  reduce(state, action, date) {
    let result;
    try {
      result = this._compileAndExecute(state, action, date);
    } catch (e) {
      console.error('ScriptedReducer runtime error:', e);
      return this.newState(state);
    }
    const base = this.newState(state);
    const path = this.getWriteFieldPath(action);
    if (path) {
      return this.setValueByPath(base, path, result);
    }
    return { ...base, ...(result ?? {}) };
  }
}

// Populate registry after all classes are declared
Object.assign(REDUCER_CLASSES, {
  NoOpReducer,
  BalanceSnapshotReducer,
  FieldReducer,
  FieldValueReducer,
  ScriptedReducer,
  ArrayReducer,
  NumericSumReducer,
  MultiplicativeReducer,
  AccountTransactionReducer,
  RepeatingReducer,
});

/**
 * Base class for account-module reducers constructed with `{ accountService }`.
 *
 * Provides a shared `fromJSON` that passes the full services context to the
 * constructor — each subclass destructures only the fields it needs.
 * Subclasses add `static type` and inherit this fromJSON unchanged.
 */
export class AccountServiceReducer extends Reducer {
  static description = 'Base for account-module reducers; fromJSON injects services so subclasses need only static type.';
  static type        = 'AccountServiceReducer';

  static fromJSON(d, services) {
    const r = new this(services);
    r.id = d.id;
    return r;
  }
}
