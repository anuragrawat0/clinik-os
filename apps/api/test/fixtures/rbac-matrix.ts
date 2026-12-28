import type { Permission, Role, StaffRole } from '@clinik/shared';

/**
 * Independent conformance table transcribed from docs/RBAC_MATRIX.md and the D39 override.
 *
 * This file intentionally does NOT import any expected value from rbac.ts. Every cell below is
 * read from the matrix, then compared with the machine-readable catalogue. If the catalogue and
 * the matrix disagree, this test fails instead of agreeing with itself.
 *
 * Scope legend: P = platform, O = organization, B = assigned branches, Own = treating/linked.
 * An absent entry means the matrix has "â€”" (denied) for that role.
 */
export type MatrixScope = 'P' | 'O' | 'B' | 'Own' | readonly ['B', 'Own'];
type Expected = Partial<Record<Role, MatrixScope>>;

interface MatrixRow {
  row: string;
  permission: Permission;
  scopes: Expected;
  routePermissions?: readonly Permission[];
}

const staffO = {
  org_owner: 'O',
  org_admin: 'O',
  branch_manager: 'O',
  doctor: 'O',
  receptionist: 'O',
} as const;
const verificationO = {
  org_owner: 'O',
  org_admin: 'O',
  branch_manager: 'O',
  receptionist: 'O',
} as const;
const doctorReads = {
  org_owner: 'O',
  org_admin: 'O',
  branch_manager: 'B',
  doctor: 'B',
  receptionist: 'B',
} as const;

export const m2aRouteRows = [
  { row: 'GET /doctors', permission: 'schedule.read', scopes: doctorReads },
  { row: 'GET /doctors/:doctorId', permission: 'schedule.read', scopes: doctorReads },
  {
    row: 'PATCH /doctors/:doctorId',
    permission: 'doctor.registration.manage',
    scopes: { org_owner: 'O' },
    routePermissions: ['doctor.profile.manage', 'doctor.registration.manage'],
  },
  {
    row: 'POST /patients/search',
    permission: 'patient.demographics',
    scopes: { ...staffO, patient: 'Own' },
  },
  {
    row: 'POST /patients',
    permission: 'patient.demographics',
    scopes: { ...staffO, patient: 'Own' },
  },
  {
    row: 'GET /patients/:patientId',
    permission: 'patient.demographics',
    scopes: { ...staffO, patient: 'Own' },
  },
  {
    row: 'PATCH /patients/:patientId',
    permission: 'patient.demographics',
    scopes: { ...staffO, patient: 'Own' },
  },
  {
    row: 'GET /patients/:patientId/possible-duplicates',
    permission: 'patient.verify',
    scopes: verificationO,
  },
  { row: 'POST /patients/:patientId/verify', permission: 'patient.verify', scopes: verificationO },
  {
    row: 'POST /patients/:patientId/mark-duplicate',
    permission: 'patient.verify',
    scopes: verificationO,
  },
  {
    row: 'POST /patients/:patientId/deactivate',
    permission: 'patient.deactivate',
    scopes: { org_owner: 'O', org_admin: 'O' },
  },
  {
    row: 'POST /patients/:patientId/reactivate',
    permission: 'patient.deactivate',
    scopes: { org_owner: 'O', org_admin: 'O' },
  },
  {
    row: 'GET /patients/:patientId/insurance-policies',
    permission: 'patient.demographics',
    scopes: { ...staffO, patient: 'Own' },
  },
  {
    row: 'POST /patients/:patientId/insurance-policies',
    permission: 'insurance.manage',
    scopes: { ...verificationO, patient: 'Own' },
  },
  {
    row: 'PATCH /insurance-policies/:policyId',
    permission: 'insurance.manage',
    scopes: { ...verificationO, patient: 'Own' },
  },
] satisfies readonly MatrixRow[];

