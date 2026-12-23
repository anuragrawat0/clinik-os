# D70 · Pre-commit gate and provider evidence

Accepted by the owner for M7 on 2026-12-22.

An uncommitted working tree requires a temporary copy of tracked and non-ignored untracked files. Use the example environment, fake providers, no host override and fresh `clinik-smoke` volumes. Run WF-1 through WF-6, security suites and the log scan. Recreate volumes for two seed runs and scan again. This pre-commit gate is local evidence. The owner still runs the true fresh-clone gate after committing.

The owner reported two observations from the real Daily sandbox. Room and token creation returned 200. A past expiry returned 400 with “exp ... is in the past”. The close path was then changed to DELETE the room.

A real join needs a card on the Daily account. Use fake mode for demos. Two people joining, ejection on end or expiry, hosted DELETE returning 200, recording controls and screen-share controls remain unverified on real Daily. Real Stripe test-mode payment and webhook replay are also owner manual steps. Keep §0 provider acceptance open until those checks have evidence.
