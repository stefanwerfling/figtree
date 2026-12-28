### ab-phase4-ipc — A/B base vs new, 3 rounds (ABBA), median; store=ipc, 6s, Node v24.23.0

| ID | Scenario | req/s base | req/s new | Δ req/s | p99 ms base | p99 ms new | CPU µs/req base | CPU µs/req new | backend R/W per req base | new | Set-Cookie % base | new |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|
| B1 | GET without session (no cookie) | 3609 | 4159 | +15 % | 18.92 | 17.47 | 302 | 264 | 0.00 / 1.00 | 0.00 / 1.00 | 100 | 100 |
| B1n | GET without cookie, save_uninitialized: false (opt-in) | 3769 | 5508 | +46 % | 18.22 | 12.75 | 292 | 195 | 0.00 / 1.00 | 0.00 / 0.00 | 100 | 0 |
| B1a | GET anonymous with cookie | 4429 | 5504 | +24 % | 15.16 | 12.47 | 248 | 197 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B4 | GET with logged-in session | 4602 | 5796 | +26 % | 14.42 | 11.84 | 234 | 185 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B9 | Static file (20 KB) | 3683 | 4325 | +17 % | 14.99 | 13.48 | 339 | 291 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B9e | Static file, publicDirBeforeSession (opt-in) | 3685 | 6702 | +82 % | 14.57 | 6.66 | 338 | 186 | 1.00 / 1.00 | 0.00 / 0.00 | 0 | 0 |
