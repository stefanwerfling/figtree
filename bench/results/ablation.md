### ablation — store=memory, 5s, Node v24.23.0, Intel(R) Core(TM) i7-8705G CPU @ 3.10GHz

| ID | Scenario | Conns | req/s | p50 ms | p95 ms | p99 ms | Errors | Server CPU % | ELU | Heap peak MB | GC ms/s | Sess get/set/touch/destroy per req | RL incr per req | Set-Cookie % |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| A0-none | Ablation: DefaultRoute only | 32 | 12753 | 2.27 | 4.09 | 5.47 | 0 | 100 | 0.98 | 63 | 5.6 | 0.00 / 0.00 / 0.00 / 0.00 | 0.00 | 0 |
| A1-log | Ablation: DefaultRoute + log | 32 | 11462 | 2.49 | 4.42 | 5.94 | 0 | 100 | 0.98 | 64 | 5.6 | 0.00 / 0.00 / 0.00 / 0.00 | 0.00 | 0 |
| A2-body | Ablation: DefaultRoute + log + body | 32 | 11133 | 2.57 | 4.55 | 6.12 | 0 | 100 | 0.98 | 63 | 5.5 | 0.00 / 0.00 / 0.00 / 0.00 | 0.00 | 0 |
| A3-cookie | Ablation: DefaultRoute + log + body + cookie | 32 | 10118 | 2.88 | 5.27 | 7.07 | 0 | 99 | 0.98 | 64 | 5.9 | 0.00 / 0.00 / 0.00 / 0.00 | 0.00 | 0 |
| A4-session | Ablation: DefaultRoute + log + body + cookie + session | 32 | 5167 | 5.65 | 10.11 | 14.70 | 0 | 103 | 0.98 | 152 | 16.5 | 1.00 / 1.00 / 0.00 / 0.00 | 0.00 | 0 |
| A5-helmet | Ablation: DefaultRoute + log + body + cookie + session + helmet | 32 | 4753 | 6.42 | 9.39 | 13.17 | 0 | 107 | 0.98 | 147 | 19.7 | 1.00 / 1.00 / 0.00 / 0.00 | 0.00 | 0 |
| A6-limiter | Ablation: DefaultRoute + log + body + cookie + session + helmet + limiter | 32 | 4503 | 6.78 | 9.13 | 13.88 | 0 | 109 | 0.99 | 148 | 20.9 | 1.00 / 1.00 / 0.00 / 0.00 | 1.00 | 0 |
