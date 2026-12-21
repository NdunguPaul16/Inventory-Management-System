# Purchasing authorization for a small business

## Phase 3.2H.3R · 21 December 2026

**Decision requested.** Keep Standard as the operational code path. Consider Compact only after approving the design, verifying independent control of the proposed accounts and testing an integrated implementation. This is a design and disposable experiment. There is no Compact setting, operational grant, installer or migration.

### A. What the current application enforces

At `0155b57`, the [contracts](../shared/src/purchasing-access.ts) define the grantable operator profiles. [Enrollment](../backend/src/modules/purchases/enrollment.ts) checks a dedicated non-system role, reloads the requester and candidate, validates an active warehouse and writes the decision with the audit event. Requests and decisions have separate permissions. An active grant uses one operator document in `purchase_authorities`. Approval, withdrawal and renewal end operator sessions.

[Order access](../backend/src/modules/purchases/authority.ts) rechecks the session, current user, single role, matching literal grants, distinct controller IDs and live warehouse. The general wildcard and assignment-editor permissions do not pass these checks. Order access checks the stored controller identifiers, without repeating the entire controller qualification process at each order. The lower-level order engine supports separately reserved actions. The enrollment API cannot grant them. Keep testing this distinction.

[Order writes](../backend/src/modules/purchases/service.ts) check the latest version, remember every creator, editor and submitter, and serialize against withdrawal using a shared authority write. The order, revision and audit commit together. Submission reserves a number. There is no stock posting. The participant list contains account IDs. A replacement login belonging to the same human needs an additional historical ownership check.

The [user service](../backend/src/modules/users/service.ts) blocks generic protected assignments and password resets, checks the last administrator and protects first setup with a lock. [Role](../backend/src/modules/roles/service.ts), user and [location](../backend/src/modules/inventory/locations/service.ts) changes invalidate affected grants or pending requests. Losing requester rights cancels outstanding requests. An already approved grant does not automatically expire when its access reviewer leaves. Access has no company-level approved-site list, verified person directory, controller commissioning workflow or expiring delegation. Recovery of the original administrator is a [separate procedure](local-development.md). No persistent roles, grants or people were inspected in this assessment.

### B. Staffing and cost

| Model | Distinct ongoing people | Sign-ins | Daily work and cost | Main exposure and implementation |
| --- | ---: | ---: | --- | --- |
| Standard | 5 | 5 | Separate administrator and four purchasing holders. More coordination, simplest if already staffed | Existing code and storage. Verify independence and the approved site privately. Retain all current checks |
| Compact, proposed | 4 | 5 | Administrator also requests access using a second sign-in. One independent access reviewer can be part-time or external. Buyer and independent order reviewer remain separate | Lower staffing requirement, more identity, delegation and recovery controls. Additional review time and possible external fees |
| Single-owner, unavailable | 1 owner alone is insufficient | None proposed | No independent approval with one person | No activation, grant, migration or fallback. Future design needs an independent human decision |

Counting assumes no extra internal administrator and no shared credentials. Compact needs four people in ongoing operations. This design also calls for a neutral, non-roster commissioning witness at setup and sensitive recovery. Count that additional person and any fee when planning. Four people alone cannot supply that external assurance. A business with three staff could use a fourth, external access reviewer. It still needs four independent participants. Outsourcing means neither permanent administrative access nor an exemption from checks.

**Why stop at four?** A requester who can decide access can manufacture authority. A controller who prepares or decides orders would influence the appointment of their own counterparty. Cross-approving each other's privileges recreates the same risk across two steps. Giving an administrator financial decisions adds identity-recovery leverage. Splitting one person's logins never increases the independent headcount. The sole permitted overlap is administration with constrained request coordination in Compact.

#### Permission and responsibility matrix

| Duty | Literal grant on that login | Standard | Compact | Limits |
| --- | --- | --- | --- | --- |
| Administrator | Existing system `*` | Person A | Person A, normal login | General administration only. No protected purchasing or policy change |
| Access coordinator | `purchasing.access.request` | B | A, separate non-system login | Propose a named operator at an approved site or withdraw. Requires independent delegation in Compact |
| Access reviewer | `purchasing.access.review` | C | B, possibly external | Verify the proposed grant, decline, withdraw or independently review renewal. No orders or generic assignment editing |
| Buyer | `purchasing.orders.read`, `purchasing.drafts.create`, `purchasing.drafts.edit`, `purchasing.orders.submit` | D | C | Prepare and submit for the approved site only |
| Independent order reviewer | `purchasing.orders.read`, `purchasing.orders.approve`, `purchasing.orders.reject` | E | D, potentially owner or manager | Decide the exact submitted version prepared entirely by others |

