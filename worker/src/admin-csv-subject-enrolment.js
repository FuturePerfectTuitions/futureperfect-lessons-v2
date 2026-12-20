// A confirmed lesson row can add a previously absent subject. D1 remains the
// enrolment authority; never match by email, move batches or rewrite credentials.
const clean = value => String(value ?? '').trim();
const norm = value => clean(value).toLowerCase();
export const CSV_ENROLMENT_MARKER = 'csv-subject-enrolment-v1';
export const enabled = env => env?.CSV_SUBJECT_ENROLMENT_ENABLE === 'true';
const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone:'Europe/London', year:'numeric', month:'2-digit', day:'2-digit'
}).format(new Date());
const active = (row, date) => (!row.active_from || row.active_from <= date) &&
  (!row.active_to || date < row.active_to);
const failure = (error, message) => ({error, message});

export async function planSubjectEnrolment(env, item, validation) {
  if (!enabled(env)) return null;
  const date = today();
  const batch = await env.DB.prepare(`SELECT batch_key, subject, school_year, stream,
    academic_year, active_from, active_to FROM batch_definitions
    WHERE UPPER(batch_key) = ?`).bind(clean(item.batchKey).toUpperCase()).first();
  if (!batch) return failure('CSV_BATCH_NOT_FOUND', 'The CSV batch code is not registered. Correct it or create the batch before importing.');
  if (batch.subject !== validation.subject ||
      (item.subjectFromCsv && norm(item.subjectFromCsv) !== validation.subject)) {
    return failure('CSV_SUBJECT_MISMATCH', 'The CSV subject, batch and lesson must refer to the same subject.');
  }
  const rows = (await env.DB.prepare(`SELECT a.batch_key, a.effective_from, a.effective_to,
    b.subject, b.school_year, b.active_from, b.active_to
    FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key = a.batch_key
    WHERE a.portal_user_id_norm = ?`).bind(item.portalUserIdNorm).all()).results || [];
  const current = rows.filter(r => r.effective_from <= date &&
    (!r.effective_to || date < r.effective_to) && active(r, date));
  const same = current.filter(r => r.subject === batch.subject);
  if (same.length) return {action:'UNCHANGED', subject:batch.subject,
    batchKey:batch.batch_key, date, vrEligible:batch.subject === 'english' &&
      batch.stream === '11plus' && same.some(r => r.batch_key === batch.batch_key)};
  // Do not resurrect a withdrawn subject, replay a previous year's membership,
  // or replace an already scheduled assignment when importing an old CSV.
  if (rows.some(r => r.subject === batch.subject)) return failure(
    'CSV_ENROLMENT_REVIEW_REQUIRED', 'This subject has an ended or future enrolment. Review its enrolment before importing; it will not be reactivated automatically.');
  const user = validation.student;
  if (/^(admin|trial)/i.test(item.portalUserIdNorm) || user.isAdmin || user.superuser ||
      /admin|trial/i.test(clean(user.role || user.accountType)) ||
      !['active',''].includes(norm(user.accountStatus || user.status)) ||
      (clean(user.expiresOn || user.expires) && clean(user.expiresOn || user.expires) < date)) {
    return failure('CSV_ACTIVE_STUDENT_REQUIRED', 'Automatic subject enrolment requires an active ordinary student account.');
  }
  const years = [...new Set(current.map(r => Number(r.school_year)))];
  if ((!years.length && Number(user.schoolYear) && Number(user.schoolYear) !== Number(batch.school_year)) ||
      years.some(year => year !== Number(batch.school_year))) return failure(
    'CSV_ENROLMENT_YEAR_MISMATCH', 'The new subject batch is in a different school year. Review the batch before importing.');
  const yearStart = `${Number(date.slice(0,4)) - (Number(date.slice(5,7)) < 9 ? 1 : 0)}-09-01`;
  if (!active(batch, date) || !active(batch, item.lessonDate) || item.lessonDate < yearStart) {
    return failure('CSV_ENROLMENT_DATE_MISMATCH', 'A new subject requires a current batch and a lesson in the current academic year.');
  }
  const pending = await env.DB.prepare(`SELECT transfer_id FROM student_batch_transfers
    WHERE target_id = ? AND state = 'pending' LIMIT 1`).bind(item.portalUserIdNorm).first();
  if (pending) return failure('CSV_TRANSFER_PENDING', 'Complete the pending batch transfer before adding a subject.');
  return {action:'ADD_SUBJECT', subject:batch.subject, batchKey:batch.batch_key,
    effectiveFrom:item.lessonDate < date ? item.lessonDate : date, date,
    vrEligible:batch.subject === 'english' && batch.stream === '11plus'};
}

// Include this in the SAME D1 transaction as the lesson grant. The conditional
// insert prevents duplicate/competing memberships, even with concurrent imports.
export function subjectEnrolmentStatements(env, item, plan) {
  if (plan?.action !== 'ADD_SUBJECT') return [];
  const now = new Date().toISOString();
  return [env.DB.prepare(`INSERT INTO student_batch_assignments
    (portal_user_id_norm, batch_key, effective_from, effective_to, created_at, updated_at)
    SELECT ?, ?, ?, NULL, ?, ? WHERE NOT EXISTS (
      SELECT 1 FROM student_batch_assignments a JOIN batch_definitions b ON b.batch_key = a.batch_key
      WHERE a.portal_user_id_norm = ? AND b.subject = ?
    )`).bind(item.portalUserIdNorm, plan.batchKey, plan.effectiveFrom, now, now,
      item.portalUserIdNorm, plan.subject)];
}

export async function verifySubjectEnrolment(env, item, plan) {
  if (!plan) return {};
  if (plan.action === 'ADD_SUBJECT') {
    const row = await env.DB.prepare(`SELECT batch_key FROM student_batch_assignments
      WHERE portal_user_id_norm = ? AND batch_key = ? AND effective_from <= ?
      AND (effective_to IS NULL OR effective_to > ?)`).bind(
      item.portalUserIdNorm, plan.batchKey, plan.date, plan.date).first();
    if (!row) throw new Error('CSV_ENROLMENT_CONCURRENT_CHANGE');
  }
  return {enrolmentStatus:plan.action === 'ADD_SUBJECT' ? 'SUBJECT_ADDED' : 'UNCHANGED',
    enrolmentSubject:plan.subject, enrolmentBatch:plan.batchKey};
}
