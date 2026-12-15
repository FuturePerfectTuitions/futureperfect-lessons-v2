# VR Mastery hidden Student Worker release — controlled procedure

**Not a live release approval.** This source branch is derived from the exact live Student Worker source, not current shared Admin/main. Do not merge the old branch wholesale into main.

## Trigger and prerequisites

1. Root must complete metadata/content QA and separately coordinate with the Portal/VR/SPARK owners. Before any publication, preserve the live application source, no change to frozen questions, and leave all student visibility gates false.
2. Provision distinct high-entropy secrets as Cloudflare secret bindings: `VR_BRIDGE_SECRET` (same value on Portal Student and VR runtime), `VR_SPARK_SECRET` (same value on Portal Student/VR/SPARK). No secret values in source, workflow logs, request file or output. Secret-name provisioning may advance a Worker deployment version without changing its code; the workflow validates exact original module bytes and authoritative binding IDs, then pins the freshly observed version.
3. Workflow is inert because `.github/vr-hidden-release-request.json` does not exist. To explicitly request ONLY the hidden deployment, commit it on this private branch with:

```json
{"approvedSourceCommit":"de7521291a99048b0fd8a6b7d23d83df8d16b68c","allowHiddenDeploy":true,"studentRelease":false,"mode":"hidden-forward-only"}
```

4. Workflow verifies current exact production bundle SHA256 `20adcb820b3f3de8a31a02e6b3dae3f314b0e970de54c3b0c79a93924b71cbba`, route, Browser→Student service binding, both separate secret binding names, exact target D1/KV/R2 ownership, all eleven original bindings and runtime configuration. It runs source regressions, dry-run and rechecks before additive migration/deployment. Only `fpt-portal-v2-rebuild-student-prod` is deployed, fixed `VR_STUDENT_RELEASE=false`.
5. Migration `rebuild/student/migrations/0001_vr_mastery.sql` creates only the VR tables and indexes. Existing grant/revocation rows are forbidden during this initial hidden phase. Verify exact columns, primary/unique keys, indexes, and no rows.
6. After deploy require candidate byte-exact module, all existing bindings unchanged, expected extra names, disabled flag, unchanged Browser and shared Worker versions/route, live unauthorized regressions. A private SPARK preflight with its configured secret is separate; unauthenticated SPARK calls are denied. Do not enable the feature based solely on hidden phase.

## Recovery and release boundary

GCH production recovery is **forward-only**: do not rollback to old Worker, use versions deploy, revert code, drop migration tables, or restore any old Admin/Quiz/Trial state. The hidden phase cannot reveal the student card because the student gate is explicitly false; if any post-deploy guard fails stop all subsequent release activity and prove the gate remains false, then implement a forward-only fix against current production. Keep empty additive schema, audit exact current state, run preservation regressions, and verify the repaired deployment. If the disabled flag cannot be confirmed, root must disable VR at both Student and runtime layers immediately while preserving other settings.

## Current GCH authority update (on current main, not this old source branch)

Read latest AGENTS and complete ordered GCH again. Add a dated scope-specific override and its path/readOrder/authorityComposition to current `gch/portal-v2-current/GCH_CURRENT.json`; add it to AGENTS readOrder and update the GCH validation allowlist if required. Begin from latest 6.23 authority (or newer if drifted), preserving all later Admin/Quiz/Trial/resource obligations. Record exact source commit and deployed module/version, secret **names only**, migration readback, route/service topology, synthetic and live probe run IDs, proof that no mutable canonical student data and no frozen questions changed, and status `HIDDEN_DISABLED_NOT_LAUNCHED`. Do not describe full launch/owner acceptance unless independently verified. After all launch gates pass, add a separate release evidence event and updated authority with the final flag/route/readback plus actual authorized synthetic end-to-end test, or disclose unresolved authenticated acceptance.

No automatic rollback or public enable action is included.