A role is necessary but insufficient. Each account holds one role. No operator can administer assignments. Keep cancellation, purchase activity history, export and the single-owner exception unassigned or disabled. No supplier, payment, receiving or extra financial powers are bundled with these duties.

#### Incompatible duties for the same human across all logins

| Duty | Administrator or assignment editor | Coordinator | Access reviewer | Buyer | Order reviewer |
| --- | --- | --- | --- | --- | --- |
| Administrator or assignment editor | — | Compact exception only for the named administrator | Never | Never | Never |
| Coordinator | As above | — | Never | Never | Never |
| Access reviewer | Never | Never | — | Never | Never |
| Buyer | Never | Never | Never | — | Never |
| Order reviewer | Never | Never | Never | Never | — |

No exception on a single login. The additional coordinator login has no wildcard. Ordinary editors cannot create a control grant, change its holder, replace a protected credential or release a suspension. Even the approved coordinator cannot appoint or recover the reviewer.

### C. Trust and lifecycle

1. **Commission.** Start locked. The business records the chosen model, roles, named people, independent reviewer, authorized site IDs and expiry in an approved mandate. A neutral verifier outside the roster checks identity ownership, conflicts, independent custody of credentials and the business's authority to appoint those people. Require a second independent organizational signatory for commissioning, excluding the beneficiary of the decision. A person cannot attest their own powers. Record evidence references and scope, never credentials or identity documents in the journal. No standing superuser or reset endpoint. Missing proof means no activation.
2. **Provision.** A future controlled tool must verify that mandate, correct target, baseline, recovery readiness and exact new identities. Provision separate credentials through private handoff and verified first use. Bind account IDs, including any aliases, to stable non-reusable person references. Lock protected recovery and role reassignment. Establish the access reviewer through commissioning, never by nomination from the coordinator or operators. Have that reviewer independently authorize only the pre-verified coordinator, named operator candidates, sites, dates and policy version. The administrator's normal session cannot switch into this duty. Require fresh authentication and strong second-factor verification for privileged decisions before live use.
3. **Enroll.** The coordinator chooses an eligible Buyer or order reviewer and one approved active warehouse. A different access reviewer verifies person, site, exact duties, absence of conflicts and request version. Approval, authority and security event commit atomically. Decline or failure leaves no new authority. No grant to the coordinator, their aliases, the access reviewer or any other controller. The only permitted authority direction is commissioning to reviewer, reviewer to fixed coordinator, and independently checked requests to operators. No delegation chain or operator-to-controller edge.
4. **Operate.** Recheck current session, active account, exact role, independent people, approved mandate and site on every protected request. Require the current policy version and eligible independent reviewers. Missing, expired or suspended authority blocks the affected work. A reviewer being offline leaves a decision pending. It never authorizes another person's decision. Approval checks all maker person references across all revisions, including prior accounts. Unknown ownership, stale terms or changed version blocks approval. Order creation and submission have no receiving effect.
5. **Withdraw.** Either eligible controller can stop access immediately without waiting for the other. If a reviewer is unavailable retain a controlled suspension path via account deactivation. Deny new protected actions, invalidate sessions and pending reviews, advance the authority version and log the change. Investigate independently after suspension. A concurrent decision must either precede withdrawal with evidence or fail. Never erase a previously committed order. Departure of a controller or change to scope, role or person suspends affected dependent authority pending review.
6. **Recover and renew.** Freeze first. Revoke sessions, grants and outstanding decisions. Recheck the person independently and transfer no privilege with a credential replacement. Keep immutable previous account-to-person links, including historical order participation. Require neutral recommissioning for root or reviewer replacement, a fresh mandate for a coordinator, and a new request and independent decision for an operator. Renewal requires fresh sign-in. No ordinary reset, wildcard grant, shared mailbox, administrator bootstrap replay or direct database repair. If independence is lost, remain suspended.

For an external reviewer require a named person, confidentiality agreement, conflict disclosure, limited dates and sites, verified sign-in, scheduled revalidation, a documented response window and a replacement procedure. Give access only to the minimal enrollment information. Review expired or overdue appointments before continuation. Never promote the administrator during absence.

