# Inventory inc product and development guidelines

Inventory inc is a modular, affordable and secure business system for small and growing Kenyan businesses, including retailers, wholesalers, bakeries, manufacturers and distributors. It is also a practical software-engineering learning project. Favor commercially useful features with understandable workflows, KES support and a path to KRA/eTIMS integration.

## Product principles

- Standard Business and Compact Business configure authorization within one Inventory product. Keep the same implemented and planned modules in both. Access follows each account's permissions and applicable business safeguards. Never gate a module by configuration or treat a hidden navigation link as a scope decision.
- Maintain [traceability from the specification through every roadmap phase](02-development-phases.md). Prioritize completing a functional business workflow and its acceptance. Reuse the existing access checks before introducing more configuration.

- Keep common work simple, use plain business language, sensible defaults, progressive disclosure and responsive accessible screens.
- Preserve data integrity, backend authorization, auditability, transactions and the FIFO inventory ledger.
- Prefer the existing TypeScript monorepo, shared Zod contracts and independently understandable business modules. Avoid premature optimization, microservices and unnecessary dependencies.
- Consider operating cost, reliability, maintainability, small-business workflows and gradual growth.
- Treat unrelated improvements as proposals: **Essential now**, **Recommended soon**, or **Future enhancement**. Implement only improvements within approved scope.

## Learning and evidence

Explain material changes through the actual files and workflows: business problem, architecture, database/API/UI interaction, important concepts, alternatives, tests and practical takeaways. Keep product requirements, architecture, roadmap, decisions, changelog, learning notes, test evidence, release gates and open issues accurate. Distinguish planned, implemented, automatically verified, manually accepted, production-ready and released.

Maintain `docs/development-journal.md` with dated milestones, root causes, resolutions, verification and next steps. Update relevant phase docs as work progresses. A feature is not complete merely because code exists.

## Improvement backlog

### Essential now

- Complete and verify supplier management on its isolated feature branch.
- Resolve Phase 2 release and production gates independently before promotion.

### Recommended soon

- Establish supplier index migration readiness and a manual staging acceptance run.
- Refresh the roadmap and handover dates as evidence changes.

### Future enhancement proposals

- Role-based dashboards, mobile stock operations, barcode scanning, low-stock/expiry alerts, Excel import/export, simple/advanced feature visibility, recipe-based manufacturing and business intelligence.

These are proposals, not authorization to implement outside the active phase.

## Controlled publication and learning records

Under the 18 December 2026 revision, routine development, fixes, testing, dependency remediation, documentation, focused commits and eligible candidate publication proceed under [standing authorization](../AGENTS.md). Use the exact reviewed SHA, a clean checkout, a normal fast-forward and the existing draft PR. Preserve original history. Confirm remote state and production isolation. Use documented provider evidence until deployment files, environment, automation, branch mappings or other material conditions change. If uncertain, pause publication alone and continue local work. No repeated dashboard requests without a technical reason.

Keep each milestone's status and passing evidence. Explain why a repeat is necessary, what changed, the affected evidence and the minimum recheck. Run focused regressions during development and complete applicable checks before significant publication. For future Excel calculations use editable formulas where appropriate and preserve authoritative accounting records. Further spreadsheet scope follows category acceptance. Material business rules, live migrations, destructive operations, infrastructure changes, paid services, merger into the base and historical cleanup require separate approval.

After a push, independently confirm the SHA on GitHub, monitor push and PR checks and update the draft PR and journal. Report the business outcome, key files and controls, actual results, local and verified published hashes, links, CI evidence, work still local and why, lessons and next improvements. Keep small usability fixes separate from architectural and business decisions. Publication never authorizes production, merging, live database changes, paid services or changes to hosting.
