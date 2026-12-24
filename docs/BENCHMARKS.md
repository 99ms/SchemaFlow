# Local performance benchmarks

The synthetic schema has 100 tables, 1,000 columns, and 200 foreign keys. Its generated DDL occupies 72,399 UTF-8 bytes. The comparison target renames one column and adds 20 indexes.

| Environment | Value |
| --- | --- |
| Operating system | Windows 11, build 26300 |
| Processor | AMD64 Family 25 Model 33, 12 logical processors |
| Python | 3.12.13 |
| Node.js | 24.18.0 |
| Chromium | 161.0.8219.4, 1440 × 900 viewport, headless |
| Application datastore for browser measurements | PostgreSQL 16.9 on loopback |

## Backend

One warmup and 10 measured repetitions per operation, timed with `perf_counter_ns`. Parsing includes reference resolution and the import health report. Planning generates both directions and runs structural validation.

| Operation | Median | Minimum | Maximum |
| --- | ---: | ---: | ---: |
| SQL import preview | 351.45 ms | 253.94 ms | 416.42 ms |
| Schema validation | 7.52 ms | 5.83 ms | 10.98 ms |
| Structural comparison | 42.33 ms | 35.20 ms | 79.39 ms |
| Forward and reverse migration plans | 118.78 ms | 87.94 ms | 141.87 ms |

## Browser

Five repetitions using the production build and Playwright. Designer load measures navigation through the workbench, including the API request and rendering a table. Search measures entering a query through the explorer and observing the filtered list. Fit measures clicking the control after zooming in and waiting for the fitted zoom and two paint frames. These timings include Playwright and local system overhead.

| Operation | Median |
| --- | ---: |
| Initial designer navigation and render | 1,331.64 ms |
| Explorer table search | 515.95 ms |
| Fit diagram after zooming in | 507.67 ms |

## Reproduce

From `backend`, run `python benchmark.py --fixture .local-benchmark.json`. From `frontend`, run `npm run build` and then the browser benchmark. Set `DATABASE_URL` to a migrated local PostgreSQL database and `SCHEMAFLOW_PYTHON` to your Python interpreter when needed. The browser run imports the synthetic project into that database.

PowerShell:

```powershell
$env:SCHEMAFLOW_BENCHMARK = '1'
$env:SCHEMAFLOW_PRODUCTION = '1'
npm.cmd run e2e -- benchmark
```

Linux or macOS:

```sh
SCHEMAFLOW_BENCHMARK=1 SCHEMAFLOW_PRODUCTION=1 npm run e2e -- benchmark
```

Set `SCHEMAFLOW_SCREENSHOTS=1` and run `npm run e2e -- workflows -g "capture the real"` to refresh the README screenshots. Performance varies with viewport, machine, load, and data shape. The workload represents local development targets.