### D. Proposed experience

Open the [offline design preview](purchasing-responsibilities.html) locally to compare staffing, a sample request, conflicts, history and renewal. Use Tab, arrow keys and Enter or Space. It has no script, network dependency, submission action or persistence. GitHub may display the source.

Show **Business settings → Purchasing responsibilities** only to authorized governance users. Opening a proposal grants nothing. Present three choices with staffing and availability. Standard says “Five people, separate duties”. Compact says “Four people, two separate sign-ins for the administrator”. Single-owner is disabled with “Independent approval required”. Mark unimplemented choices unavailable until reviewed.

1. Choose a proposed structure and show the people required, including the independent setup check.
2. Assign each responsibility by verified person. Explain conflicts inline, for example “This person already prepares orders. Choose someone else to approve them.” Distinguish namesakes privately. Never expose permission strings or a general staff directory to operators.
3. Choose approved active warehouses with no automatic selection. Show controller scope, end date and who must check it. Missing scope blocks submission.
4. Show a read-only summary and send it for independent confirmation. Display **Waiting for review**, **Active**, **Declined**, **Withdrawn**, **Suspended** or **Renewal required** with the next permitted action. The coordinator cannot approve.
5. Authorized controllers see pending requests, decisions and limited enrollment history with dates, site, decision maker and reason. Offer **Withdraw access** with confirmation and **Request renewal** separately. Buyers and order reviewers see only authorized order tasks and a simple next step when unavailable.

Use labeled controls, keyboard focus order, text alongside status colors, screen reader status updates, single-column mobile cards, safe retry after a failed refresh and clear empty states. The proposed settings, history and mandate screens have not been built. Server checks must protect every route and command regardless of navigation.

### E. Threats and change control

| Threat | Prevent or contain | Evidence or residual limit |
| --- | --- | --- |
| Shared person, extra accounts, collusion | Verify people independently, prohibit incompatible bindings and shared recovery, recheck all participants | Software cannot prove beneficial ownership or rule out collusion |
| Wildcard administrator, editor or stolen controller login | Separate sign-ins, exact role and explicit time-limited mandate. Restrict recovery and disallow grant chains | Audit and re-authenticate decisions. A machine or database administrator remains outside ordinary app trust |
| Self, reciprocal or circular appointment | Fixed controller roster, one-way grant edges, no controller targets, check effective people across roles and proposals | Reject unknown aliases, substitutions and stale policy versions |
| Wrong warehouse, silent expansion | Explicit organization-approved sites intersected with the active operator warehouse | No default, wildcard or inheritance. Disable affected rights on location changes |
| Stolen session, race or replay | Recheck the current session and grant, serialize on policy and authority versions, use existing order version and request ID | If audit or required current checks fail, abort. Resolve ambiguous results by reading history |
| Reviewer unavailable or external term ends | Suspend affected actions. Keep immediate withdrawal available. Independently requalify any replacement | Delays cost time. No owner exception |
| Unauthorized switch, rollback or recovery | Separate proposal and independent review, versioned policy, protected history and a stop state | No general editor toggle. Reverting code must never reopen old authority |

**Proposed persistence, subject to approval.** Reuse users, roles, sessions, purchase authorities, orders, revisions and transactional audit. For this single-business application consider one versioned policy document inside the existing authority collection, with a reserved non-user key and a distinct validated record type. Include mode, revision, suspension, scope, controller term and verified account-to-person references. Separate these records from operator selectors and counts. Existing code assumes operator rows, so validate every reader and maintenance guard before adopting that layout. Add policy and stable person references to compact decisions and historical maker evidence. Retain old bindings, store minimal evidence references, and bound document growth. No new hosting, service or collection is justified yet. Reconsider a dedicated registry if alias history, multiple organizations or scale require it. The experiment uses a disposable representation only.

**Compatibility and transitions.** Preserve today's Standard behavior, literal grants, order records and system roles. Never interpret a missing or corrupted Compact mandate as permission to fall back to Standard. Before activating a future version, explicitly identify untouched Standard installations and persist a protected activation marker independent of the policy document. Require agreement between marker and policy. Unknown state blocks purchasing. Old binaries must be barred from serving a Compact installation.