const availabilityManagers = {
  doctor: 'Own',
  receptionist: 'B',
} as const;
export const m2bRouteRows = [
  {
    row: 'GET /doctors/:doctorId/availability-rules',
    permission: 'schedule.read',
    scopes: doctorReads,
  },
  {
    row: 'PUT /doctors/:doctorId/availability-rules',
    permission: 'doctor.schedule.manage',
    scopes: availabilityManagers,
  },
  {
    row: 'GET /doctors/:doctorId/availability-exceptions',
    permission: 'schedule.read',
    scopes: doctorReads,
  },
  {
    row: 'POST /doctors/:doctorId/availability-exceptions',
    permission: 'doctor.schedule.manage',
    scopes: availabilityManagers,
  },
  {
    row: 'DELETE /doctors/:doctorId/availability-exceptions/:id',
    permission: 'doctor.schedule.manage',
    scopes: availabilityManagers,
  },
  {
    row: 'GET /branches/:branchId/slots',
    permission: 'slots.read',
    scopes: { ...doctorReads, patient: 'O' },
  },
] satisfies readonly MatrixRow[];

const appointmentManagers = {
  org_owner: 'O',
  org_admin: 'O',
  branch_manager: 'B',
  doctor: 'Own',
  receptionist: 'B',
  patient: 'Own',
} as const;
const appointmentReaders = { ...appointmentManagers, doctor: ['B', 'Own'] } as const;
const attendance = { branch_manager: 'B', doctor: 'Own', receptionist: 'B' } as const;
const seriesManagers = {
  org_owner: 'O',
  org_admin: 'O',
  branch_manager: 'B',
  doctor: 'Own',
  receptionist: 'B',
} as const;

export const m2cRouteRows = [
  { row: 'GET /appointments', permission: 'appointment.read', scopes: appointmentReaders },
  { row: 'GET /appointments/:id', permission: 'appointment.read', scopes: appointmentReaders },
  { row: 'POST /appointments', permission: 'appointment.manage', scopes: appointmentManagers },
  {
    row: 'POST /appointments/:id/confirm',
    permission: 'appointment.manage',
    scopes: appointmentManagers,
  },
  {
    row: 'POST /appointments/:id/check-in',
    permission: 'appointment.check_in',
    scopes: attendance,
  },
  { row: 'POST /appointments/:id/no-show', permission: 'appointment.check_in', scopes: attendance },
  {
    row: 'POST /appointments/:id/complete',
    permission: 'appointment.complete',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /appointments/:id/cancel',
    permission: 'appointment.manage',
    scopes: appointmentManagers,
  },
  {
    row: 'POST /appointments/:id/reschedule',
    permission: 'appointment.manage',
    scopes: appointmentManagers,
  },
  {
    row: 'POST /appointment-series',
    permission: 'appointment.series.manage',
    scopes: seriesManagers,
  },
  {
    row: 'POST /appointment-series/:id/cancel',
    permission: 'appointment.series.manage',
    scopes: seriesManagers,
  },
] satisfies readonly MatrixRow[];

