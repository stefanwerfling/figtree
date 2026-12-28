### ab-phase4-db — A/B base vs new, 3 rounds (ABBA), median; store=db, 6s, Node v24.23.0

| ID | Scenario | req/s base | req/s new | Δ req/s | p99 ms base | p99 ms new | CPU µs/req base | CPU µs/req new | backend R/W per req base | new | Set-Cookie % base | new |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|
| B1 | GET without session (no cookie) | 2758 | 2955 | +7 % | 19.19 | 17.24 | 419 | 388 | 0.00 / 1.00 | 0.00 / 1.00 | 100 | 100 |
| B1n | GET without cookie, save_uninitialized: false (opt-in) | 2778 | 6579 | +137 % | 18.27 | 10.41 | 415 | 163 | 0.00 / 1.00 | 0.00 / 0.00 | 100 | 0 |
| B1a | GET anonymous with cookie | 1742 | 1823 | +5 % | 26.30 | 25.49 | 678 | 645 | 1.00 / 1.00 | 1.00 / 1.00 | 100 | 100 |
| B4 | GET with logged-in session | 1846 | 2657 | +44 % | 24.74 | 18.34 | 627 | 439 | 1.00 / 1.00 | 1.00 / 0.00 | 0 | 0 |
| B9 | Static file (20 KB) | 1650 | 1718 | +4 % | 26.31 | 25.60 | 770 | 740 | 1.00 / 1.00 | 1.00 / 1.00 | 100 | 100 |
| B9e | Static file, publicDirBeforeSession (opt-in) | 1662 | 6739 | +305 % | 26.04 | 6.47 | 770 | 184 | 1.00 / 1.00 | 0.00 / 0.00 | 100 | 0 |
