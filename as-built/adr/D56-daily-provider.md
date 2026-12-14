# D56 · Daily provider interface

The API calls Daily's REST API with `fetch` and a five-second timeout. Raw provider responses and errors stay inside the client. A failure logs the operation, HTTP status when available, and an allowlisted error name. A join updates the room directly. A 404 reaches the one-time creation guard in D55, and an explicit duplicate from concurrent creation retries the update. `deleteRoom` treats 404 as success.

`DAILY_MODE=real` requires `DAILY_API_KEY` on the API and a valid `DAILY_DOMAIN` on both the API and web. The key is server-only. Development and test default to fake without a key and allow explicit fake mode. Production API startup refuses fake mode and missing credentials. The host template selects fake for local API and worker development. The web blocks Daily frames in fake mode, including when its production build is paired with a development API. Startup diagnostics identify only the invalid or missing field names.

The fake records provider calls, rejects null `nbf`, non-future explicit room timestamps and unknown-room token requests, and accepts repeated deletions. An omitted `nbf` leaves a new room unrestricted and preserves the previous gate on update. The fake returns a null room URL. The visit response reports `videoMode`, which limits iframe rendering to the real provider even if a fake token response supplies a URL.

[Daily client](../../apps/api/src/modules/telehealth/daily.ts) · [Host setup](../LOCAL_DEV_NOTES.md)
