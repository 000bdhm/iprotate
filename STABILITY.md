# Stability pass (while you slept)

## Fixes (this pass)
- src/logger.js: +1 -1 — close() now disables writes (was re-enabling).
- src/commands/start.js: +1 -1 — coerces saved interval (avoids NaN).
- src/rotator.js: +18 -6 — null-safe error message; config writes wrapped in try/catch (no rotation crash on disk failure); runningPid clear guarded.
- src/tor.js: +20 -3 — spawn errors / early exit detected during bootstrap.
- src/config.js: +9 -3 — save() cleans up temp file on failure.

## Earlier this conversation
- Moved .verify/ → scripts/verify-destructive/ (+guard requiring IPROTATE_ALLOW_DESTRUCTIVE=1, +README).
- Cut test-only scaffolding: removed unused restoreProxy export from desktop/src/main/crash-recovery.js.

## Verified
- npm test (root): 88 pass / 0 fail.
- npm test (desktop): 88 pass / 0 fail.
- npm run typecheck (desktop): clean.
- Destructive harnesses (recovery, efficiency, persist, stop-e2e) re-run and PASS after move.
- No commit/push/PR made.