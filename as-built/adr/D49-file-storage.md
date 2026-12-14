# D49 · Lab report storage

The files module stores metadata in PostgreSQL and sends file bytes to a private MinIO bucket. The bucket is created idempotently when the API starts with storage configuration. The new direct dependencies are `@aws-sdk/client-s3@3.1189.0` and `@aws-sdk/s3-request-presigner@3.1189.0`.

The API generates the `<org_id>/<file_id>` object key and signs a five-minute PUT with the declared content type, length and SHA-256. The signed conditional PUT prevents overwriting an existing object. The web server proxies `/storage/` to the same MinIO origin used for signing, which preserves the same-origin CSP.

Confirmation checks the signature bytes, size and SHA-256 before changing a pending row to `available`. Rejection deletes the object. Storage I/O starts after the authorization transaction releases its connection. A short tenant transaction persists and audits the decision.

The API issues download URLs for available files. The D46 audit must succeed before the API responds. Each URL expires after 60 seconds and includes the generated attachment name `lab-report-<file_id>.<ext>`. The allowed formats are PDF, PNG and JPEG. The size limit is 20 MB.

When the proxy or MinIO refuses a link, including an expired link, the web proxy logs the fixed step, method and status with allowlisted error diagnostics when available. These refusals have no clinical-read audit row. D46 covers the authenticated API request that issues the link.
