import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  emailTypeForItem,
  continuingLessonFromRemarks,
  partialProgressFromRemarks,
  prelessonSheetsFromRemarks,
  validateParentEmailFields,
  buildParentEmail,
  sendParentEmail,
  slideText,
  ongoingSlideText,
  SIGNATURE_CID,
  SIGNATURE_SOURCE_URL
} from '../worker/src/parent-email.js';
import {
  normalYearFromCsv,
  normaliseLessonLabelForYear,
  normaliseCsvInputRow,
  emailItemFromRow,
  decoratePreview
} from '../worker/src/admin-lesson-release-import-email.js';

// Production fetches this clean PNG server-side and passes the exact binary
// bytes to Cloudflare Email Sending as an ArrayBuffer CID attachment. Lock the
// committed source image so a cropped/blank replacement cannot regress again.
assert.equal(
  SIGNATURE_SOURCE_URL,
  'https://futureperfecttuitions.github.io/futureperfect-lessons-v2/assets/sej-email-signature-clean.png?v=20260908-inline'
);
const signatureAsset = readFileSync(new URL('../assets/sej-email-signature-clean.png', import.meta.url));
assert.equal(signatureAsset.length, 13164);
assert.deepEqual([...signatureAsset.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
assert.equal(signatureAsset.readUInt32BE(16), 700);
assert.equal(signatureAsset.readUInt32BE(20), 183);
assert.equal(
  createHash('sha256').update(signatureAsset).digest('hex'),
  '148a62e82fb99990cf1f51c46b50f290ca648f5295b41eb08a384094d5ffc099'
);

// Normal Year 4/5/6 rows may arrive with L1/L2/L3 prefixes. The Year column,
// not the supplied L-number, is authoritative for normal students.
assert.equal(normalYearFromCsv('Year 4'), 4);
assert.equal(normalYearFromCsv('Year 5'), 5);
assert.equal(normalYearFromCsv('Year 6'), 6);
assert.equal(normalYearFromCsv('Year 4 11+ S'), null);
assert.equal(normaliseLessonLabelForYear('Year 4', 'L3T1M01 Number and Place Value I'), 'Y4T1M01 Number and Place Value I');
assert.equal(normaliseLessonLabelForYear('Year 5', 'L1T2M07 Fractions'), 'Y5T2M07 Fractions');
assert.equal(normaliseLessonLabelForYear('Year 6', 'L2T3M09 Ratio'), 'Y6T3M09 Ratio');
assert.equal(normaliseLessonLabelForYear('Year 4 11+ S', 'L1T1M01 Number and Place Value I'), 'L1T1M01 Number and Place Value I');
assert.equal(normaliseLessonLabelForYear('Year 5 11+', 'L2T1M01 Number and Place Value I'), 'L2T1M01 Number and Place Value I');

const normalized = normaliseCsvInputRow({
  Year:'Year 5',
  Lesson:'L3T1M01 Number and Place Value I'
});
assert.equal(normalized.Lesson, 'Y5T1M01 Number and Place Value I');

const upcomingRow = {
  Name:'Annisha',
  Year:'Year 5',
  Subject:'English',
  Lesson:'L2T1E01 Descriptive Writing Settings and Atmosphere',
  LessonDated:'7th September 2026',
  LessonStatus:'Ready',
  Remarks:'VR Sheets to be printed',
  Mode:'Y511OE1',
  Parent:'Sheetal',
  Email:'sara_shinde@hotmail.co.uk',
  Student:'Ann3009'
};
const completedRow = {
  Name:'Elaine',
  Year:'Year 6',
  Subject:'Maths',
  Lesson:'L3T1M33 Harry Potter Mystery',
  LessonDated:'15th July 2026',
  LessonStatus:'Completed',
  Remarks:'',
  Mode:'Y6FM',
  Parent:'Teena',
  Email:'Liteena@gmail.com',
  Student:'ElaineTest'
};
const ongoingRow = {
  Name:'Ava',
  Year:'Year 4',
  Subject:'Maths',
  Lesson:'L1T1M26 Time 2',
  LessonDated:'8th July 2026',
  LessonStatus:'Slide 25',
  Remarks:'',
  Mode:'Y4FM',
  Parent:'Claire',
  Email:'claire@example.com',
  Student:'Ava2007'
};

const upcoming = emailItemFromRow(upcomingRow, 0);
const completed = emailItemFromRow(completedRow, 1);
const ongoing = emailItemFromRow(ongoingRow, 2);

assert.equal(upcoming.lessonLabel, 'Y5T1E01 Descriptive Writing Settings and Atmosphere');
assert.equal(completed.lessonLabel, 'Y6T1M33 Harry Potter Mystery');
assert.equal(ongoing.lessonLabel, 'Y4T1M26 Time 2');
assert.equal(upcoming.emailType, 'UPCOMING');
assert.equal(completed.emailType, 'COMPLETED');
assert.equal(ongoing.emailType, 'ONGOING');
assert.equal(emailTypeForItem({ lessonStatus:'Ready', batchKey:'Y5FE' }), '');
assert.equal(emailTypeForItem({ lessonStatus:'Not Completed', batchKey:'Y5FM' }), '');
assert.equal(emailTypeForItem({ lessonStatus:'Slide 9', batchKey:'Y5FM' }), 'ONGOING');
assert.equal(emailTypeForItem({ lessonStatus:'something COMPLETED today', batchKey:'Y5FM' }), 'COMPLETED');
assert.equal(partialProgressFromRemarks('Completed till slide 10'), true);
assert.equal(partialProgressFromRemarks('Completed up to slide 18'), true);
assert.equal(partialProgressFromRemarks('Completed the lesson'), false);
assert.equal(emailTypeForItem({ lessonStatus:'Completed', remarks:'Completed till slide 10', batchKey:'Y6FM' }), 'COMPLETED');
assert.equal(emailTypeForItem({ lessonStatus:'Completed', remarks:'Start from slide 1', batchKey:'Y4FM' }), 'COMPLETED');
assert.equal(emailTypeForItem({ lessonStatus:'Completed', remarks:'Homework uploaded', batchKey:'Y6FM' }), 'COMPLETED');

// A Ready online row with "Start from ..." is a continuation of the previous
// session. It must not require a new PreLesson-Sheets remark or trigger another
// upcoming parent email; the Portal release itself must remain valid.
assert.equal(continuingLessonFromRemarks('Start from 10'), true);
assert.equal(continuingLessonFromRemarks('Start from slide 16'), true);
assert.equal(continuingLessonFromRemarks('Continue from page 4'), true);
assert.equal(continuingLessonFromRemarks('PreLesson Sheets to be printed'), false);
const continuingRow = {
  ...upcomingRow,
  LessonDated:'14th September 2026',
  Remarks:'Start from 10'
};
const continuing = emailItemFromRow(continuingRow, 3);
assert.equal(continuing.emailType, '');
const continuingPreview = decoratePreview({
  ok:true,
  results:[{
    index:0,
    ok:true,
    action:'ALREADY_PRELESSON',
    portalUserId:'Ann3009',
    lessonLabel:'Y5T1E01 Descriptive Writing Settings and Atmosphere'
  }],
  summary:{ total:1, releasable:1, skipped:0, errors:0 }
}, [normaliseCsvInputRow(continuingRow)], null);
assert.equal(continuingPreview.results[0].ok, true);
assert.equal(continuingPreview.results[0].action, 'ALREADY_PRELESSON');
assert.equal(continuingPreview.results[0].emailAction, 'NO_EMAIL');
assert.equal(continuingPreview.summary.errors, 0);
assert.equal(continuingPreview.summary.emailEligible, 0);

assert.equal(prelessonSheetsFromRemarks('VR Sheets to be printed'), true);
assert.equal(prelessonSheetsFromRemarks('PreLesson Sheets to be printed'), true);
assert.equal(prelessonSheetsFromRemarks('For this session, there are no PreLesson Sheets to be printed'), false);
assert.equal(prelessonSheetsFromRemarks(''), null);
for (const label of ['PreLesson Sheets', 'Pre Lesson Sheet', 'Pre-Lesson Sheets', 'VR Sheets', 'VR PreLesson Sheets', 'ICE Sheet', 'ICE Sheets', 'VR ICE Sheets', '11+ ICE Sheets']) {
  assert.equal(prelessonSheetsFromRemarks(`${label} to be printed`), true, label);
  assert.equal(prelessonSheetsFromRemarks(`No ${label} to be printed`), false, label);
}
assert.equal(prelessonSheetsFromRemarks('2  iCe  sHeEtS to be printed'), true);
assert.equal(prelessonSheetsFromRemarks('VR Sheets AND PreLesson Sheets BOTH to be printed'), true);
assert.equal(prelessonSheetsFromRemarks('Practice sheets'), null);
assert.deepEqual(validateParentEmailFields({ ...upcoming, remarks: '' }), [
  'EMAIL_PRELESSON_REMARKS_REQUIRED', 'Remarks must say whether ICE Sheets are to be printed.'
]);
assert.equal(slideText('Slide 25'), 'Slide 25');
assert.equal(slideText('continue from slide 12A'), 'Slide 12A');

const upcomingMail = buildParentEmail(upcoming);
assert.equal(
  upcomingMail.subject,
  'Upcoming lesson for Annisha on 7th September 2026 – Please print the ICE Sheets'
);
assert.match(upcomingMail.html, /Hello Sheetal,/);
assert.match(upcomingMail.html, /<strong>&quot;Y5T1E01 Descriptive Writing Settings and Atmosphere&quot;<\/strong>/);
const printInstructions = "Please print the ICE Sheets (In-Class Exercises) available on your child's portal before the lesson. Please leave them blank, as your child will complete them during the lesson under the tutor's guidance.";
assert.ok(upcomingMail.text.includes(printInstructions));
assert.ok(upcomingMail.html.includes(printInstructions.replaceAll("'", '&#39;')));
assert.doesNotMatch(upcomingMail.html, /attached the VR PreLesson/i);
assert.equal(SIGNATURE_CID, 'fpt-email-signature-clean');
assert.match(upcomingMail.html, /src="cid:fpt-email-signature-clean"/);

const noSheetsMail = buildParentEmail({
  ...upcoming,
  remarks:'No PreLesson Sheets to be printed'
});
assert.match(noSheetsMail.subject, /No ICE Sheets to print$/);
assert.match(noSheetsMail.html, /There are no ICE Sheets to print for this lesson\./);
assert.match(noSheetsMail.text, /There are no ICE Sheets to print for this lesson\./);
assert.doesNotMatch(noSheetsMail.html + noSheetsMail.text, /please print|leave them blank/i);

const completedMail = buildParentEmail(completed);
assert.equal(
  completedMail.subject,
  "Completed Lesson: Update on Elaine's Lesson and its homework, for the session on 15th July 2026."
);
assert.match(completedMail.html, /Elaine's class has studied/);
assert.match(completedMail.html, /The homework has already been uploaded so Elaine should be able to complete it this week\./);

const ongoingMail = buildParentEmail(ongoing);
assert.equal(
  ongoingMail.subject,
  "Ongoing Lesson: Update on Ava's Lesson and its homework, for the session on 8th July 2026."
);
assert.match(ongoingMail.html, /we will start from Slide 25 next session/);
assert.match(ongoingMail.html, /color:#ff0000/);
for (const body of [ongoingMail.html, ongoingMail.text]) {
  assert.match(body, /If your child used any ICE Sheets \(In-Class Exercises\).*same sheets ready/);
  assert.doesNotMatch(body, /please print|leave them blank/i);
}
for (const mail of [upcomingMail, noSheetsMail, ongoingMail, completedMail]) {
  assert.doesNotMatch(mail.subject + mail.html + mail.text, /pre[ -]?lesson/i);
}

// Exercise CSV through the shared template with synthetic inputs, without a transport.
for (const year of [2, 3, 4, 5, 6]) {
  for (const subject of ['English', 'Maths', 'Verbal Reasoning']) {
    const row = {
      Name: 'Pupil', Parent: 'Parent', Student: 'test', Email: 'parent@example.invalid',
      Year: `Year ${year}`, Subject: subject, Lesson: 'Sample lesson', LessonDated: '10 January 2027',
      Mode: `Y${year}O${subject[0]}`, LessonStatus: 'Ready', Remarks: 'ICE Sheets to be printed'
    };
    const item = emailItemFromRow(row);
    assert.equal(validateParentEmailFields(item), null);
    const mail = buildParentEmail(item);
    assert.equal(mail.emailType, 'UPCOMING');
    assert.ok(mail.text.includes(printInstructions));
    assert.deepEqual(buildParentEmail(emailItemFromRow({ ...row, Remarks: 'PreLesson Sheets to be printed' })), mail);
    const noPrint = buildParentEmail(emailItemFromRow({ ...row, Remarks: 'No ICE Sheets to print' }));
    assert.match(noPrint.subject, /No ICE Sheets to print$/);
    assert.equal(buildParentEmail(emailItemFromRow({ ...row, Mode: `Y${year}F${subject[0]}` })), null);
    assert.equal(buildParentEmail(emailItemFromRow({ ...row, Remarks: 'Start from slide 5. ICE Sheets' })), null);
  }
}

const aaravCompletedRow = {
  Name:'Aarav', Year:'Year 6', Subject:'Maths',
  Lesson:'Y6MS1 SATs Preparation Measurement',
  LessonDated:'12 September 2026', LessonStatus:'Completed',
  Remarks:'Completed till slide 10', Mode:'Y611FM', Parent:'Shyna',
  Email:'aa.aroraschools@gmail.com', Student:'Aar1811'
};
const aaravCompleted = emailItemFromRow(aaravCompletedRow, 4);
assert.equal(aaravCompleted.emailType, 'COMPLETED');
const aaravMail = buildParentEmail(aaravCompleted);
assert.equal(aaravMail.subject, "Completed Lesson: Update on Aarav's Lesson and its homework, for the session on 12 September 2026.");
assert.match(aaravMail.html, /We have completed the lesson/);
assert.doesNotMatch(aaravMail.html, /we will start from Slide 10 next session/);

// The preview exposes the intended parent email action but performs no send.
const preview = decoratePreview({
  ok:true,
  results:[{
    index:0,
    ok:true,
    action:'GRANT_PRELESSON',
    portalUserId:'Ann3009',
    lessonLabel:'Y5T1E01 Descriptive Writing Settings and Atmosphere'
  }],
  summary:{ total:1, releasable:1, skipped:0, errors:0 }
}, [normaliseCsvInputRow(upcomingRow)], null);
assert.equal(preview.results[0].emailAction, 'SEND_UPCOMING');
assert.equal(preview.results[0].parent, 'Sheetal');
assert.equal(preview.results[0].parentEmail, 'sara_shinde@hotmail.co.uk');
assert.equal(preview.summary.emailEligible, 1);

// Cloudflare Email Sending structured payload uses the Workers attachment
// schema: exact binary content in an ArrayBuffer plus camel-case contentId.
const TEST_SIGNATURE_BASE64 = 'dGVzdC1zaWduYXR1cmU=';
const sentPayloads = [];
const env = {
  PARENT_EMAIL_SIGNATURE_BASE64: TEST_SIGNATURE_BASE64,
  EMAIL:{
    async send(payload) {
      sentPayloads.push(payload);
      return { messageId:'synthetic-message-id' };
    }
  }
};
const sent = await sendParentEmail(env, upcoming);
assert.equal(sent.ok, true);
assert.equal(sent.status, 'SENT');
assert.equal(sent.messageId, 'synthetic-message-id');
assert.equal(sentPayloads.length, 1);
const payload = sentPayloads[0];
assert.deepEqual(payload.from, { email:'sej@futureperfect.education', name:'Sejal Dalal' });
assert.equal(payload.to, 'sara_shinde@hotmail.co.uk');
assert.deepEqual(payload.cc, { email:'barkha@futureperfect.education', name:'Barkha' });
assert.equal(payload.attachments.length, 1);
assert.equal(payload.attachments[0].filename, 'fpt-email-signature.png');
assert.equal(payload.attachments[0].type, 'image/png');
assert.equal(payload.attachments[0].disposition, 'inline');
assert.equal(payload.attachments[0].contentId, 'fpt-email-signature-clean');
assert.equal('content_id' in payload.attachments[0], false);
assert.ok(payload.attachments[0].content instanceof ArrayBuffer);
assert.equal(new TextDecoder().decode(new Uint8Array(payload.attachments[0].content)), 'test-signature');

// A delivery failure is reported as an email failure; it does not throw and
// therefore cannot roll back a Portal entitlement already committed before send.
const failed = await sendParentEmail({
  PARENT_EMAIL_SIGNATURE_BASE64: TEST_SIGNATURE_BASE64,
  EMAIL:{ async send() { throw Object.assign(new Error('Synthetic delivery failure'), { code:'DELIVERY_FAILURE' }); } }
}, completed);
assert.equal(failed.ok, false);
assert.equal(failed.status, 'DELIVERY_FAILURE');
assert.match(failed.message, /Synthetic delivery failure/);

console.log('Parent CSV email triggers, completed-status precedence, continuation handling, formatting, locked clean signature bytes, Workers contentId linkage, L-prefix normalisation and Cloudflare delivery: PASS');
