# D71 · Web redesign

Requested by the owner in the UI redesign brief. The owner reviewed every page on 2026-12-24 and approved the design with small layout fixes, which are included here.

This replaces the palette, font and shell layout in [D36](D36-ui-stack.md). The component approach in D36 stays.

The redesign changes layout and appearance only. Permissions, API requests other than the new dashboard reads, record steps, error wording and security headers are unchanged. There is no API, migration, shared-package or OpenAPI change.

## Foundation

- `apps/web/src/app/globals.css` is the only source for colours, radii and shadows. Feature files use the token names and never a hex value.
- The font is Figtree, self-hosted from `@fontsource-variable/figtree` 5.3.1. It is the only new dependency. The browser makes no request to a font host. The system font draws any character that Figtree lacks.
- Field borders have at least 3:1 contrast on white and on the page background. Outline buttons and dividers are lighter, because their text or spacing already identifies them.
- Status labels always show the words. Colour only supports them.

## Layout

- Clinic and platform pages have a sidebar. Its links and role rules still come from `clinicNavigation()`. Calendar follows Today, or Dashboard when the user has no Today page. Below 768 px the sidebar is a drawer that traps focus, closes on Escape and returns focus to its button.
- The account menu holds the email address, assigned roles, Platform administration, My video visits and Sign out. The video room has no sidebar.
- The patient portal shows its five sections in a bottom tab bar below 768 px. The bar respects the safe area, and the page scrolls far enough that it never covers a focused control.
- On a phone, or where the sidebar leaves a table as little room, the invoice, claim, payment and patient tables show each record as a stacked row. Its main value and action are visible without sideways scrolling. The table roles and links stay in place. This replaces scrolling inside the table's own box.

- In the video room, the call panel stays in view beside the side panel (`position: sticky`, from 1024 px). The video is never taller than the window, so its controls stay in reach. The frame does not move in the document or reload.
- In the visit workspace, the SOAP note stays in view beside the other cards from 1280 px, but only while the whole note fits in the window. The page measures the note, because amendments, history, errors and resized fields change its height. A taller note scrolls normally. The compact note in the video room always scrolls.

## Dashboard data

- The dashboard uses `GET /appointments` and the existing unpaid-invoices query. It adds no endpoint.
- A visit belongs to the day on which it starts in the **branch time zone**. The browser's time zone is never used.
- Cancelled and missed visits are left out of every count.
- `visitMode` is null when a doctor sees a colleague's visit. If any counted visit in view has a null mode, the page shows plain totals and leaves out the video tile and the split. A null is never counted as in person.
- The API accepts at most 31 elapsed days. A 31-day month that gains an hour is read in two parts. The week is read separately when it crosses a month.
- Quiet, Steady and Busy are thirds of the month's busiest day, with a floor of three visits. Dots and screen-reader text carry the same information as the shading.
- Without `appointment.read`, the appointment sections are absent and no request is sent.
- Unpaid invoices cover every branch the user can see. A label says so when the branch picker is shown.
- On phones, Next visits follows the number tiles in the document as well as on screen, so keyboard and screen-reader order match.

## Left out

- **Check in and Cancel in Today's panel.** The design draws them, but Today's drawer is read-only.
- **Counts on platform pages.** The API does not provide them.
- **Opening a day from the month calendar.** This was out of scope.
- **Patient name in the tab title.** The [D53](D53-visit-list-and-audit-display.md) privacy rule keeps tab titles generic. The redesign also kept the name out of the visit header. The owner later approved it there, see [D72](D72-chart-pages.md).
- **Moving the prescription and lab order forms.** The design places them differently. The order of steps had to stay the same.
- **Clinic list, testimonials, customer counts and logos on the landing page.** The product previews are static, use fictional names and are hidden from screen readers.

The old landing page's milestone text and health status are removed. `GET /api/v1/health` remains.

## Evidence

- [Design tokens](../../apps/web/src/app/globals.css)
- [Dashboard data rules](../../apps/web/src/features/appointments/dashboard-data.ts)
- [Shell](../../apps/web/src/features/m1/shell.tsx)
- [Table component](../../apps/web/src/components/ui/table.tsx)
- [Browser tests](../../apps/web/test/unit/ui-redesign.spec.tsx)
