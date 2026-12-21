# Inventory inc development instructions

Inventory inc is a small-business management system and a learning project. Preserve its React, Express, MongoDB/Mongoose, shared Zod, RBAC, audit and FIFO architecture. Prefer clear workflows and simple changes; do not expand the approved phase without agreement.

Keep development, staging and production separate. Never print secrets or complete database URIs. Do not connect to production or run migrations without explicit authorization. Enforce authorization in the backend, validate at the API boundary, transact related writes, and preserve audit and FIFO integrity.

Use accessible plain-language UI, responsive layouts, useful empty/loading/error states, and existing design patterns. Keep documentation current with what is planned, implemented, verified, manually accepted and released. Explain material engineering decisions in beginner-friendly terms and record dated progress in the development journal.

Preserve local work and branch boundaries. Use the standing publication policy below for verified non-production work. Merges, rebases, deleting branches and discarding changes require separate authorization. Never stage unrelated files. Run the established checks for requested work and report exact results; do not claim production readiness without verified release evidence.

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

Keep Inventory, Bakery and Nexora independently developable. Do not silently add unrelated application functionality to Inventory. Use focused commits and reviewable change sets; preserve local work and Git history. Never expose secrets. Maintain development/staging/production separation. Do not perform destructive Git operations, production deployment or production migration without explicit authorization. Respect the publication preflight and separate merge approval gate.

### Definition of done

A development increment is complete only when its applicable business, technical, security, testing and documentation requirements have evidence. Passing tests alone does not establish production readiness. Final reports must state actual evidence, remaining limitations and decisions requiring approval.

## Standing GitHub publication policy (owner revision, 18 December 2026)

Routine development, bug fixes, tests, dependency remediation, documentation, focused commits and eligible development pushes have standing approval. Do not request separate approvals for these. Material business-rule changes, paid services, hosting or production changes, production deployment, destructive operations, persistent migrations, merging into the base and removal of historical branches, checkpoints, worktrees or archives need separate approval. Never force-push or rewrite published history.

Retain prior passing evidence while still applicable. For a repeat, record the reason, what changed, which evidence is affected and the smallest sufficient check. Run focused regressions during development and the full applicable quality suite before a significant publication or integration. Never weaken tests. Prefer editable formulas in future calculated Excel exports and preserve authoritative recorded values. Do not expand exports ahead of category acceptance.

The owner authorizes focused local commits and normal fast-forward publication of verified Inventory inc increments to appropriate non-production branches in NdunguPaul16/Inventory-Management-System. Publish completed work promptly after the checks below. For Stage 12 use integration/phase-3.1-release-candidate and keep PR #2 open and draft against dfstock. The local branch with the destination name may contain private history. Use the exact reviewed SHA and an explicit destination ref.

1. Run doctor, applicable suites, type checks, lint, format, builds, audits and relevant isolated recovery and browser checks. Fix failures without weakening assertions. Update the journal, acceptance record, roadmap, learning notes and decisions. Keep incomplete work clearly marked on a development branch.
2. Fetch and verify the remote, PR, target, worktrees, exact outgoing commits, author metadata, paths, intermediate diffs and final tree. Exclude private or mixed ancestors, checkpoints, secrets, machine configuration, business data, backups and unrelated projects. Preserve originals and prepare a separate clean candidate if needed.
3. Check production isolation on each publication. Reuse documented provider mapping, automation and preview evidence while valid. Recheck live settings if deployment files, branch mappings, environment, automation, provider notices or other material circumstances change. Avoid repeated dashboard requests without a technical reason. If isolation is uncertain, pause only publication, explain the specific risk and continue local work. Require a clean publishing worktree and fast-forward ancestry. Push only the reviewed ref.
4. Verify the remote SHA and PR state after publication. Monitor both CI events, investigate failures, update the existing PR description and journal, and report the evidence. Distinguish local work, published SHAs and blocked work. Include links, tests, business value, security, technical lessons, remaining risks and next steps.

This authorization covers ordinary development publication only. Merging, production deployment, persistent migrations, destructive data operations, paid infrastructure, hosting changes and deleting branches or archives require separate owner authorization. Keep sensitive operational information private. Significant redesign and changes to business rules still require review.


## Permanent product design and usability standard

The owner-approved product direction is **balanced: simple but professional**, serving **both small businesses and growing enterprises**. Apply the complete standard in `docs/product-design-principles.md` to every feature, screen, workflow, acceptance review and roadmap proposal.

In practice:
- Keep the product powerful underneath and simple at the point of use.
- Use progressive disclosure: essential information first, advanced options available but not dominant.
- Design around user tasks with plain business language, safe visible defaults, minimal necessary fields and clear next steps.
- Keep primary navigation compact and role-relevant; do not expose backend internals as everyday user concepts.
- Provide clear empty, loading, success and actionable error states; retain input after recoverable errors.
- Make dashboards action-oriented, permissions-aware, accessible and responsive.
- Design one coherent product for small businesses and growing teams; adapt detail through permissions and context, not duplicated products.
- Never weaken backend RBAC, approval, audit, FIFO, financial or data-integrity controls to simplify the interface.
- Treat usability as an acceptance requirement, not a cosmetic final pass. Test material workflows with representative users and fictional data where practical; report evidence honestly.
- Record material exceptions and usability decisions in the decisions log. Add improvements to the roadmap without silently expanding the currently approved phase.

The design preference does not authorize changes to business rules, permissions, data models, deployment or production systems. Follow the existing phase and approval boundaries.
