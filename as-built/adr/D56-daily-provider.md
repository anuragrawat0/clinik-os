# D56 · Daily provider interface

The API calls Daily's REST API with `fetch` and a five-second timeout. Raw provider responses and errors stay inside the client. A failure returns `503 DAILY_UNAVAILABLE` and logs the operation, HTTP status when available, and an allowlisted error name. An explicit room-already-exists response causes a room update.

Set `DAILY_API_KEY` and `DAILY_DOMAIN` on the API server. Development and test select the fake provider when the key is absent. Production requires a key. Startup diagnostics identify invalid or missing Daily field names. The fake records calls for contract tests and enforces room binding and expiry. A fake join returns a null room URL, so the browser shows the test-mode placeholder alongside chart, documentation and chat controls.

[Daily client](../../apps/api/src/modules/telehealth/daily.ts) · [Host setup](../LOCAL_DEV_NOTES.md)
