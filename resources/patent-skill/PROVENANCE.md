# Bundled patent skill resources

Upstream package: `patent-disclosure-skill`, installed version **4.1.0** (version from its root SKILL.md). Snapshot date: 2026-12-09. Copyright (c) 2026 handsomestWei. License: **MIT**, full license in `LICENSE`.

Source: the locally installed package at `C:/Users/robis/.codex/skills/patent-disclosure-skill`. It contains no Git metadata; a repository URL or commit cannot be attested from this installation and is deliberately not invented. `originals/` contains byte-for-byte copies from `skills/patent-disclosure/prompts/`, with the same relative names below. No Python code or dependencies are required by the workbench adapter.

| Resource | SHA-256 of original copied bytes |
| --- | --- |
| LICENSE | D9329AE3B2DE58AEBAA015D8D1570513D48F1702318E6423896A4620845AB798 |
| project_scan.md | DADC8F986DC5784121160ED7DDD0CB81BC8FCA513D51D802411B78C0835C0054 |
| invention/patent_points_analyzer.md | 9F43338C9336600CB6C45FA476EDB854165544A0CBE28DAA92E19CA6EAAB45D9 |
| invention/disclosure_builder.md | 4F5995996FF6F3E048F248C62096E698325F96357D2ACC9E6DBED376C8DA3662 |
| disclosure_self_check.md | 7AB072D5AF19A7152D0D9A2B7AA6A66C6A33D8D9DC627D353071150D51311DA9 |
| prior_art_search.md | 7572D3BFE61CF4A8E9D19E0CE2217BE5A0BFB2FE3DD9D7DBA502F78582FFAB76 |
| invention/template_reference.md | C94F2C4DFB2C58B6E5AD4E443544639A671A535026E364A47C0707C4253BD733 |

`rules/` holds selected excerpts and shortened adaptations of these six originals, retaining their provenance labels. These are imported as Vite raw text by `src/core/workflow-prompts.ts` and incorporated in the stage-specific model prompts. The original installation is never modified. This adapter selects writing and evidence rules; the upstream command execution, CAD installation, agent confirmation, and filesystem workflow instructions are reference material, not executable product behavior.

Adapter modifications: exactly three title candidates; document-level own/reference/draft/unknown provenance; matched machine evidence remains unconfirmed; fact text is checked for unsupported signed numeric/unit and formula atoms against the actual located quote; generation receives compact original quote context and complete fact text; public papers inform prior art and never automatically become the applicant's invention; chemistry/materials preparation and experiment support replace a forced software method/system template; unsupported parameters, experiments, mechanisms, and comparisons are explicit placeholders. These checks do not establish qualitative entailment or ownership. Search is optional and must honestly report unavailable tools or unverified citations. Only appropriate supported figures are described.

The distributed application must include this directory (in addition to the compiled excerpt strings). Its licensing notices are independent of the application's own license.
