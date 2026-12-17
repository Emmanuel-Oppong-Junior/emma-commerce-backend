import { ImportJobStatus } from '../generated/prisma/client';

const S = ImportJobStatus;

// VALIDATING → VALIDATING is a retried validation run; FAILED → APPLYING re-runs an apply that ran out of attempts
// (only for a validated job: ImportsService checks validatedAt), skipping the rows already applied. APPLYING →
// APPLYING re-runs an apply whose queue job was lost; runs never apply a row twice. A job stuck in VALIDATING or
// APPLYING (its queue job lost) can be cancelled; rows already applied stay applied and the apply stops at its next
// batch.
const NEXT: Record<ImportJobStatus, readonly ImportJobStatus[]> = {
  [S.QUEUED]: [S.VALIDATING, S.CANCELLED, S.FAILED],
  [S.VALIDATING]: [S.VALIDATING, S.VALIDATED, S.FAILED, S.CANCELLED],
  [S.VALIDATED]: [S.APPLYING, S.CANCELLED],
  [S.APPLYING]: [S.APPLYING, S.COMPLETED, S.FAILED, S.CANCELLED],
  [S.FAILED]: [S.APPLYING],
  [S.COMPLETED]: [],
  [S.CANCELLED]: [],
};

export function canMoveImportJob(from: ImportJobStatus, to: ImportJobStatus): boolean {
  return NEXT[from].includes(to);
}

/** The statuses a job may move to `to` from. */
export function importStatusesBefore(to: ImportJobStatus): ImportJobStatus[] {
  return (Object.keys(NEXT) as ImportJobStatus[]).filter((from) => canMoveImportJob(from, to));
}
