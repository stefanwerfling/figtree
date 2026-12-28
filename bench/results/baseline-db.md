### baseline-db — store=db, 10s, Node v24.23.0, Intel(R) Core(TM) i7-8705G CPU @ 3.10GHz

| ID | Scenario | Conns | req/s | p50 ms | p95 ms | p99 ms | Errors | Server CPU % | ELU | Heap peak MB | GC ms/s | Sess get/set/touch/destroy per req | RL incr per req | Set-Cookie % |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| B1 | GET without session (no cookie) | 32 | 2771 | 10.90 | 15.31 | 18.68 | 0 | 109 | 0.99 | 196 | 13.1 | 0.00 / 1.00 / 0.00 / 0.00 | 1.00 | 100 |
| B1a | GET anonymous with cookie | 32 | 1791 | 17.10 | 22.78 | 29.75 | 0 | 111 | 0.99 | 188 | 12.7 | 1.00 / 1.00 / 0.00 / 0.00 | 1.00 | 100 |
| B4 | GET with logged-in session | 32 | 1899 | 16.35 | 20.84 | 24.61 | 0 | 109 | 0.99 | 196 | 9.7 | 1.00 / 1.00 / 0.00 / 0.00 | 0.00 | 0 |
| B5 | Login + session creation | 32 | 2556 | 11.57 | 16.65 | 21.03 | 0 | 108 | 0.99 | 188 | 12.7 | 0.00 / 1.00 / 0.00 / 0.00 | 1.00 | 100 |
| B6 | ACL + RequestContext + VTS | 32 | 1897 | 16.40 | 20.32 | 23.88 | 0 | 111 | 0.99 | 198 | 10.7 | 1.00 / 1.00 / 0.00 / 0.00 | 0.00 | 0 |
