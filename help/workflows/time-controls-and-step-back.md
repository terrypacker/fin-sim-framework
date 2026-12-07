---
id: time-controls-and-step-back
kind: workflow
title: Time Controls and Step Back
panels: [config-graph, timeline]
params: []
actions: []
tools: []
design: [139-step-back-and-undo-log.md]
sources: [src/visualization/time-controls.js, src/simulation-framework/undo-log.js]
stamps:
  panel:config-graph: 82a0c7
  panel:timeline: 6001ee
  src/visualization/time-controls.js: 877801
  src/simulation-framework/undo-log.js: 31ed51
---

The row in the middle of the header moves the run's clock: **↩** reset, **←** step back,
**▶** play/pause, **→** step forward, then the slider and the current date. Every panel
shows the plan as of that date, so these are how you put the plan at the moment you want
to look at.

**Step forward runs one event.** An event is one dated moment — a payday, a month end, a
year-end rebalance — with everything it does. The clock jumps to the next event's date,
however far away that is.

**Step back undoes, it does not replay.** The run keeps a record of what each event changed,
and step back reverses the last ones. On a large plan that takes a fraction of a second
wherever you are, where replaying from the start took several. After a run of step
forwards, step back returns to exactly where the previous one landed. After play or the
slider, it goes back to the previous event's date.

**Inside an event, step back goes one reducer at a time.** Right-click a node in the
[Graph](../panels/config-graph.md) to put a breakpoint on it, and the run pauses inside the
event when that node is reached. Paused there, each step back takes back the last money
movement the event made, so you can watch it build up one change at a time. Step back
from before its first one undoes the whole event, and the pause ends.

**The slider goes either way.** Drag it back and the run is undone to that date. Drag it
forward and the run plays to it with breakpoints switched off, so a drag never stops
half-way at a breakpoint.

**Reset goes to the start.** Nothing has happened yet: the queue holds the whole plan, the
journal and the [Timeline](../panels/timeline.md) are empty, and the next step forward or
play starts the run again from the opening state.

**An edit made while stepped back is a floor.** The edit takes effect from the date you are
at, and the events after it run under the changed plan as you go forward. The record of the
events before it is thrown away, because it cannot be undone into the changed plan.
Step back then stops at the date of the edit. To see earlier dates again, reset and run.

**Watched values have a point for every event date.** A value you start watching part way
through a run is filled in from the same record, so its history is as fine as one watched
from the start — it is not a sketch from occasional snapshots.
