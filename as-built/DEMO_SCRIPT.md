# Six-workflow demo

Run [demo setup](LOCAL_DEV_NOTES.md#demo-setup) first. Use the local web app at [127.0.0.1:3000](http://127.0.0.1:3000) and [Mailpit](http://127.0.0.1:8025). Keep both providers in fake mode. Use separate browser profiles for staff and patient, and independent cookie stores for the two reception sessions. Use synthetic entries throughout.

Choose **Lotus Demo Clinic → Main** unless a step specifies otherwise. Times are Asia/Kolkata. Append `@example.test` to each login and enter the password supplied at first setup. The two clinics share these accounts but have separate charts, bills and schedules.

| Login                  | Demo use                                                            |
| ---------------------- | ------------------------------------------------------------------- |
| demo-platform          | Organization creation                                               |
| demo-owner, demo-admin | Clinic settings, branches, membership and audit                     |
| demo-manager           | Branch manager at Main                                              |
| demo-desk              | Reception and billing at Main                                       |
| demo-doctor            | Dr Demo Main                                                        |
| demo-doctor2           | Dr Demo West at West                                                |
| demo-patient           | Email-verified login linked to a desk-verified chart at each clinic |

## WF-1 · Set up a clinic

1. As **demo-platform**, open **Organizations → Create organization**. For the live creation step use a spare synthetic slug such as `demo-rehearsal` and a fresh owner address ending in `@example.test`. Open the invitation in Mailpit in a signed-out browser, then choose **Create account and accept**.
2. As that owner, choose **Branches → Create branch** twice with separate codes. Under **Members → Invite staff**, send invitations for a branch manager, doctor and receptionist, choosing the branch for each. Use fresh reserved addresses. Accept one invitation in another browser and check that only this clinic is available.
3. Return to **demo-owner** at Lotus. Show Main and West and the doctor assignments under **Members**. Use **Settings → Patient registration link → Copy** and show the QR code. Open the link signed out. Only Lotus and its branches appear. Save this link for WF-6.

## WF-2 · Register and book

1. As **demo-desk**, open **Patients → Register patient**. Enter Demo Orchid, born 14 February 1992. Show **Possible duplicate patients** and **Open existing**. Avoid creating a second copy. Register a separate synthetic patient with distinct details and a reserved email address for the booking exercise.
2. Open **Calendar**, select a future date, Dr Demo Main and a free 15-minute slot between 09:00 and 18:00. Choose **Book appointment**, search by **Name or MRN** and select the new patient.
3. In the second reception session prepare the same slot for a different patient before submitting either form. Submit both. One wins and the other sees the slot conflict (409 `SLOT_TAKEN`). Refresh before choosing a replacement.
4. Choose another free slot more than a day away, set **Repeat** to weekly and **Occurrences** to three. Choose **Book series** and review any conflicting dates. Show the immediate series confirmation in Mailpit. To see the separate 24-hour reminder during rehearsal, book a patient with an email for a slot just over 24 hours away and leave the worker running until the delivery time. The WF-2 browser smoke checks the confirmation only.

## WF-3 · Treat a patient and release results

1. As **demo-desk**, open today's 10:00 in-person appointment for Demo Orchid and choose **Check in**. As **demo-doctor**, open it in **Today** and choose **Start visit**.
2. In **Encounter workspace**, enter a synthetic **Subjective** entry. Wait for **Draft saved**, choose **Sign SOAP note** and show **Signed note · Version 1**. Editing now requires **Amend note**, a reason and another signed version. Add an ICD-10 diagnosis and confirm it. Use **New prescription → Save prescription draft → Sign prescription** with synthetic entries.
3. Under **Lab orders**, select a test and choose **Order tests**. Complete the visit. Choose **Enter result → Save result → Release result**. Enter **Summary for the patient**, then **Save summary → Release summary → Confirm release**. Yesterday's completed visit already has a released summary and result.
4. Open **Patient chart** as the doctor. Open an imported Synthea patient separately to show historical observations. As **demo-owner**, open the chart access view and show **Who accessed this record**. Use **Clinical access filter** to distinguish successful and denied reads. The audit panel does not grant clinical access.

## WF-4 · Run a video visit

1. Use today's 15:00 appointment. Its window is 14:50 up to, but excluding, 15:45. Outside it, demonstrate waiting and book another video slot starting within ten minutes when available, or schedule the demonstration for the next window.
2. As **demo-patient**, choose Lotus and **Open video visit**. Check the camera and microphone with permission. As **demo-doctor**, open the same visit and choose **Start visit**. Choose **Join video** in the two profiles.
3. Point out **Video unavailable (test mode)**. Fake mode exercises the workflow without a hosted call. Send a synthetic chat message each way. From **Chart summary**, draft and sign a prescription. Sign the SOAP note, choose **End call** and then **Complete visit**. See [D70](adr/D70-demo-gate.md) for outstanding real-call checks.

## WF-5 · Bill and settle a claim

1. As **demo-desk**, open **Invoices** and start a new invoice. Search for Demo Orchid, select Main and the CONSULT service at ₹500. Show live totals and choose **Create draft → Issue → Issue invoice**.
2. Choose **Record payment**, enter ₹100 cash and confirm. Show **Partially paid** with ₹400 outstanding. Choose **New insurance claim**, select Demo Cover, enter ₹400 and choose **Create claim**. Alternatively open the seeded draft under **Insurance claims** on the partially paid bill.
3. Open the claim, choose **Submit**, approve ₹400 and **Record insurer payment**. Check **Status timeline** and the paid invoice. Leave the separate seeded issued invoice open for WF-6. If a linked visit is cancelled, staff decide whether to keep or void the bill.

## WF-6 · Register, book and pay as a patient

1. Open the copied Lotus link signed out. Choose **Register** with a fresh synthetic address and verify it through Mailpit. Choose **Open portal** and show the pending profile. As **demo-desk**, review it in the verification queue and verify it. Use **demo-patient** for the remaining steps to show existing records and bills.
2. **Sign in**, select Lotus and choose **Book**. Choose Main, Dr Demo Main, visit mode and a free future slot, then **Confirm booking**. Show the appointment and the cancellation cutoff. Switch to Cedar to show its separate profile.
3. Back in Lotus, open **Records** and labs. Show the released summary, confirmed diagnosis, signed prescription and released results. The private SOAP text must never appear.
4. Open **Bills** and choose **Pay** on the issued bill. The fake redirect shows **Waiting for payment confirmation**. Only a verified webhook can settle it. The WF-5 and WF-6 smoke scripts deliver signed local events. For a manual fake demo, show the seeded paid bill's **Payment history** alongside the pending return. Real Stripe settlement and replay remain owner checks.
