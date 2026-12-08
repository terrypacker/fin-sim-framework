/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { APP_EVENTS } from '../app-display-settings.js';

/** What a node's execution layer holds after a run, cleared for a fresh one. */
const CLEARED = Object.freeze({
  breakPointHit: false, fired: false, breakpoint: false, breakpointContext: null, stateChanges: [],
});

/**
 * Clear the execution layer every config node carries (fired, breakpoint hit, the last state
 * changes) so a reset run starts with clean nodes. Was `GraphBuilderController.resetForReplay`,
 * reached from TimeControls through the graph builder, which had no other part in it (#348).
 *
 * @param {{eventService, handlerService, actionService, reducerService}} services
 */
export function resetExecutionLayer({ eventService, handlerService, actionService, reducerService }) {
  for (const svc of [eventService, handlerService, actionService, reducerService]) {
    svc?.updateAllData({ ...CLEARED, stateChanges: [] });
  }
}

/**
 * Clear the execution layer whenever the app bus says the run was reset.
 * @returns {() => void} unsubscribe
 */
export function wireExecutionLayerReset(appBus, services) {
  return appBus.subscribe(APP_EVENTS.SIM_RESET, () => resetExecutionLayer(services));
}
