# What the measurements mean

These are local, synthetic exercises. The earlier endurance log and the later gated drills answer different questions.

## Could the original controller run unattended?

[The original shift](baseline.jsonl) ran for 21,608 monitored seconds including the intervals between trials. All 347 trials included serial, burst and replay batches of 24 lookups each. Across 277 retained capacity changes, mean trial p95 went from 275 ms to 76 ms. Trial 245 exceeded the fitted latency threshold and was retained in the report for investigation.

The remaining trials were light-load controls. This workload preceded the SQLite service. Its [report](baseline.md) and timestamped Omega step history do not establish six hours of the expanded platform.

## Could the expanded controller reject a bad repair?

[These separate end-to-end drills](drills.jsonl) exercised SQLite, the Tirion proposal worker, local SonarQube and independent transcript checks. They were initiated manually, so their certified flag is false. No real student records were involved.

| Fault | Before p95 | Candidate p95 | What the verifier did |
| --- | ---: | ---: | --- |
| Queue | 281 ms | 70 ms | Kept the four-worker recommendation |
| Injected database delay | 241 ms | 71 ms | Kept removal of the delay |
| Stopped child | Offline | 71 ms | Confirmed 24 of 24 lookups after restart |
| Deliberately degraded candidate | 277 ms | 959 ms | Rejected it, restored the healthy setting and measured 71 ms |

Each reset is local to the exercise. Numbers vary with machine load. No public portal or production system was tested.
