# Destructive verification harnesses

These scripts exercise real Windows proxy settings (HKCU Internet Settings
registry) and real network calls. They are **not** part of `npm test` and must
never be run casually.

Run one only when you explicitly intend to mutate the machine's proxy:

    IPROTATE_ALLOW_DESTRUCTIVE=1 node scripts/verify-destructive/recovery.js

Each script refuses to start unless `IPROTATE_ALLOW_DESTRUCTIVE=1` is set.
