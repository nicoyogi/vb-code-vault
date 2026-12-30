# DACHSER web migration validation

Verified locally on 2026-12-30. The site has not been deployed by this change.

## Engineering evidence

| Check | Result | Evidence |
| --- | --- | --- |
| Original preparation rules | PASS | `processor.py` and `xlsx_reader.py` are byte-identical to the files supplied in `D:\OSHIO\dachser-tool`. |
| Preparation and export tests | PASS | `py -m unittest discover -s tests/ushio -v`: 34 passed. Includes all cost profiles, zero tax, date systems, leading zeros, literal strings, control characters, template styles, cached values, and corrupt-result rejection. |
| Existing repository tests | PASS | `npm test`: 797 passed, 0 failed, 0 skipped. The Alchemist engine and changelog were not modified. |
| Browser end to end | PASS | `scripts/ushio-browser-smoke.cjs`: empty/invalid input, cancel/retry, XLSX/XLS, both customers, missing SAP invoice, reconciliation failure, all four download links, blocked CDN then retry, and navigation from Operations. |
| Supplied sample, actual browser runtime | PASS | 8 active invoices, 84 shipments, 41 changed reference cells, 11 output sheets. The downloaded workbook was verified against the original engine's complete result. |
| Downloaded XLSX and ZIP | PASS | Complete value/formula read-back, additional openpyxl load with formulas and cached values, ZIP workbook identical to the separately downloaded workbook; both reports present. |
| Source data handling | PASS | Browser test observed only GET requests, no invoice submission. Only a sanitized empty formatting template ships. Existing desktop source and invoice files remain unchanged. |
| JavaScript and diff checks | PASS | `node --check` on app, worker and browser smoke script; `git diff --check`. |
| Independent agent review | UNAVAILABLE | Two delegation attempts failed before starting because the inherited agent model was not available. Manual code review and the checks above were completed; an independent reviewer gate is not claimed. |

Context lookup included `vb-code-vault/Projects/Alchemist/Referenz Note Decision.md`. That note describes the existing Alchemist billing annotation rule; this separate preparation tool retains its own supplied rules.

## Filename update, 2026-12-30

The Excel download, ZIP download and workbook inside the ZIP use `YYYYMMDD_Dachser_Ushio`, with the local date captured once when export starts. The browser smoke test passed again with exact suggested-filename checks for all four download links. Python's ZIP reader confirmed that `20261230_Dachser_Ushio.zip` contains `20261230_Dachser_Ushio.xlsx` and both reports, and that the workbook bytes match the direct download. JavaScript syntax and diff checks passed.

Scoped delivery gate: **PASS**. R-02/R-36/R-38: documentation states the implemented naming and date behavior. R-26/R-35: the actual browser export and all download links passed, including the dated filenames; ZIP contents were checked separately. Untouched blocks: visual design, layout, keyboard behavior and the remaining UI rules retain the initial migration evidence below.

## Design read

The supplied desktop web interface is the visual reference: DACHSER navy header, gold separator, light data workspace, numbered source/result panels, shipment references and LP profiles. This is a workflow migration with the existing identity. The header identifies the workflow; the input panel leads to a wider result table. The gold rule retains the source identity. Whitespace separates source selection, validation and downloads. The only shadow lifts the temporary processing panel above the work surface. Segoe UI follows the source Windows interface, and the SAP field uses monospace to distinguish identifiers. ENERGY 1 / RHYTHM 2 / MOTION 0. There are no decorative animations or new visual assets.

## Antislop delivery gate: PASS

This is the full new-page report. Evidence applies to `ushio.html` and its own assets; the existing hub receives one matching tool entry.

### Hard gate

