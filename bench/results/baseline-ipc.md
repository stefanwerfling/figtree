### baseline-ipc — store=ipc, 10s, Node v24.23.0, Intel(R) Core(TM) i7-8705G CPU @ 3.10GHz

| ID | Scenario | Conns | req/s | p50 ms | p95 ms | p99 ms | Errors | Server CPU % | ELU | Heap peak MB | GC ms/s | Sess get/set/touch/destroy per req | RL incr per req | Set-Cookie % |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| B1 | GET without session (no cookie) | 32 | 4201 | 7.09 | 11.92 | 15.45 | 0 | 107 | 0.99 | 235 | 16.5 | 0.00 / 1.00 / 0.00 / 0.00 | 1.00 | 100 |
| B1a | GET anonymous with cookie | 32 | 4263 | 6.80 | 11.65 | 15.87 | 0 | 104 | 0.99 | 153 | 16.8 | 1.00 / 1.00 / 0.00 / 0.00 | 1.00 | 0 |
| B4 | GET with logged-in session | 32 | 4298 | 6.77 | 11.73 | 16.19 | 0 | 104 | 0.99 | 202 | 13.1 | 1.00 / 1.00 / 0.00 / 0.00 | 0.00 | 0 |
| B5 | Login + session creation | 32 | 3592 | 8.21 | 13.44 | 17.69 | 0 | 107 | 0.99 | 237 | 16.4 | 0.00 / 1.00 / 0.00 / 0.00 | 1.00 | 100 |
| B6 | ACL + RequestContext + VTS | 32 | 4334 | 6.74 | 11.69 | 15.19 | 0 | 103 | 0.99 | 120 | 13.7 | 1.00 / 1.00 / 0.00 / 0.00 | 0.00 | 0 |
