### ab-phase3-ipc — A/B base vs new, 3 rounds (ABBA), median; store=ipc, 6s, Node v24.23.0

| ID | Scenario | req/s base | req/s new | Δ req/s | p99 ms base | p99 ms new | CPU µs/req base | CPU µs/req new | backend R/W per req base | new | Set-Cookie % base | new |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|
| B1 | GET without session (no cookie) | 3648 | 4050 | +11 % | 18.85 | 16.91 | 302 | 270 | 0.00 / 1.00 | 0.00 / 1.00 | 100 | 100 |
| B1a | GET anonymous with cookie | 3798 | 4857 | +28 % | 18.67 | 14.79 | 289 | 223 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B4 | GET with logged-in session | 3879 | 4941 | +27 % | 17.69 | 13.81 | 280 | 217 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B5 | Login + session creation | 3069 | 3401 | +11 % | 20.98 | 19.69 | 369 | 327 | 0.00 / 1.00 | 0.00 / 1.00 | 100 | 100 |
| B6 | ACL + RequestContext + VTS | 3743 | 4790 | +28 % | 17.99 | 14.41 | 292 | 224 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B9 | Static file (20 KB) | 1769 | 2148 | +21 % | 50.36 | 43.94 | 705 | 572 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
