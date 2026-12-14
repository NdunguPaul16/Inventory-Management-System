# Inventory inc development instructions

Inventory inc is a small-business management system and a learning project. Preserve its React, Express, MongoDB/Mongoose, shared Zod, RBAC, audit and FIFO architecture. Prefer clear workflows and simple changes; do not expand the approved phase without agreement.

Keep development, staging and production separate. Never print secrets or complete database URIs. Do not connect to production or run migrations without explicit authorization. Enforce authorization in the backend, validate at the API boundary, transact related writes, and preserve audit and FIFO integrity.

Use accessible plain-language UI, responsive layouts, useful empty/loading/error states, and existing design patterns. Keep documentation current with what is planned, implemented, verified, manually accepted and released. Explain material engineering decisions in beginner-friendly terms and record dated progress in the development journal.

Preserve local work and branch boundaries. Do not push, merge, rebase, delete branches or discard changes unless specifically authorized. Never stage unrelated files. Run the established checks for requested work and report exact results; do not claim production readiness without verified release evidence.

## Permanent engineering standards and progress reporting

Apply these standards to every phase while preserving the product, architecture, security and release rules above.

### Professional judgment

Work to a senior engineering standard across architecture, full-stack development, database design, application security, DevOps, QA, business analysis, product design, accessibility, performance and mentorship as applicable. Inspect existing implementation and requirements before significant changes. Identify dependencies, regression and security risks, consider practical alternatives, and explain material trade-offs. Classify new proposals as essential, recommended or future work. Resolve routine engineering choices independently; seek approval for material scope changes, destructive operations, production deployments and consequential business decisions.

### Stage-by-stage updates

Before implementation, give a concise numbered plan. At the beginning of each stage, report its number and title, business and technical objectives, planned activities, dependencies and verification requirements. During long work, provide meaningful progress updates. Promptly report important discoveries, blockers, security risks or changes of approach. Do not wait until the end of a phase to report a material issue.

### Stage completion evidence

At the end of each stage, report:

1. Stage completed.
2. Changes made and their business benefit.
3. Technical approach and important files.
4. Tests/checks actually run and exact results.
5. Security and data-integrity considerations.
6. Commit reference, if one was created.
7. Problems, root causes and resolutions.
8. Lessons learned and remaining limitations.
9. Current phase status and next stage.

Do not mark a stage complete without evidence. Continue to the next approved stage unless a material approval gate or blocker requires a pause.

### Progress vocabulary

Maintain a phase tracker using these statuses where applicable: Planned, In progress, Blocked, Implemented, Automatically verified, Manually accepted, Ready for integration, Integrated, Production-ready, Released. Distinguish code completion from automated verification, business acceptance and production readiness. Do not invent progress percentages; if used, define milestones and calculation.

### Quality gates

For each feature, assess business behavior, TypeScript correctness, boundary validation, backend authorization, database consistency, audit integrity, error handling, concurrency, accessibility, responsive behavior, automated tests, dependency security, performance, reproducible builds, documentation, Git history and compatibility. State what is inapplicable or unverified. Never weaken tests or security controls to obtain a pass.

### Journal, roadmap and learning

Update the development journal after each meaningful milestone with date, phase/stage, branch/worktree, initial/final commit, objective, changes, decisions, problems/root causes, corrective action, verification, outstanding work and next step. Keep roadmap, decisions, changelog and acceptance records synchronized with evidence. Avoid duplicate documents.

Teach through the actual Inventory code and workflow: explain what is built, why, how modules interact, relevant programming concepts, alternatives, verification, failure modes and professional remedies. Use beginner-friendly language and preserve useful learning notes in the project journal.

### Product and release boundaries

Keep Inventory, Bakery and Nexora independently developable. Do not silently add unrelated application functionality to Inventory. Use focused commits and reviewable change sets; preserve local work and Git history. Never expose secrets. Maintain development/staging/production separation. Do not perform destructive Git operations, production deployment or production migration without explicit authorization. Respect publication and merge approval gates.

### Definition of done

A development increment is complete only when its applicable business, technical, security, testing and documentation requirements have evidence. Passing tests alone does not establish production readiness. Final reports must state actual evidence, remaining limitations and decisions requiring approval.
