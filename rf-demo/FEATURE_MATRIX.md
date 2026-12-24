# DTS Feature Matrix

This matrix is the execution-oriented traceability source for the DTS frontend. `features.json` is the machine-readable version and must be updated together with this file when a DTS feature or automated test changes.

| ID | Feature | Priority | Layer | Environment | Automated Evidence |
|---|---|---:|---|---|---|
| FE-DTS-CASCADE-001 | Cross-field and nested cascade parent resolution | P0 | Unit | Offline | `tests/dts-dynamic-fields.test.mjs` / `src/dts/dependency.test.ts` |
| FE-DTS-CASCADE-002 | Required cascade completion and optional empty cascade exclusion | P0 | Unit | Offline | `tests/dts-dynamic-fields.test.mjs` |
| FE-DTS-CASCADE-003 | No dependency request when a parent is missing | P0 | Unit | Offline | `tests/dts-dynamic-fields.test.mjs` |
| FE-DTS-CASCADE-004 | Parent change clears dependent cascade descendants | P0 | Unit / E2E | Offline | `tests/dts-dynamic-fields.test.mjs` / `tests/dts-ui.spec.ts` |
| FE-DTS-CASCADE-005 | Browser selection of two- and three-level cascades | P0 | E2E | Offline | `tests/dts-ui.spec.ts` |
| FE-DTS-SEARCH-001 | Option search by key and label, case and whitespace insensitive | P0 | Unit / Component | Offline | `tests/dts-dynamic-fields.test.mjs` / `src/dts/DtsSearchableSelect.test.tsx` |
| FE-DTS-SEARCH-002 | Keyboard selection, clearing, and focus behavior | P1 | Component | Offline | `src/dts/DtsSearchableSelect.test.tsx` |
| FE-DTS-SEARCH-003 | Confirm dynamic selections by name and serialize by code | P0 | E2E | Offline route mock | `tests/dts-ui.spec.ts` |
| FE-DTS-ASYNC-001 | Dynamic options use the real `/api/dts/fields/options` protocol | P0 | Component | Offline (MSW) | `src/dts/useDtsFieldOptions.test.tsx` |
| FE-DTS-ASYNC-002 | Out-of-order responses stay mapped to their original requests | P0 | Component | Offline | `src/dts/requestQueue.test.ts` |
| FE-DTS-ASYNC-003 | HTTP 429 retries with backoff and normalizes the final payload | P0 | Component | Offline (MSW) | `src/dts/requestQueue.test.ts` |
| FE-DTS-ASYNC-004 | Simulated upstream 429 status survives Bridge-to-frontend propagation | P0 | Component | Offline (MSW) | `src/dts/api.test.ts` |
| FE-DTS-ASYNC-005 | HTTP status is preserved for non-JSON, empty, and malformed responses | P0 | Component | Offline (MSW) | `src/dts/api.test.ts` |
| FE-DTS-ASYNC-006 | Draft saves and formal execution never receive automatic 429 retries | P0 | Component / E2E | Offline (MSW / route mock) | `src/dts/api.test.ts` / `tests/dts-ui.spec.ts` |
| FE-DTS-ASYNC-007 | Equivalent requests are deduplicated and stale responses cannot replace newer results | P0 | Component | Offline (MSW) | `src/dts/useDtsFieldOptions.test.tsx` |
| FE-DTS-DRAFT-001 | Draft serialize, merge, restore, and serialize round-trip | P0 | Component / E2E | Offline | `src/dts/draftRestoration.test.ts` / `tests/dts-ui.spec.ts` |
| FE-DTS-DRAFT-002 | Draft conflicts, node/handler mismatch, and local-only browser flags | P0 | Unit | Offline | `tests/dts-p0-p2.test.mjs` |
| FE-DTS-DRAFT-003 | Preserve `false`, `null`, empty string, and missing value semantics | P0 | Unit | Offline | `tests/dts-p0-p2.test.mjs` |
| FE-DTS-RULES-001 | Field visibility, required state, and event-driven rule changes | P0 | Unit | Offline | `tests/dts-p0-p2.test.mjs` |
| FE-DTS-RULES-002 | Human-review templates and placeholders do not count as completed | P1 | Unit | Offline | `tests/dts-p0-p2.test.mjs` |
| FE-DTS-SAFETY-001 | HTML and attachment content are sanitized and converted safely | P0 | Unit | Offline | `tests/dts-p0-p2.test.mjs` |
| FE-DTS-SAFETY-002 | Unsaved changes require explicit leave action | P0 | E2E | Offline | `tests/dts-ui.spec.ts` |
| FE-DTS-SAFETY-003 | Required-field failure blocks the confirmation dialog | P0 | E2E | Offline | `tests/dts-ui.spec.ts` |
| FE-DTS-SAFETY-004 | Submit preview includes expected and target node codes | P0 | E2E | Offline | `tests/dts-ui.spec.ts` |
| FE-DTS-SAFETY-005 | Browser tests block unmatched `/api/**` requests by default | P0 | E2E | Offline | `tests/dt-ui.spec.ts` / `tests/dts-ui.spec.ts` |
| FE-DTS-SAFETY-006 | Mocked production path saves and executes each operation exactly once | P0 | E2E | Offline route mock | `tests/dts-ui.spec.ts` |
| FE-DTS-SAFETY-007 | Injected 429 failures do not duplicate production mutations | P0 | E2E | Offline route mock | `tests/dts-ui.spec.ts` |
| FE-DTS-INFRA-001 | Development and Playwright Vite dependency caches remain isolated | P0 | Unit | Offline | `tests/frontend-dt-infrastructure.test.mjs` |
| FE-DTS-INFRA-002 | DT UI test data is repository-owned rather than mutable production data | P1 | Unit | Offline | `tests/frontend-dt-infrastructure.test.mjs` |
| FE-DTS-INFRA-003 | Automated DT runs beside a manual Vite dev server | P1 | Unit | Offline | `tests/frontend-dt-infrastructure.test.mjs` |
| FE-DTS-EXECUTE-001 | Bridge translates draft and formal execution into the real MCP positional schema | P0 | Bridge Contract | Offline | `tests/test_dts.py` |
| FE-DTS-EXECUTE-002 | Missing or stale actions, changed permissions and mismatched targets block submission | P0 | Bridge Contract / E2E | Offline | `tests/test_dts.py` / `tests/dts-ui.spec.ts` |
| FE-DTS-FIELD-001 | Unknown fields with options or search metadata fall back to select controls | P0 | Bridge Contract | Offline | `tests/test_dts.py` |

