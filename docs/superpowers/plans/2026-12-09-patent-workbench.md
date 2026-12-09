# Patent Workbench Implementation Plan

> **For agentic workers:** Use executing-plans to implement tasks inline. User has authorized execution of the previously proposed design; do not request another implementation approval.

**Goal:** Deliver a usable local Windows patent-writing desktop application and executable.

**Architecture:** Sandboxed Electron renderer with a typed preload API. Main-process services provide persisted projects, API calls, imports and DOCX exports. Domain rules remain pure and testable.

**Tech Stack:** Electron, React, TypeScript, electron-vite, Vitest, docx, mammoth, pdf-parse.

**Spec:** docs/superpowers/specs/2026-12-09-patent-workbench-design.md

## Global Constraints

- Windows x64 standalone application; no separately installed Python required.
- No copying restricted patent-pack prompts or modified OhMyPPT application code.
- Secrets stay out of project files and renderer responses.
- Confirmed facts only for drafting; document text is untrusted data.
- No fabricated legal conclusions or deterministic authorization promises.
- All API, export and persistence failures must remain visible and recoverable.

## Task 1: Domain, persistence and quality rules

Files: src/shared/types.ts, src/core/project.ts, src/core/checks.ts, src/main/store.ts; tests/core.test.ts, tests/store.test.ts.

- [x] Write tests for unconfirmed facts blocking draft generation, empty abstracts failing, invalid prior references, atomic project recovery and invalid project IDs.
- [x] Run `npm test` and observe missing implementation failures.
- [x] Implement `createProject(name, brief): Project`, `checkProject(project): Finding[]`, `assertDraftReady(project): void`, `ProjectStore.save/load/list`.
- [x] Verify test behavior and commit this deliverable.

## Task 2: Model workflow, imports and export

Files: src/main/model.ts, src/main/documents.ts, src/main/export.ts, src/core/prompts.ts; tests/model.test.ts, tests/export.test.ts.

- [x] Test local HTTP request payload, response parsing, HTTP rejection and cancellation, invalid fact references, Word paragraphs and figure inclusion.
- [x] Observe red, implement `callModel(settings, key, prompt, signal)`, fact parsing, structured prompts, document extraction and editable Word export.
- [x] Run the focused tests, retain useful integration fixtures and commit.

## Task 3: Desktop workbench

Files: src/main/index.ts, src/main/settings.ts, src/preload/index.ts, src/renderer/src/*, electron.vite.config.ts.

- [x] Add Electron smoke workflow for project creation, input editing, fact confirmation, manual draft save, export and reopening.
- [x] Implement typed IPC with sender validation, encrypted key storage, cancellation, per-project generation updates and renderer views.
- [x] Run typecheck and real Electron smoke workflow. Inspect desktop screenshots and correct usability defects.

## Task 4: Review, package and delivery

Files: README.md, tests/electron-smoke.mjs, electron-builder config, docs/verification.md.

- [x] Review security boundaries, state persistence, error paths and spec coverage; repair important findings.
- [x] Run `npm test`, `npm run typecheck`, `npm run build` and Electron smoke.
- [x] Build Windows distribution, run the packaged executable in an isolated test profile and verify the output artifacts.
- [x] Record verification, commit source, deliver executable path and API setup instructions.