export const m3aRouteRows = [
  {
    row: 'POST /appointments/:id/encounter',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  { row: 'GET /appointments/:id/encounter', permission: 'clinical.read', scopes: { doctor: 'O' } },
  { row: 'GET /encounters/:id', permission: 'clinical.read', scopes: { doctor: 'O' } },
  { row: 'POST /encounters/:id/close', permission: 'clinical.write', scopes: { doctor: 'Own' } },
  { row: 'GET /encounters/:id/soap-notes', permission: 'clinical.read', scopes: { doctor: 'O' } },
  {
    row: 'PATCH /encounters/:id/soap-note',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/soap-note/sign',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/soap-note/amend',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'GET /encounters/:id/diagnoses',
    permission: 'clinical.read',
    scopes: { doctor: 'O' },
  },
  {
    row: 'POST /encounters/:id/diagnoses',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'PATCH /encounters/:id/diagnoses/:diagnosisId',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'GET /encounters/:id/prescriptions',
    permission: 'clinical.read',
    scopes: { doctor: 'O' },
  },
  {
    row: 'POST /encounters/:id/prescriptions',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'PATCH /encounters/:id/prescriptions/:prescriptionId',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/prescriptions/:prescriptionId/:action',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  { row: 'GET /patients/:id/chart', permission: 'clinical.read', scopes: { doctor: 'O' } },
  {
    row: 'GET /patients/:id/chart/lab-results',
    permission: 'clinical.read',
    scopes: { doctor: 'O' },
  },
  { row: 'GET /patients/:id/chart/visits', permission: 'clinical.read', scopes: { doctor: 'O' } },
  {
    row: 'POST /patients/:id/allergies',
    permission: 'clinical.allergy.write',
    scopes: { doctor: 'O' },
  },
  {
    row: 'PATCH /patients/:id/allergies/:allergyId',
    permission: 'clinical.allergy.write',
    scopes: { doctor: 'O' },
  },
] satisfies readonly MatrixRow[];

export const m3bRouteRows = [
  { row: 'GET /encounters/:id/lab-orders', permission: 'clinical.read', scopes: { doctor: 'O' } },
  {
    row: 'GET /appointments/:id/lab-status',
    permission: 'lab.order.read',
    scopes: { doctor: 'O', receptionist: 'B' },
  },
  {
    row: 'POST /encounters/:id/lab-orders',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/lab-orders/:orderId/cancel',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/lab-orders/:orderId/collect',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/lab-orders/:orderId/tests/:testId/results',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/lab-orders/:orderId/tests/:testId/results/:resultId/correct',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/lab-orders/:orderId/tests/:testId/results/:resultId/release',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'GET /encounters/:id/patient-summary',
    permission: 'clinical.released.read',
    scopes: { doctor: 'O', patient: 'Own' },
  },
  {
    row: 'PATCH /encounters/:id/patient-summary',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'POST /encounters/:id/patient-summary/release',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  { row: 'GET /my-open-visits', permission: 'clinical.read', scopes: { doctor: 'O' } },
  {
    row: 'POST /encounters/:id/files',
    permission: 'clinical.file.access',
    scopes: { doctor: 'O', patient: 'Own' },
  },
  {
    row: 'POST /files/:id/confirm',
    permission: 'clinical.file.access',
    scopes: { doctor: 'O', patient: 'Own' },
  },
  {
    row: 'GET /files/:id/download',
    permission: 'clinical.file.access',
    scopes: { doctor: 'O', patient: 'Own' },
  },
] satisfies readonly MatrixRow[];

export const matrixRows: readonly MatrixRow[] = [
  // 3.1 Platform & organization
  {
    row: 'platform.org.create / suspend / reactivate',
    permission: 'platform.org.manage',
    scopes: { platform_admin: 'P' },
  },
  { row: 'platform.org.list', permission: 'platform.org.manage', scopes: { platform_admin: 'P' } },
  {
    row: 'org.read',
    permission: 'org.read',
    // PT gets only the public subset through a separate entry point, not this permission.
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'O', doctor: 'O', receptionist: 'O' },
  },
  { row: 'org.update', permission: 'org.update', scopes: { org_owner: 'O', org_admin: 'O' } },
  {
    row: 'org.ownership.transfer',
    permission: 'org.ownership.transfer',
    scopes: { org_owner: 'O' },
  },
  {
    row: 'branch.create / deactivate',
    permission: 'branch.manage',
    scopes: { org_owner: 'O', org_admin: 'O' },
  },
  {
    row: 'branch.update',
    permission: 'branch.update',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B' },
  },
  {
    row: 'member.list',
    permission: 'member.list',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B' },
  },
  {
    row: 'member.invite / assign_role',
    permission: 'member.manage',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B' },
  },
  {
    row: 'member.remove',
    permission: 'member.manage',
    // Footnote 2 (cannot remove owner/peer) is a service rule, not a scope difference.
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B' },
  },
  { row: 'audit.read', permission: 'audit.read', scopes: { org_owner: 'O', org_admin: 'O' } },
  {
    row: 'audit.patient_access.read',
    permission: 'audit.read',
    scopes: { org_owner: 'O', org_admin: 'O' },
  },

  // 3.2 Doctors & scheduling
  {
    row: 'doctor.profile.manage',
    permission: 'doctor.profile.manage',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'doctor.registration.manage',
    permission: 'doctor.registration.manage',
    scopes: { org_owner: 'O' },
  },
  {
    row: 'availability.read',
    permission: 'schedule.read',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      doctor: 'B',
      receptionist: 'B',
    },
  },
  {
    row: 'availability.manage',
    permission: 'doctor.schedule.manage',
    scopes: availabilityManagers,
  },
  {
    row: 'slots.read',
    permission: 'slots.read',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      doctor: 'B',
      receptionist: 'B',
      patient: 'O',
    },
  },
  {
    row: 'appointment.read',
    permission: 'appointment.read',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      doctor: ['B', 'Own'],
      receptionist: 'B',
      patient: 'Own',
    },
  },
  {
    row: 'appointment.create',
    permission: 'appointment.manage',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      doctor: 'Own',
      receptionist: 'B',
      patient: 'Own',
    },
  },
  {
    row: 'appointment.override_availability',
    permission: 'appointment.override_availability',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B', doctor: 'Own' },
  },
  {
    row: 'appointment.reschedule / cancel',
    permission: 'appointment.manage',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      doctor: 'Own',
      receptionist: 'B',
      patient: 'Own',
    },
  },
  {
    row: 'appointment.check_in / no_show',
    permission: 'appointment.check_in',
    scopes: { branch_manager: 'B', doctor: 'Own', receptionist: 'B' },
  },
  {
    row: 'appointment.complete',
    permission: 'appointment.complete',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'appointment_series.create / cancel',
    permission: 'appointment.series.manage',
    // The matrix gives patients "â€”" for series, unlike create/reschedule/cancel.
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      doctor: 'Own',
      receptionist: 'B',
    },
  },

  // 3.3 Patients
  {
    row: 'patient.search / demographics.read',
    permission: 'patient.demographics',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'O',
      doctor: 'O',
      receptionist: 'O',
      patient: 'Own',
    },
  },
  {
    row: 'patient.create',
    permission: 'patient.demographics',
    // PT self-registration creates their own record.
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'O',
      doctor: 'O',
      receptionist: 'O',
      patient: 'Own',
    },
  },
  {
    row: 'patient.demographics.update',
    permission: 'patient.demographics',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'O',
      doctor: 'O',
      receptionist: 'O',
      patient: 'Own',
    },
  },
  {
    row: 'patient.deactivate',
    permission: 'patient.deactivate',
    scopes: { org_owner: 'O', org_admin: 'O' },
  },
  {
    row: 'patient.portal_invite',
    permission: 'patient.verify',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'O', receptionist: 'O' },
  },
  {
    row: 'patient.verification_queue.read',
    permission: 'patient.verify',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'O', receptionist: 'O' },
  },
  {
    row: 'patient.verify',
    permission: 'patient.verify',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'O', receptionist: 'O' },
  },
  {
    row: 'patient.mark_duplicate',
    permission: 'patient.verify',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'O', receptionist: 'O' },
  },
  {
    row: 'insurance_policy.read',
    permission: 'patient.demographics',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'O',
      doctor: 'O',
      receptionist: 'O',
      patient: 'Own',
    },
  },
  {
    row: 'insurance_policy.manage',
    permission: 'insurance.manage',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'O',
      receptionist: 'O',
      patient: 'Own',
    },
  },

  // 3.4 Clinical records (EMR)
  { row: 'chart.read', permission: 'clinical.read', scopes: { doctor: 'O' } },
  { row: 'encounter.open / close', permission: 'clinical.write', scopes: { doctor: 'Own' } },
  {
    row: 'encounter.patient_summary.write / release',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'visit_summary.read',
    permission: 'clinical.released.read',
    scopes: { doctor: 'O', patient: 'Own' },
  },
  { row: 'soap_note.read', permission: 'clinical.read', scopes: { doctor: 'O' } },
  {
    row: 'soap_note.write_draft / sign',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  { row: 'soap_note.amend', permission: 'clinical.write', scopes: { doctor: 'Own' } },
  {
    row: 'diagnosis.read',
    permission: 'clinical.released.read',
    scopes: { doctor: 'O', patient: 'Own' },
  },
  { row: 'diagnosis.write', permission: 'clinical.write', scopes: { doctor: 'Own' } },
  { row: 'allergy.write', permission: 'clinical.allergy.write', scopes: { doctor: 'O' } },
  {
    row: 'prescription.read',
    permission: 'clinical.released.read',
    scopes: { doctor: 'O', patient: 'Own' },
  },
  {
    row: 'prescription.draft / sign / cancel',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  { row: 'lab_order.create / cancel', permission: 'clinical.write', scopes: { doctor: 'Own' } },
  {
    row: 'lab_order.read',
    permission: 'lab.order.read',
    scopes: { doctor: 'O', receptionist: 'B' },
  },
  { row: 'lab_result.enter', permission: 'clinical.write', scopes: { doctor: 'Own' } },
  {
    row: 'lab_result.release_to_patient',
    permission: 'clinical.write',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'lab_result.read',
    permission: 'clinical.released.read',
    scopes: { doctor: 'O', patient: 'Own' },
  },
  {
    row: 'file.upload / download',
    permission: 'clinical.file.access',
    scopes: { doctor: 'O', patient: 'Own' },
  },

  // 3.5 Billing & payments
  {
    row: 'service_code.read',
    permission: 'service_code.read',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'O',
      doctor: 'O',
      receptionist: 'O',
    },
  },
  {
    row: 'service_code.manage',
    permission: 'service_code.manage',
    scopes: { org_owner: 'O', org_admin: 'O' },
  },
  {
    row: 'invoice.read',
    permission: 'invoice.read',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      receptionist: 'B',
      patient: 'Own',
    },
  },
  {
    row: 'invoice.create / edit_draft / issue',
    permission: 'billing.front_desk',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B', receptionist: 'B' },
  },
  {
    row: 'invoice.void',
    permission: 'billing.financial.manage',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B' },
  },
  {
    row: 'payment.record_manual',
    permission: 'billing.front_desk',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B', receptionist: 'B' },
  },
  { row: 'payment.pay_online', permission: 'billing.pay_online', scopes: { patient: 'Own' } },
  {
    row: 'insurance_claim.read / manage',
    permission: 'claims.access',
    scopes: {
      org_owner: 'O',
      org_admin: 'O',
      branch_manager: 'B',
      receptionist: 'B',
      patient: 'Own',
    },
  },
  {
    row: 'report.financial.read',
    permission: 'billing.financial.manage',
    scopes: { org_owner: 'O', org_admin: 'O', branch_manager: 'B' },
  },

  // 3.6 Telehealth
  {
    row: 'video_session.create',
    permission: 'telehealth.create',
    scopes: { branch_manager: 'B', doctor: 'Own', receptionist: 'B' },
  },
  {
    row: 'video_session.join',
    permission: 'telehealth.participate',
    scopes: { doctor: 'Own', patient: 'Own' },
  },
  { row: 'video_session.end', permission: 'telehealth.consult', scopes: { doctor: 'Own' } },
  {
    row: 'video_chat.read / send',
    permission: 'telehealth.participate',
    scopes: { doctor: 'Own', patient: 'Own' },
  },
  {
    row: 'In-call chart view / Rx draft',
    permission: 'telehealth.consult',
    scopes: { doctor: 'Own' },
  },
  {
    row: 'M6 portal.appointment.book',
    permission: 'portal.appointment.book',
    scopes: { patient: 'Own' },
  },
  {
    row: 'M6 portal.appointment.cancel',
    permission: 'portal.appointment.cancel',
    scopes: { patient: 'Own' },
  },
  {
    row: 'M6 portal.appointment.read',
    permission: 'portal.appointment.read',
    scopes: { patient: 'Own' },
  },
  { row: 'M6 portal.profile.read', permission: 'portal.profile.read', scopes: { patient: 'Own' } },
  { row: 'M6 portal.record.read', permission: 'portal.record.read', scopes: { patient: 'Own' } },
  {
    row: 'D57 portal video list, join and chat',
    permission: 'portal.video.read',
    scopes: { patient: 'Own' },
  },
  {
    row: 'D60 portal invoice and claim status read',
    permission: 'portal.billing.read',
    scopes: { patient: 'Own' },
  },
  ...m2aRouteRows,
  ...m2bRouteRows,
  ...m2cRouteRows,
  ...m3aRouteRows,
  ...m3bRouteRows,
];