Current execution entry points:

```bash
npm run test:dts          # DTS Node business regression
npm run test:component    # Vitest / RTL / MSW DTS component samples
npm run test:ui           # Playwright Edge headless E2E
npm run test:bridge       # FastAPI Bridge / fake MCP contract regression
npm run test:traceability # validate features.json against source and Playwright results
npm run test:dt           # the commands above, unified DT entry
```

## Coverage Analysis

Verified in the default DT:

- Cascade parsing, required levels, dependent clearing, browser cascade selection, and draft restoration.
- Option search, dynamic option protocol, equivalent-request deduplication, real parameter changes, and rapid switching.
- Simulated upstream 429 status propagation, exponential backoff for option queries, and malformed/empty/non-JSON response status preservation.
- Draft and formal-execution no-retry guarantees, mocked production success path, injected 429 fault path, and once-only mutation dispatch.
- Vite cache isolation, concurrent manual-page support, and repository-owned DT UI test data.

Known gaps scheduled for later hardening:

- Coverage collection is not yet installed, so line and branch thresholds remain unmeasured.
- Node and Vitest reports are not yet merged into one machine-readable DT report; traceability currently validates source references and fresh Playwright execution results.
- Visual regression, production read-only MCP validation, and cross-module rollout remain outside this round by scope agreement.
