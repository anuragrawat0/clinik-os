# D58 · Video security headers

The consultation and patient join documents permit the configured `https://<DAILY_DOMAIN>` in `frame-src`. Camera and microphone permissions include the application origin and that same Daily origin. The embedded Prebuilt document loads its own resources within its frame. In fake mode the video routes allow local device checks and set `frame-src 'none'`.

Room entry and exit use full document navigation so the route-specific permissions take effect when moving between the room and other pages. The standard policy disallows camera, microphone and geolocation on other pages.

[Web headers](../../apps/web/next.config.ts) · [Header tests](../../apps/web/test/audit/security-headers.spec.ts)
