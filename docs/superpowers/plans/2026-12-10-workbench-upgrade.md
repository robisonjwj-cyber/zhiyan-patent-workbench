# Workbench0.3.0 Implementation Plan

> **For agentic workers:** Use subagent-driven-development for scoped independent implementations and fresh review. User has approved execution; proceed continuously.

**Goal:** Batch-confirm facts, copy correct MCP configs natively, and produce editable source-grounded patent figures.
**Architecture:** Root owns shared contracts, IPC/store/export/workflow integration and release. Isolated modules provide fact controls, MCP configuration, figure engines and figure editor. Existing project schemas remain compatible.
**Tech Stack:** Electron/React/TS, ELK, React Flow, RDKit.js, Ketcher standalone, Plotly.js; NAPI rasterization.
**Spec:** docs/superpowers/specs/2026-12-10-workbench-upgrade.md

## Global Constraints

- Preserve user data/settings and previous executables. Use isolated temporary profiles and localhost models in tests; zero real API calls.
- Batch confirmation preserves evidence issues and verification; graph labels/formulas/series require source or explicit user input.
- Codex TOML and WorkBuddy streamableHttp JSON use current endpoint/token. No user Agent configuration mutation.
- No Python runtime dependency. FreeCAD is a future optional extension.
- Root owns src/shared/types.ts, src/main/{index,store,service,workflow,export}.ts, preload, workspace integration, package and release files.

## Task1 — fact controls

Files: new src/core/fact-confirmation.ts, src/renderer/src/fact-batch.tsx, tests/fact-confirmation.test.ts.
Interface: parseFactSelection(input:string,count:number):number[] returns zero-based indices; updateFactConfirmation(facts:Fact[],indices:number[],confirmed:boolean):Fact[]. FactBatch({project,edit,disabled}) uses normal project edit callback.

- [x] Write and run failing tests: `expect(parseFactSelection('1,3,8-10',12)).toEqual([0,2,7,8,9])`; malformed/out-of-range inputs reject; updating confirmed retains unmatched/issue/source values and does not mutate original.
- [x] Implement parser, two-step all/selected confirmation and cancel controls with counts and anomaly explanation.
- [x] Root mounts toolbar in Materials; review/test round validates actual bulk operation and persistence.

## Task2 — client-specific MCP configuration

Files: new src/core/mcp-config.ts, tests/mcp-config.test.ts; modify src/renderer/src/mcp-panel.tsx. Root owns copyMcpConfig IPC.
Interface: McpClient='codex'|'workbuddy'; buildMcpClientConfig(status:McpStatus,client:McpClient):string. DesktopAPI.copyMcpConfig(client):Promise<void>.

- [x] Failing tests check JSON parse/type/url/Authorization and TOML section/header escaping; disabled/missing status rejects.
- [x] Implement config selector, native copy, manual selection and client-specific steps. Clear old copy error on success.
- [x] Root registers IPC using current status, imports Electron clipboard, then real Electron test compares clipboard content and restores previous common formats.

## Task3 — structured figure rendering

Files: src/shared/figure-types.ts (root contract), new src/main/figure-renderer.ts, tests/figure-renderer.test.ts.
Interface: renderFigure(spec:FigureSpec):Promise<Figure>; layoutFigure(spec:GraphFigureSpec):Promise<GraphFigureSpec>. Specs are validated by figureSpecSchema. Figure retains optional spec.

- [x] Failing tests for flow branches, apparatus numbering, long-flow wrapping, invalid references, real RDKit chemistry and invalid structure, chart numeric preservation; SVG contains full text and no arbitrary scripts.
- [x] Render via ELK/source-defined primitives/RDKit and high-resolution raster; retain source spec. Preserve valid node positions for editing.
- [x] Root integrates schema and render IPC, verifies native/WASM assets in package and reviews real outputs.

## Task4 — figure editor

Files: new renderer figure-studio.tsx and subordinate figure modules/styles. No edits to workspace/App/shared/root files.
Interface: FigureStudio({project,figure?,onSave:(figure:Figure)=>void,onClose:()=>void}); consumes renderFigure/layoutFigure DesktopAPI.

- [x] Use React Flow for editable graph nodes/edges, shapes/direction and autolayout; preserve loaded spec. Chart CSV input must validate finite paired numbers and preserve data; Plotly export generates SVG/PNG.
- [x] Use local Ketcher + SMILES/MOL input and live RDKit output; no remote CDN or mandatory service. Handle invalid input without replacing previous figure.
- [x] Root adds new/edit/export UI entry points; tests create/edit all four kinds, compare saved spec/data, and inspect screenshots.

## Task5 — automatic planning and exports

Root files: core/workflow-prompts.ts, main/service.ts, workflow.ts, export.ts; tests/workflow.test.ts, export tests.

- [x] Add figurePlan stage schema with sourceFactIds; reject unknown sources and unsupported numeric labels. Accept flow/apparatus plans from evidence; chemical requires literal structure in source; do not accept AI-invented chart data.
- [x] Render suitable plans after claims; keep original figures and prior checkpoints. Invalid planning logs the reason and leaves figures for manual completion; it does not infer a new flow order from model-written innovation steps. No successful figure checkpoint before a valid result or honest no-applicable-figure conclusion.
- [x] Word figures get independent pages, source JSON/SVG and PDF export use local trusted rendering with no script-bearing arbitrary SVG. Add figure/number/source consistency checks.

## Task6 — review and release

- [x] Run all unit/type checks; real Electron0.3 feature smoke, previous automation/sync/deletion regressions and official MCP client. Native clipboard success is explicitly exercised.
- [x] Inspect four figure types and Word/PDF at page scale. Verify no loss of raw data, wrong atom bonds, clipped text or private Key in exports.
- [x] Lock packages/licenses; bundle assets; package0.3.0, verify packaged source and all key flows, portable startup; publish local exe/README/release manifest and commit. No remote publishing.

Release validation is recorded in docs/releases/0.3.0.md and release/release-info.json. FreeCAD remains explicitly optional/future; automatic invalid plans leave a clearly logged gap instead of inventing geometry or measurements.
