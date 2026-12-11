import {
  collection,
  doc,
  getDocs,
  getFirestore,
  runTransaction,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore/lite';
import { auth, firebaseApp, handleFirestoreError, OperationType } from './firebase';

const db = getFirestore(firebaseApp, import.meta.env.VITE_FIRESTORE_DATABASE_ID || '(default)');
import { computePaymentPatch } from '../utils/pilotSafety';
import type {
  Institute,
  LeadRecord,
  FeeAccountRecord,
  OperatorTask,
  TimelineInteraction,
  UserRole,
} from '../utils/revenueLogic';
function toIso(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  return new Date().toISOString();
}

export async function syncUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
}): Promise<void> {
  const ref = doc(db, 'users', params.uid);
  await runTransaction(db, async (tx) => {
    const current = await tx.get(ref);
    const patch = {uid: params.uid, email: params.email.slice(0, 200), displayName: (params.displayName || 'Owner').slice(0,120), role: 'Owner', updatedAt: serverTimestamp()};
    if (current.exists()) tx.update(ref, patch);
    else tx.set(ref, {...patch, createdAt: serverTimestamp()});
  });
}

export interface PaymentReceipt {
  id: string;
  instituteId: string;
  accountId: string;
  amount: number;
  mode: FeeAccountRecord['paymentMode'];
  reference: string;
  source: 'manual' | 'gateway';
  createdAt: string;
}

export interface WorkspaceSnapshot {
  institutes: Institute[];
  leads: LeadRecord[];
  feeAccounts: FeeAccountRecord[];
  tasks: OperatorTask[];
  interactions: TimelineInteraction[];
  payments: PaymentReceipt[];
}

export async function fetchWorkspaceData(uid: string): Promise<WorkspaceSnapshot> {
  const [instSnap, leadSnap, feeSnap, taskSnap, intSnap] = await Promise.all([
    getDocs(query(collection(db, 'institutes'), where('ownerId', '==', uid))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'institutes'),
    ),
    getDocs(query(collection(db, 'leads'), where('ownerId', '==', uid))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'leads'),
    ),
    getDocs(query(collection(db, 'feeAccounts'), where('ownerId', '==', uid))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'feeAccounts'),
    ),
    getDocs(query(collection(db, 'tasks'), where('ownerId', '==', uid))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'tasks'),
    ),
    getDocs(query(collection(db, 'interactions'), where('ownerId', '==', uid))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'interactions'),
    ),
  ]);

  const institutes: Institute[] = instSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      name: String(data.name ?? ''),
      city: String(data.city ?? ''),
      segment: data.segment ?? 'Coaching',
      deskMode: data.deskMode ?? 'both',
      monthlyAdSpend: Number(data.monthlyAdSpend ?? 0),
      avgAdmissionValue: Number(data.avgAdmissionValue ?? 0),
      activeStudents: Number(data.activeStudents ?? 0),
      retainerFee: Number(data.retainerFee ?? 0),
      performanceRate: Number(data.performanceRate ?? 0),
    };
  });

  const leads: LeadRecord[] = leadSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      instituteId: String(data.instituteId ?? ''),
      studentName: String(data.studentName ?? ''),
      guardianName: String(data.guardianName ?? ''),
      phone: String(data.phone ?? ''),
      courseInterest: String(data.courseInterest ?? ''),
      source: data.source ?? 'Meta Ads',
      campaign: String(data.campaign ?? ''),
      stage: data.stage ?? 'New',
      temperature: data.temperature ?? 'Warm',
      decisionMaker: data.decisionMaker ?? 'Parent',
      assignedTo: String(data.assignedTo ?? ''),
      createdAt: toIso(data.createdAt),
      firstContactedAt: data.firstContactedAt ?? null,
      responseMinutes: typeof data.responseMinutes === 'number' ? data.responseMinutes : null,
      demoSlot: data.demoSlot ?? null,
      feeValue: Number(data.feeValue ?? 0),
      lostReason: data.lostReason ?? null,
      preferredLanguage: data.preferredLanguage ?? 'English',
      lastNote: String(data.lastNote ?? ''),
    };
  });

  const feeAccounts: FeeAccountRecord[] = feeSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      instituteId: String(data.instituteId ?? ''),
      studentName: String(data.studentName ?? ''),
      guardianName: String(data.guardianName ?? ''),
      phone: String(data.phone ?? ''),
      classBatch: String(data.classBatch ?? ''),
      termLabel: String(data.termLabel ?? ''),
      totalFee: Number(data.totalFee ?? 0),
      concessionAmount: Number(data.concessionAmount ?? 0),
      concessionReason: data.concessionReason ?? null,
      concessionApprover: data.concessionApprover ?? null,
      paidAmount: Number(data.paidAmount ?? 0),
      dueDate: String(data.dueDate ?? ''),
      daysOverdue: Number(data.daysOverdue ?? 0),
      paymentMode: data.paymentMode ?? 'UPI',
      reconciliationStatus: data.reconciliationStatus ?? 'Pending',
      autoPayEnrolled: Boolean(data.autoPayEnrolled),
      holdSensitive: Boolean(data.holdSensitive),
      holdReason: data.holdReason ?? null,
      promiseStatus: data.promiseStatus ?? 'None',
      promiseDate: data.promiseDate ?? null,
      promiseAmount: typeof data.promiseAmount === 'number' ? data.promiseAmount : null,
      preferredLanguage: data.preferredLanguage ?? 'English',
      cadenceStage: String(data.cadenceStage ?? 'T-7'),
      lastOutboundAt: data.lastOutboundAt ?? null,
    };
  });

  const tasks: OperatorTask[] = taskSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      instituteId: String(data.instituteId ?? ''),
      desk: data.desk ?? 'admissions',
      entityId: String(data.entityId ?? ''),
      contactName: String(data.contactName ?? ''),
      studentName: String(data.studentName ?? ''),
      phone: String(data.phone ?? ''),
      channel: data.channel ?? 'Call',
      title: String(data.title ?? ''),
      assignee: String(data.assignee ?? ''),
      dueAt: String(data.dueAt ?? new Date().toISOString()),
      slaMinutes: Number(data.slaMinutes ?? 5),
      elapsedMinutes: Number(data.elapsedMinutes ?? 0),
      status: data.status ?? 'Pending',
      priority: data.priority ?? 'High',
      outcome: data.outcome ?? null,
      notes: String(data.notes ?? ''),
      preferredLanguage: data.preferredLanguage ?? 'English',
    };
  });

  const interactions: TimelineInteraction[] = intSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      instituteId: String(data.instituteId ?? ''),
      entityId: String(data.entityId ?? ''),
      entityType: data.entityType ?? 'lead',
      channel: data.channel ?? 'Call',
      actor: String(data.actor ?? ''),
      outcome: String(data.outcome ?? ''),
      summary: String(data.summary ?? ''),
      timestamp: String(data.timestamp ?? toIso(data.createdAt)),
    };
  });

  const paymentSnaps = await Promise.all(
    institutes.map((inst) =>
      getDocs(collection(db, 'institutes', inst.id, 'payments')).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, `institutes/${inst.id}/payments`),
      ),
    ),
  );
  const payments: PaymentReceipt[] = paymentSnaps.flatMap((snap) =>
    snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        instituteId: String(data.instituteId ?? ''),
        accountId: String(data.accountId ?? ''),
        amount: Number(data.amount ?? 0),
        mode: (data.mode ?? 'UPI') as FeeAccountRecord['paymentMode'],
        reference: String(data.reference ?? ''),
        source: data.source === 'gateway' ? 'gateway' : 'manual',
        createdAt: toIso(data.createdAt),
      };
    }),
  );

  return { institutes, leads, feeAccounts, tasks, interactions, payments };
}

