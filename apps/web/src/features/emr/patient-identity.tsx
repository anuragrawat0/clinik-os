import type { ReactNode } from 'react';

/** The patient's name beside the MRN. A long name wraps, so it is never cut off. */
export function PatientIdentity({
  patient,
  children,
}: {
  patient: { patientName: string; mrn: string };
  children?: ReactNode;
}) {
  return (
    <p className="text-muted-foreground wrap-anywhere">
      <strong className="text-foreground">{patient.patientName}</strong> · {patient.mrn}
      {children}
    </p>
  );
}
