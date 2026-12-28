# Architecture decision records

The six baseline docs are frozen at v1.2. ADRs in this folder and `as-built/AS_BUILT.md` override them where they conflict. Read these first.

The baseline documents are [ARCHITECTURE](../../docs/ARCHITECTURE.md), [DATABASE_DESIGN](../../docs/DATABASE_DESIGN.md), [RBAC_MATRIX](../../docs/RBAC_MATRIX.md), [DEVELOPMENT_ROADMAP](../../docs/DEVELOPMENT_ROADMAP.md), [LOCAL_DEVELOPMENT](../../docs/LOCAL_DEVELOPMENT.md), and [PROJECT_CONTEXT](../../docs/PROJECT_CONTEXT.md). See [AS_BUILT.md](../AS_BUILT.md) for the implementation record and [STATUS.md](../STATUS.md) for verification.

| ID                                           | Title                                               | Status                | Baseline sections superseded or clarified                |
| -------------------------------------------- | --------------------------------------------------- | --------------------- | -------------------------------------------------------- |
| [D29a](D29a-removal-and-invitations.md)      | Member removal and invitations                      | Accepted, implemented | ARCHITECTURE §6.2, §7 and §11.1 D26/D29                  |
| [D30](D30-platform-admin-cli.md)             | Platform administrator CLI                          | Accepted, implemented | ARCHITECTURE §6.2 and LOCAL_DEVELOPMENT §Start the stack |
| [D31](D31-single-connection-and-timeouts.md) | Single connection and database timeouts             | Accepted, implemented | ARCHITECTURE §3.3–3.4 and DATABASE_DESIGN §11.1          |
| [D32](D32-time-zones.md)                     | Time zone input and storage                         | Accepted, implemented | ARCHITECTURE §6.2 and DATABASE_DESIGN §4.1               |
| [D33](D33-patient-search-post.md)            | Patient search with POST                            | Accepted, implemented | ARCHITECTURE §6.2 and RBAC_MATRIX §3.3                   |
| [D34](D34-doctor-profile-from-role.md)       | Doctor profiles follow staff roles                  | Accepted, implemented | ARCHITECTURE §3.3 and §6.2 and RBAC_MATRIX §3.2          |
| [D35](D35-reason-codes.md)                   | Reason codes for patient disposition                | Accepted, implemented | DATABASE_DESIGN §5 and ARCHITECTURE §6.2                 |
| [D36](D36-ui-stack.md)                       | Staff UI foundation                                 | Accepted, implemented | ARCHITECTURE §3 and §8                                   |
| [D37](D37-slot-expansion.md)                 | Availability and slot expansion                     | Accepted, implemented | ARCHITECTURE §6.2 and DATABASE_DESIGN §6                 |
| [D38](D38-schedule-role-removal-veto.md)     | Availability can veto doctor role removal           | Accepted, implemented | ARCHITECTURE §3.3 and DATABASE_DESIGN §6                 |
| [D39](D39-doctor-self-service.md)            | Doctor self-service and availability management     | Accepted, implemented | RBAC_MATRIX §3.2                                         |
| [D40](D40-appointment-booking.md)            | Appointment booking and lifecycle                   | Accepted, implemented | ARCHITECTURE §6.2 and DATABASE_DESIGN §6 and §9          |
| [D41](D41-appointment-outbox.md)             | Appointment notification outbox                     | Accepted, implemented | ARCHITECTURE §3.6 and DATABASE_DESIGN §6 and §11.3       |
| [D42](D42-wf2-acceptance.md)                 | WF-2 acceptance evidence                            | Accepted, implemented | DEVELOPMENT_ROADMAP §0.1                                 |
| [D43](D43-notification-delivery.md)          | Notification delivery                               | Accepted, implemented | ARCHITECTURE §3.7 and DATABASE_DESIGN §11.3              |
| [D44](D44-audit-patient-link.md)             | Patient links in audit events                       | Accepted, implemented | DATABASE_DESIGN §9                                       |
| [D45](D45-encounter-lifecycle.md)            | Encounter lifecycle and SOAP completion             | Accepted, implemented | D38, D40 and DATABASE_DESIGN §7                          |
| [D46](D46-clinical-read-audit.md)            | Clinical-read audit                                 | Accepted, implemented | ARCHITECTURE §5 D2 and DATABASE_DESIGN §9                |
| [D47](D47-diagnosis-codes.md)                | Diagnosis code validation and picker                | Accepted, implemented | DATABASE_DESIGN §7                                       |
| D48                                          | Number skipped                                      | Unused                |                                                          |
| [D49](D49-file-storage.md)                   | Private MinIO lab reports                           | Accepted, implemented | ARCHITECTURE §7 and DATABASE_DESIGN §7                   |
| [D50](D50-lab-workflow.md)                   | Lab orders, result correction and release           | Accepted, implemented | DATABASE_DESIGN §7 and RBAC_MATRIX §3.4                  |
| [D51](D51-visit-summary.md)                  | Patient visit summary                               | Accepted, implemented | DATABASE_DESIGN §7 and RBAC_MATRIX §3.4                  |
| [D52](D52-synthea-seed.md)                   | RLS-scoped Synthea CLI                              | Accepted, implemented | D18 and DATABASE_DESIGN §7                               |
| [D53](D53-visit-list-and-audit-display.md)   | My open visits and grouped access history           | Accepted, implemented | D46                                                      |
| [D54](D54-video-visit-lifecycle.md)          | Video visit lifecycle                               | Accepted, implemented | D45 and DATABASE_DESIGN §7 and §9                        |
| [D55](D55-daily-rooms-and-tokens.md)         | Daily rooms and tokens                              | Accepted, implemented | ARCHITECTURE §3.5 and DATABASE_DESIGN §9                 |
| [D56](D56-daily-provider.md)                 | Daily provider interface                            | Accepted, implemented | ARCHITECTURE §3.7 and §7                                 |
| [D57](D57-patient-video-portal.md)           | Patient invitation and video portal                 | Accepted, implemented | DEVELOPMENT_ROADMAP §M6 and RBAC_MATRIX §3.6             |
| [D58](D58-video-security-headers.md)         | Video security headers                              | Accepted, implemented | ARCHITECTURE §7                                          |
| [D59](D59-in-call-chart.md)                  | In-call chart                                       | Accepted, implemented | D46 and the M4 review owner decision                     |
| [D60](D60-portal-checkout-and-webhooks.md)   | Portal Stripe Checkout and webhooks (stripe 23.3.0) | Accepted, implemented | ARCHITECTURE §3.7 and §7, DATABASE_DESIGN §8, D23        |
| [D61](D61-money-in-paise.md)                 | Money in integer paise, INR only                    | Accepted, implemented | DATABASE_DESIGN §8 and D11r                              |
| [D62](D62-defer-auto-draft-invoices.md)      | Defer D9 automatic draft invoices                   | Accepted              | D9                                                       |
| [D63](D63-patient-registration.md)           | Patient registration and email verification         | Accepted, implemented | RBAC_MATRIX §3.3, D6                                     |
| [D64](D64-duplicate-handling.md)             | Staff-only duplicate handling                       | Accepted, implemented | D6, D19                                                  |
| [D65](D65-cancellation-window.md)            | Patient cancellations more than 24 hours ahead      | Accepted, implemented | A14, D41, D55                                            |
| [D66](D66-foreign-key-validation.md)         | Foreign keys on populated FORCE RLS tables          | Accepted, implemented | D21, DATABASE_DESIGN §11                                 |
| [D67](D67-inactive-charts.md)                | Inactive charts and open items                      | Accepted, implemented | D19, D41, D43, D55, D64                                  |
| [D68](D68-staff-self-actions.md)             | Staff actions on a linked personal chart            | Accepted, implemented | D57, RBAC_MATRIX §3                                      |
| [D69](D69-demo-seed.md)                      | CLI-only synthetic demo fixtures                    | Accepted, implemented | D18, D24, D40                                            |
| [D70](D70-demo-gate.md)                      | Pre-commit gate and provider evidence               | Accepted              | DEVELOPMENT_ROADMAP §0, D24, D25                         |
| [D71](D71-ui-redesign.md)                    | Web redesign                                        | Accepted, implemented | D36                                                      |
| [D72](D72-chart-pages.md)                    | Chart pages and the tenant access query             | Accepted, implemented | D46, D59                                                 |
| [D73](D73-review-fixes-and-reactivation.md)  | Reactivating a patient, kept rows and ways out      | Accepted, implemented | D35, D67, D72                                            |