export type CollectionName = 'institutes' | 'leads' | 'feeAccounts' | 'tasks' | 'interactions';
export type Change = { collection: CollectionName; id: string; data: object; create?: boolean };
export async function commitChanges(uid: string, changes: Change[]): Promise<void> {
  if (auth.currentUser?.uid !== uid) throw new Error('Session changed. Sign in again.');
  if (changes.length > 450) throw new Error('Too many changes; use a smaller import.');
  const batch = writeBatch(db);
  for (const change of changes) {
    const ref = doc(db, change.collection, change.id);
    if (change.create) {
      batch.set(ref, {...change.data, ownerId: uid, createdAt: serverTimestamp(), ...(change.collection === 'interactions' ? {} : {updatedAt: serverTimestamp()})});
    } else batch.update(ref, {...change.data, updatedAt: serverTimestamp()});
  }
  await batch.commit();
}

// A manual ledger entry is not bank/gateway confirmation. Duplicate references
// are rejected transactionally, including simultaneous browser requests.
export async function recordManualPayment(uid: string, account: FeeAccountRecord, amount: number, mode: FeeAccountRecord['paymentMode'], reference: string, audit: TimelineInteraction) {
  if (auth.currentUser?.uid !== uid) throw new Error('Session changed.');
  const normalized = reference.trim().toUpperCase();
  if (!normalized || normalized.length > 100) throw new Error('A real payment reference is required.');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${uid}|${account.instituteId}|${normalized}`));
  const paymentId = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
  const feeRef = doc(db, 'feeAccounts', account.id);
  const paymentRef = doc(db, 'institutes', account.instituteId, 'payments', paymentId);
  return runTransaction(db, async tx => {
    const [current, duplicate] = await Promise.all([tx.get(feeRef), tx.get(paymentRef)]);
    if (!current.exists() || current.data().ownerId !== uid || current.data().instituteId !== account.instituteId) throw new Error('Account unavailable.');
    if (duplicate.exists()) throw new Error('Payment reference already recorded.');
    const data = current.data() as FeeAccountRecord;
    const patch = computePaymentPatch(data, amount, mode);
    tx.update(feeRef, {...patch, lastPaymentId: paymentId, updatedAt: serverTimestamp()});
    tx.set(paymentRef, {id: paymentId, ownerId: uid, instituteId: account.instituteId, accountId: account.id, amount, mode, reference: normalized, source: 'manual', createdAt: serverTimestamp()});
    tx.set(doc(db, 'interactions', audit.id), {...audit, ownerId: uid, createdAt: serverTimestamp()});
    return patch;
  });
}