**Migration proposal.** Review persistent schema separately. Inventory identities, permissions, sessions, pending requests, orders and maker history read-only. Resolve unknown people and review a protected backup and isolated rollback before either switch. Require a frozen, independently signed plan and explicit owner approval. Suspend purchasing writes, lock the policy generation, resolve open decisions, withdraw grants, end sessions and preserve ordered audit evidence. Verify all pre-existing records, indexes, administrator protection and ledger invariants. Activate the new generation only with independently requalified controllers, new requests and fresh credentials or sign-ins. Do not transfer privileges automatically in either direction.

**Failure and rollback.** Abort uncommitted changes atomically. After commit, suspend purchasing and reconcile the last known version with audit and order history. Keep evidence and completed business documents. Revert through a newly approved generation with fresh grants, never an automatic downgrade or a stale snapshot. A lost activation marker, missing independent decision or ambiguous previous write keeps purchasing closed. Test disaster recovery separately before any real transition.

**Single-owner future assessment.** A true sole approver cannot satisfy independence. A future owner-led model could explore an independent external order reviewer and separate access governance, with spending ceilings, supplier-change alerts, delayed high-risk decisions, independent reconciliation and tamper-evident audit copies. These controls cannot replace independent approval. No self-approval or enabled single-owner path is proposed.

### F. Disposable experiment and limits

The [15-case backend proof](../backend/test/compact-access.test.ts) is outside the application build. The existing fixture guard checks an authenticated loopback replica, a temporary database name, a test account and a non-service port before creating the fixture layout. Each case uses generated credentials with real hashing, sign-in, current account checks and synthetic ownership evidence. The extra checks run only in this test file. A Vitest wrapper adds them to the original MongoDB transaction using an asynchronous context specific to each command. It delegates to the unmodified transaction, authorization, order and audit services. A separate Standard case runs without the extra checks.

The test uses reserved fictional records in the disposable authority collection. Each fixture represents a separate roster. A fixed charter identifies the access reviewer and eligible accounts. The reviewer must explicitly authorize the separate coordinator sign-in. This expires the earlier sign-in. The proof checks live site, expiry, exact role sets, distinct people and historical participation. It serializes policy decisions and touches fictional version counters to detect a controller changing during a decision. This conservative approach could create contention. Measure it and review a narrower version check before implementation.

| Scenario | Observed result |
| --- | --- |
| Four people and five sign-ins | Independent delegation, enrollment, creation, editing, submission and approval succeeded. No stock or FIFO writes |
| Separation | Self, controller-to-controller, reciprocal operator nominations, mixed roles, wildcards, administrator and alias conflicts denied |
| Current ownership | Unverified or missing historical identities and a former editor under a replacement login blocked approval |
| Configuration | Unapproved active site, inactive site, injected mode or grants, superseded policy and expired delegation blocked |
| Lifecycle | Renewal required a fresh session. Inactive users and unavailable reviewers blocked work. Independent withdrawal remained possible |
| Race | Withdrawal first preserved the submitted order. Approval first preserved the decision. Concurrent withdrawal or reviewer suspension left consistent decision counts and denied subsequent decisions |
| Compatibility | Existing Standard enrollment, independent review and all prior backend tests passed unchanged |

**What remains unproven.** The trusted charter, verified people, expiry and alias links are simulated. There is no proof of physical identity, externally verified mandate, MFA, live credential recovery, complete historical mapping, policy administration endpoint or persistent mode transition. The wrapper is a test seam. It cannot establish that all future runtime paths are covered. A secure implementation must enforce the same policy on every direct API read, lookup, retry, decision, history and export path and every administrative mutation. The experiment does not test a real mode switch, restoration or performance at scale. Standard should remain unchanged while these gaps are open.

### Owner decisions in order

1. Approve or revise the **design only**. Confirm four independent ongoing participants, a separate coordinator login, independent commissioning and an external reviewer option. If those controls cannot be staffed, retain Standard where viable or leave purchasing inactive.
2. Separately authorize engineering of the backend policy, person and delegation controls, audited provisioning and recovery tools, configuration interface and migration plan on disposable data. Review exact storage, activation marker, expiry period, reviewer coverage, second-factor method, recovery signatories and any cost before adoption.
3. Only after independent review and passing integrated tests, request explicit approval of the exact persistent schema and migration, approved recovery point, target, protected roster and warehouse IDs. Provisioning identities and authorizations requires an owner-approved change list. No silent conversion of existing accounts or grants.
4. Require a distinct activation decision after a verified transition rehearsal and a private identity and access walkthrough. Live order permission, receiving, integration and deployment remain separate decisions.
