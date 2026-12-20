# ApexRelRec · Preliminary six-hour shift

This run used the original three-agent fixture service. It predates the SQLite desk and the Tirion proposal worker.

First trial 2026-12-20T05:57:04.685Z · last trial ended 2026-12-20T11:57:17.610Z
Monitored seconds including scheduled waits: 21608
Trials: 347. Correct synthetic responses: 24984.
Capacity increases retained: 277. Flagged trials: 1.
Mean p95 across retained trials: 275 ms before, 76 ms after.

Investigate the following trials before changing capacity.
- Trial 245 · unexpected slowdown

Local synthetic workload only. The log records completion times for each Omega step.