| Rule | Status | Evidence |
| --- | --- | --- |
| R-02 prose | PASS | No em dashes in the page, imported tool assets, new tests or new copy. |
| R-03 overflow | PASS | Browser checks at 320, 390, 768 and 1365 px found no document overflow; wide reference tables remain in named scroll regions. |
| R-17 statistics | PASS | Counts come from the active preparation report; empty state contains no fabricated numbers. |
| R-18 testimonials | PASS | None. |
| R-23 assets/navigation | PASS | Source identity retained without fabricated branding; the requested tool is added to the existing Operations menu and shared footer registry. |
| R-24 destinations | PASS | Browser followed home, Operations card and tool destination successfully. |
| R-25 contrast | PASS | Measured text/background ratios: muted on white 6.33, muted on page background 5.86, white on navy 11.29, warning 6.81, error 7.05. Disabled controls use the native inactive exception. |
| R-26 controls | PASS | Browser exercised inputs, customer selection, SAP text, prepare, cancel, both details sections, export, all download links and navigation. |
| R-27 states | PASS | Initial guidance, timed loading panel, cancellation, validation errors, blocked network and successful results exercised. |
| R-28 FAQ | PASS | No FAQ; details contain the actual supported reference rules and current report warnings. |
| R-32 keyboard | PASS | Native controls, visible focus outlines and named scroll regions. Keyboard Tab selected the skip link; Enter followed it and Tab reached the file input. |
| R-33 source edits | PASS | UI, styles and behavior are written directly into source files. No runtime source patching. |
| R-34 themes | PASS | One light work surface inherited from the source tool; no theme switch. |
| R-35 execution | PASS | Application ran in Chromium using the real Pyodide worker, with browser click-through and actual downloaded XLSX verification. |
| R-36 claims | PASS | Network requirement, browser processing, manual LP/SAP steps and formula handling describe implemented behavior. No performance or compliance claims. |
| R-37 direction | PASS | Source UI named above before implementation; no redesign or invented brand. |
| R-38 fabricated content | PASS | Counts and report rows come from input data. Screenshots use labeled synthetic test inputs. |
| R-39 semantics | PASS | Labels on every field, native buttons/select/details/links, explicit focus/hover/active/disabled styling, language/title/landmarks/zoom, no animation. |
| R-40 stability | PASS | No media or fonts downloaded into the page; application script defers execution. Worker runtime loads only when processing is requested. Results have a dedicated initial placeholder. |

### Purpose gate

| Rule | Status | Evidence |
| --- | --- | --- |
| R-01 gradients | PASS | None. |
| R-04 icons | PASS | No new icon set or decorative icon assets. Hub card reuses the existing workbook/vault symbol. |
| R-06 typography | PASS | Segoe UI matches the supplied interface; monospace is limited to SAP identifier entry. |
| R-07 grids | PASS | No decorative background grid. |
| R-08 arrows | PASS | Only the actual ordered LP workflow uses arrows. |
| R-09 badges | PASS | Plain report status text describes the current state; no promotional badges. |
| R-10 glass | PASS | None. |
| R-12 shadows | PASS | Only the temporary processing surface has a shadow, to distinguish its overlay position. |
| R-13 glow | PASS | None. |
| R-14 repetition | PASS | Two panels have distinct source/result roles and different widths; there is no feature-card grid on the tool page. |
| R-19 motion | PASS | No animations; elapsed time is plain text. |
| R-22 illustrations | PASS | None. |

### Liveliness

| Check | Status | Evidence |
| --- | --- | --- |
| Declared dials | PASS | ENERGY 1 / RHYTHM 2 / MOTION 0. |
| Dials reflected | PASS | Quiet source-tool interface, source/result width hierarchy, no animation. |
| Focal point | PASS | Prepare is the primary input action; export becomes available after successful validation. |
| Structural whitespace | PASS | Intro, inputs, validation tables, notices and downloads have distinct spacing. |
| Deliberate accent | PASS | Gold separator retains the supplied header identity. |
| Identity motif | PASS | Source DACHSER header, ordered LP profiles and shipment-reference tables repeat the real tool vocabulary. |
| Prior design read | PASS | Existing `D:\OSHIO\dachser-tool\index.html` inspected and retained as the direction. |

### Craftsmanship and quality locks

| Check | Status | Evidence |
| --- | --- | --- |
| C-1 intention | PASS | Layout, color, typography, spacing and overlay choices are explained in the design read. |
| C-2 completeness | PASS | Browser exercised every control and all download targets. |
| C-3 composition | PASS | Each section serves selecting, checking or downloading DACHSER data. |
| C-4 resilience | PASS | Responsive layouts, validation failures, cancel/retry, network retry, and native keyboard controls checked. |
| C-5 evidence | PASS | Live report values, synthetic screenshots, and recorded test results; no fabricated proof. |
| R-05 structure | PASS | Actual preparation workflow retained; no marketing-page sections. |
| R-11 radius | PASS | Four-pixel radius on controls and processing panel; square worksheet surfaces. |
| R-15 actions | PASS | Labels explicitly name prepare, cancel, Excel and report downloads. |
| R-16 copy | PASS | Operational wording from the supplied tool; no promotional claims. |
| R-20 specificity | PASS | DACHSER-specific invoices, references, reconciliation and LP profiles are the page content. |
| R-21 light surface | PASS | Source tool's light spreadsheet workspace retained. |
| R-29 palette | PASS | Navy, neutral paper/ink, and gold identity accent; warning/error colors indicate validation state. |
| R-30 originality | PASS | Uses the user's supplied tool as the reference. |
| R-31 decisions | PASS | Major visual decisions have a stated workflow or source-identity purpose. |
