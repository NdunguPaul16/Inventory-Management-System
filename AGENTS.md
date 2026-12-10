# Inventory inc development instructions

Inventory inc is a small-business management system and a learning project. Preserve its React, Express, MongoDB/Mongoose, shared Zod, RBAC, audit and FIFO architecture. Prefer clear workflows and simple changes; do not expand the approved phase without agreement.

Keep development, staging and production separate. Never print secrets or complete database URIs. Do not connect to production or run migrations without explicit authorization. Enforce authorization in the backend, validate at the API boundary, transact related writes, and preserve audit and FIFO integrity.

Use accessible plain-language UI, responsive layouts, useful empty/loading/error states, and existing design patterns. Keep documentation current with what is planned, implemented, verified, manually accepted and released. Explain material engineering decisions in beginner-friendly terms and record dated progress in the development journal.

Preserve local work and branch boundaries. Do not push, merge, rebase, delete branches or discard changes unless specifically authorized. Never stage unrelated files. Run the established checks for requested work and report exact results; do not claim production readiness without verified release evidence.