export const matrixRoles: readonly Role[] = [
  'platform_admin',
  'org_owner',
  'org_admin',
  'branch_manager',
  'doctor',
  'receptionist',
  'patient',
];

export function matrixScopesFor(permission: Permission): Expected {
  const row = matrixRows.find((candidate) => candidate.permission === permission);
  if (!row) throw new Error(`No RBAC matrix row for ${permission}`);
  return row.scopes;
}

export const matrixStaffRanks: Readonly<Record<StaffRole, number>> = {
  org_owner: 4,
  org_admin: 3,
  branch_manager: 2,
  doctor: 1,
  receptionist: 1,
};

function routes(permission: Permission, ...paths: string[]): MatrixRow[] {
  return paths.map((row) => ({ row, permission, scopes: matrixScopesFor(permission) }));
}
export const m4RouteRows = [
  ...routes('patient.verify', 'POST /portal-invitations', 'DELETE /portal-invitations/:id'),
  ...routes(
    'telehealth.participate',
    'GET /appointments/:id/video-session',
    'POST /video-sessions/:id/token',
    'GET /video-sessions/:id/messages',
    'POST /video-sessions/:id/messages',
  ),
  ...routes(
    'telehealth.consult',
    'POST /video-sessions/:id/end',
    'GET /video-sessions/:id/chart',
    'GET /video-sessions/:id/chart/lab-results',
    'GET /video-sessions/:id/chart/visits',
  ),
  ...routes(
    'portal.video.read',
    'GET /portal/video-visits',
    'GET /portal/clinics/:clinicId/video-sessions/:id',
    'POST /portal/clinics/:clinicId/video-sessions/:id/token',
    'GET /portal/clinics/:clinicId/video-sessions/:id/messages',
    'POST /portal/clinics/:clinicId/video-sessions/:id/messages',
  ),
];
export const m5RouteRows = [
  ...routes('service_code.read', 'GET /service-codes'),
  ...routes('service_code.manage', 'POST /service-codes', 'PATCH /service-codes/:id'),
  ...routes('invoice.read', 'GET /invoices', 'GET /invoices/:id'),
  ...routes(
    'billing.front_desk',
    'POST /invoices',
    'PATCH /invoices/:id',
    'DELETE /invoices/:id',
    'POST /invoices/:id/issue',
    'POST /invoices/:id/payments',
  ),
  ...routes('billing.financial.manage', 'POST /invoices/:id/void'),
  ...routes(
    'claims.access',
    'GET /insurance-claims',
    'POST /insurance-claims',
    'GET /insurance-claims/:id',
    'PATCH /insurance-claims/:id',
    'POST /insurance-claims/:id/submit',
    'POST /insurance-claims/:id/record-decision',
    'POST /insurance-claims/:id/record-payment',
  ),
  ...routes('portal.billing.read', 'GET /portal/invoices', 'GET /portal/invoices/:id'),
  ...routes('billing.pay_online', 'POST /portal/invoices/:id/checkout'),
];
export const m6RouteRows = [
  ...routes('portal.profile.read', 'GET /portal/profiles'),
  ...routes(
    'portal.appointment.read',
    'GET /portal/orgs/:slug/branches/:branchId/slots',
    'GET /portal/profiles/:patientId/appointments',
  ),
  ...routes('portal.appointment.book', 'POST /portal/profiles/:patientId/appointments'),
  ...routes('portal.appointment.cancel', 'POST /portal/appointments/:id/cancel'),
  ...routes(
    'portal.record.read',
    'GET /portal/profiles/:patientId/visits',
    'GET /portal/profiles/:patientId/diagnoses',
    'GET /portal/profiles/:patientId/prescriptions',
    'GET /portal/profiles/:patientId/lab-results',
    'GET /portal/profiles/:patientId/lab-results/:id/download',
  ),
  ...routes('portal.billing.read', 'GET /portal/profiles/:patientId/invoices'),
];
