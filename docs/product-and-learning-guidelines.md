# Inventory inc product and development guidelines

Inventory inc is a modular, affordable and secure business system for small and growing Kenyan businesses, including retailers, wholesalers, bakeries, manufacturers and distributors. It is also a practical software-engineering learning project. Favor commercially useful features with understandable workflows, KES support and a path to KRA/eTIMS integration.

## Product principles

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
