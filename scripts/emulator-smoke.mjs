// Run ONLY against local Firebase emulators, never production.
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  applyActionCode,
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';

const projectId = 'demo-eduyield';
const authHost = 'http://127.0.0.1:9099';
const stamp = Date.now();

async function client(name, verify = true) {
  const app = initializeApp({ apiKey: 'demo-key', projectId, appId: 'demo' }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, authHost, { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const email = `${name}-${stamp}@example.test`;
  const credential = await createUserWithEmailAndPassword(auth, email, 'local-smoke-only-123');
  if (verify) {
    await sendEmailVerification(credential.user);
    const response = await fetch(`${authHost}/emulator/v1/projects/${projectId}/oobCodes`);
    assert.ok(response.ok);
    const data = await response.json();
    const code = data.oobCodes.find((c) => c.email === email && c.requestType === 'VERIFY_EMAIL');
    assert.ok(code, 'verification code missing');
    await applyActionCode(auth, code.oobCode);
    await credential.user.reload();
    await credential.user.getIdToken(true);
  }
  return { app, auth, db, uid: credential.user.uid };
}

let a, b, unverified;
try {
  a = await client('owner-a', true);
  b = await client('owner-b', true);
  unverified = await client('unverified-c', false);

  const inst = `i-${stamp}`,
    fee = `fee-${stamp}`,
    lead = `lead-${stamp}`,
    intId = `int-${stamp}`;

  const institute = {
    id: inst,
    ownerId: a.uid,
    name: 'Example Institute',
    city: 'Example City',
    segment: 'Coaching',
    deskMode: 'both',
    monthlyAdSpend: 0,
    avgAdmissionValue: 0,
    activeStudents: 0,
    retainerFee: 0,
    performanceRate: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Unverified user denied
  await assert.rejects(
    setDoc(doc(unverified.db, 'institutes', `u-${stamp}`), {
      ...institute,
      id: `u-${stamp}`,
      ownerId: unverified.uid,
    }),
    (e) => e.code === 'permission-denied',
  );

  // Owner isolation & spoof denial
  await setDoc(doc(a.db, 'institutes', inst), institute);
  await assert.rejects(getDoc(doc(b.db, 'institutes', inst)), (e) => e.code === 'permission-denied');
  await assert.rejects(
    setDoc(doc(b.db, 'institutes', `spoof-${stamp}`), { ...institute, id: `spoof-${stamp}` }),
    (e) => e.code === 'permission-denied',
  );

  // Lead terminal lock
  const leadRef = doc(a.db, 'leads', lead);
  await setDoc(leadRef, {
    id: lead,
    ownerId: a.uid,
    instituteId: inst,
    studentName: 'Example Student',
    guardianName: 'Example Guardian',
    phone: '9876543210',
    courseInterest: 'NEET',
    source: 'Meta Ads',
    campaign: 'Test',
    stage: 'Admitted',
    temperature: 'Hot',
    decisionMaker: 'Parent',
    assignedTo: 'Owner',
    feeValue: 50000,
    preferredLanguage: 'Hindi',
    lastNote: 'Admitted',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await assert.rejects(
    updateDoc(leadRef, { stage: 'New', updatedAt: serverTimestamp() }),
    (e) => e.code === 'permission-denied',
  );

  // Fee ledger, direct tamper denial, atomic receipt, immutable receipt, replay denial, reconciliation & delete denial
  const account = {
    id: fee,
    ownerId: a.uid,
    instituteId: inst,
    studentName: 'Example Student',
    guardianName: 'Example Guardian',
    phone: '9876543210',
    classBatch: '8',
    termLabel: 'Term 1',
    totalFee: 1000,
    concessionAmount: 0,
    paidAmount: 0,
    dueDate: '2026-12-10',
    daysOverdue: 0,
    paymentMode: 'UPI',
    reconciliationStatus: 'Pending',
    autoPayEnrolled: false,
    holdSensitive: false,
    promiseStatus: 'None',
    preferredLanguage: 'English',
    cadenceStage: 'Manual review',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const feeRef = doc(a.db, 'feeAccounts', fee);
  await setDoc(feeRef, account);
  await assert.rejects(getDoc(doc(b.db, 'feeAccounts', fee)), (e) => e.code === 'permission-denied');
  await assert.rejects(
    updateDoc(feeRef, { paidAmount: 500, updatedAt: serverTimestamp() }),
    (e) => e.code === 'permission-denied',
  );
  await assert.rejects(deleteDoc(feeRef), (e) => e.code === 'permission-denied');

  const paymentId = `receipt-${stamp}`,
    receipt = doc(a.db, 'institutes', inst, 'payments', paymentId);
  const batch = writeBatch(a.db);
  batch.update(feeRef, { paidAmount: 500, lastPaymentId: paymentId, updatedAt: serverTimestamp() });
  batch.set(receipt, {
    id: paymentId,
    ownerId: a.uid,
    instituteId: inst,
    accountId: fee,
    amount: 500,
    mode: 'UPI',
    reference: 'LOCAL-ONLY',
    source: 'manual',
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  assert.equal((await getDoc(feeRef)).data().paidAmount, 500);
  await assert.rejects(updateDoc(receipt, { amount: 900 }), (e) => e.code === 'permission-denied');
  await assert.rejects(
    updateDoc(feeRef, { paidAmount: 1000, lastPaymentId: paymentId, updatedAt: serverTimestamp() }),
    (e) => e.code === 'permission-denied',
  );

  // Manual reconciliation review & concession update allowed
  await updateDoc(feeRef, { reconciliationStatus: 'Matched', updatedAt: serverTimestamp() });
  await updateDoc(feeRef, {
    concessionAmount: 100,
    concessionReason: 'Merit',
    concessionApprover: 'Owner',
    cadenceStage: 'Manual review',
    updatedAt: serverTimestamp(),
  });

  // Append-only interaction audit trail
  const intRef = doc(a.db, 'interactions', intId);
  await setDoc(intRef, {
    id: intId,
    ownerId: a.uid,
    instituteId: inst,
    entityId: fee,
    entityType: 'fee',
    channel: 'Audit',
    actor: a.uid,
    outcome: 'Tested',
    summary: 'Smoke audit entry',
    timestamp: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });
  await assert.rejects(updateDoc(intRef, { summary: 'Tampered' }), (e) => e.code === 'permission-denied');
  await assert.rejects(deleteDoc(intRef), (e) => e.code === 'permission-denied');

  console.log(
    'Emulator smoke passed: unverified denial, owner isolation, spoof denial, terminal lead lock, direct ledger tamper denial, atomic receipt, immutable receipt, replay denial, reconciliation/concession rules, append-only audit.',
  );
} finally {
  if (a) await deleteApp(a.app);
  if (b) await deleteApp(b.app);
  if (unverified) await deleteApp(unverified.app);
}
