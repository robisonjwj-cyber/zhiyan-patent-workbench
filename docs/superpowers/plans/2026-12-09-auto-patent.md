# Auto Patent Implementation Plan

> Use subagent-driven-development for independent evidence, MCP and UI tasks; root integrates the shared service and workflow engine. User already approved implementation.

**Goal:** Import one or several documents and automatically produce a traceable editable patent draft.
**Architecture:** Shared typed domain and services; chunked evidence extraction; checkpointed jobs; GUI and authenticated MCP use the same service.
**Tech Stack:** Existing Electron/React/TypeScript, official MCP SDK, bundled MIT skill resources.
**Spec:** docs/superpowers/specs/2026-12-09-auto-patent-design.md

## Global Constraints

- Preserve existing project compatibility, source evidence and secret encryption.
- Unmatched or reference-only invented facts cannot become confirmed invention evidence.
- Retain partial extraction and interrupted work; no silent full-result discard.
- No user API calls in automated tests; no changes to installed skills.
- MCP disabled by default, loopback authenticated, no API-key exposure.

## Task 1 — evidence and skill prompts

Files: src/core/evidence.ts, src/core/workflow-prompts.ts, resources/patent-skill/*, tests/evidence.test.ts.
Interface: segmentDocuments(documents, brief) → SourceSegment[]; parseEvidence(raw, segments) → {facts,issues}; normalizeEvidenceText(text) → string; buildWorkflowPrompt(project,stage,segments?) → string.
- [x] Write tests for PDF ligatures/hyphenation, invalid numeric quotes quarantined, partial successful batch retained and stable segment ids.
- [x] Run focused tests red, implement normalization/segment lookup and cited skill prompt integration.
- [x] Self-review boundaries, run tests, receive task review.

## Task 2 — shared workflow and jobs

Files: src/shared/types.ts, src/core/project.ts, src/core/checks.ts, src/main/{store,settings,model,documents,service,workflow,export}.ts; tests/{workflow,model,core,store}.test.ts.
- [x] Write behavior tests for untitled creation, auto draft without forged confirmation, per-stage saving/cancel/resume, original draft preservation and source-role handling.
- [x] Implement types and backwards-compatible schema, model metadata and timeout handling, job/service APIs.
- [x] Connect deterministic flow rendering and Word review report, preserve partial outputs separately, verify integration tests.

## Task 3 — MCP

Files: src/main/mcp.ts, tests/mcp.test.ts; root wires main/service.
Interface: McpController({invoke(tool,args), dataRoot}) with start/stop/status, public McpStatus. Tools use same service jobs.
- [x] Exercise official client initialization/list/call against real loopback HTTP server.
- [x] Validate unauthorized/origin rejection and absence of provider secrets, job result shape and lifecycle stop.
- [x] Implement SDK server and config display; receive task review.

## Task 4 — desktop UI and integration

Files: src/renderer/src/{App,workspace,settings,automation,mcp-panel}.tsx, src/renderer/src/style.css; root owns preload/main.
- [x] Add optional title creation, title batches/manual edit, source roles, extraction issues, auto progress/resume and capability settings.
- [x] Wire native File drop via typed preload and shared import path, persist before actions and guard concurrent external updates.
- [x] Run real desktop workflow with long/mixed files and simulated quote mismatch; review screenshots.

## Task 5 — end-to-end and release

- [x] Review task outputs and whole change, resolve important findings.
- [x] Run all unit/integration tests, typecheck/build, GUI automatic flow, MCP external-client flow and packaged startup.
- [x] Package0.2.0, record manifest, docs and commit. Preserve previous releases.
