/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { fmtUTC, fmtLocal } from './ui-utils.js';

const STORAGE_KEY = 'finsim.displaySettings.v1';

export const APP_EVENTS = {
  DISPLAY_SETTINGS_CHANGED: 'app.display.settings.changed',
  // The user reset the run to its start (TimeControls.reset, #348). Payload: { date }.
  // Anything that keeps per-run state outside the sim clears it on this message.
  SIM_RESET: 'app.sim.reset',
};

/**
 * The money bases a surface can be shown in (design 79). `real` is base-year (sim
 * start) purchasing power in the currency on screen; `nominal` is the money the sim
 * actually booked, which is what every surface showed before design 79.
 */
export const VALUE_BASES = Object.freeze(['nominal', 'real']);

/**
 * AppDisplaySettings — single source of truth for timezone, display currency, value
 * basis (nominal vs real, design 79) and theme.
 *
 * Publishes APP_EVENTS.DISPLAY_SETTINGS_CHANGED to the appBus whenever any value
 * changes. Theme is applied by setting document.documentElement.dataset.theme so
 * the CSS cascade handles all plain DOM components without any JS re-render.
 * Settings persist to localStorage and are rehydrated on construction.
 *
 * @param {import('../simulation-framework/event-bus.js').EventBus} appBus
 */
export class AppDisplaySettings {
  #state = { timezone: 'utc', currency: 'USD', theme: 'dark', valueBasis: 'nominal' };

  constructor(appBus) {
    this._appBus = appBus;
    this._loadFromStorage();
    this._applyThemeToDom();
  }

  get timezone()        { return this.#state.timezone; }
  get displayCurrency() { return this.#state.currency; }
  get theme()           { return this.#state.theme; }
  get valueBasis()      { return this.#state.valueBasis; }

  get formatDate() {
    return this.#state.timezone === 'utc' ? fmtUTC : fmtLocal;
  }

  setTimezone(tz)   { this._set('timezone', tz); }
  setCurrency(code) { this._set('currency', code); }
  setTheme(theme)   { if (this._set('theme', theme)) this._applyThemeToDom(); }
  setValueBasis(basis) {
    if (!VALUE_BASES.includes(basis)) throw new Error(`Unknown value basis '${basis}'`);
    this._set('valueBasis', basis);
  }

  _set(key, value) {
    if (this.#state[key] === value) return false;
    this.#state[key] = value;
    this._persist();
    this._notify();
    return true;
  }

  _applyThemeToDom() {
    const theme = this.#state.theme;
    document.documentElement.dataset.theme = theme;

    // Scanlines class only on amber theme
    document.body.classList.toggle('scanlines', theme === 'amber');

    // Lazy-load Barlow fonts only when amber theme is first selected
    if (theme === 'amber' && !this._barlowLoaded) {
      this._barlowLoaded = true;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600&family=Barlow+Condensed:wght@600;700;800;900&display=swap';
      document.head.appendChild(link);
    }
  }

  _loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const { timezone, currency, theme, valueBasis } = JSON.parse(raw);
      if (timezone) this.#state.timezone = timezone;
      if (currency) this.#state.currency = currency;
      if (theme)    this.#state.theme    = theme;
      // Additive field: a blob written before design 79 has none and stays nominal.
      if (VALUE_BASES.includes(valueBasis)) this.#state.valueBasis = valueBasis;
    } catch { /* ignore — fall back to defaults */ }
  }

  _persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        timezone: this.#state.timezone,
        currency: this.#state.currency,
        theme:    this.#state.theme,
        valueBasis: this.#state.valueBasis,
      }));
    } catch { /* ignore quota / privacy-mode errors */ }
  }

  _notify() {
    this._appBus.publish({
      type:       APP_EVENTS.DISPLAY_SETTINGS_CHANGED,
      timezone:   this.#state.timezone,
      currency:   this.#state.currency,
      theme:      this.#state.theme,
      valueBasis: this.#state.valueBasis,
      formatDate: this.formatDate,
    });
  }
}
