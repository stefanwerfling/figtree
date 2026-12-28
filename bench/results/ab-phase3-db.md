### ab-phase3-db — A/B base vs new, 3 rounds (ABBA), median; store=db, 6s, Node v24.23.0

| ID | Scenario | req/s base | req/s new | Δ req/s | p99 ms base | p99 ms new | CPU µs/req base | CPU µs/req new | backend R/W per req base | new | Set-Cookie % base | new |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|
| B1 | GET without session (no cookie) | 2182 | 2551 | +17 % | 27.60 | 21.71 | 518 | 450 | 0.00 / 1.00 | 0.00 / 1.00 | 100 | 100 |
| B1a | GET anonymous with cookie | 1496 | 1601 | +7 % | 35.60 | 32.16 | 790 | 730 | 1.00 / 1.00 | 1.00 / 1.00 | 100 | 100 |
| B4 | GET with logged-in session | 1613 | 2324 | +44 % | 30.11 | 22.99 | 717 | 497 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B5 | Login + session creation | 2087 | 2370 | +14 % | 32.77 | 24.86 | 532 | 476 | 0.00 / 1.00 | 0.00 / 1.00 | 100 | 100 |
| B6 | ACL + RequestContext + VTS | 1514 | 2228 | +47 % | 30.11 | 24.58 | 762 | 519 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B9 | Static file (20 KB) | 1227 | 1299 | +6 % | 45.75 | 49.53 | 956 | 901 | 1.00 / 1.00 | 1.00 / 1.00 | 100 | 100 |
