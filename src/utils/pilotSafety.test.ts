import test from 'node:test';
import assert from 'node:assert/strict';
import { asPaise, computeConcessionPatch, computePaymentPatch, firstCallTask, indiaDate, indiaHour, overdueDays, validateFee } from './pilotSafety.ts';
import { buildFeesCsv, buildLeadsCsv, canContactParent, computeFeeDue, escapeCsvCell, evaluateLeadSla, parseAndDedupeCsv, type FeeAccountRecord, type LeadRecord } from './revenueLogic.ts';
const account = {totalFee:100.30, concessionAmount:10.10,paidAmount:20.10,holdSensitive:false,daysOverdue:7,cadenceStage:'Manual review',promiseStatus:'Active',phone:'9876543210',dueDate:'2026-12-01'} as FeeAccountRecord;
test('money: exact paise and no overpayment or negative payment',()=>{
  assert.equal(asPaise(0.29),29); assert.equal(computeFeeDue(account),70.10);
  assert.throws(()=>asPaise(NaN)); assert.throws(()=>asPaise(-1)); assert.throws(()=>asPaise(1.001));
  assert.throws(()=>computePaymentPatch(account,70.11,'UPI')); assert.throws(()=>computePaymentPatch(account,0,'UPI'));
  const result=computePaymentPatch(account,70.10,'UPI'); assert.equal(result.paidAmount,90.20);assert.equal(result.cadenceStage,'Settled');assert.equal(result.reconciliationStatus,'Pending');assert.equal(result.promiseStatus,'Active');
});
test('payments preserve a sensitive hold',()=>{assert.equal(computePaymentPatch({...account,holdSensitive:true},70.10,'Cash').cadenceStage,'Hold');});
test('invalid opening fee balances rejected',()=>{assert.throws(()=>validateFee({...account,paidAmount:100})); assert.doesNotThrow(()=>validateFee(account));});
test('India time/date across UTC midnight and quiet hour boundary',()=>{
  const evening = new Date('2026-12-10T15:30:00Z'); assert.equal(indiaHour(evening),21);assert.equal(canContactParent({holdSensitive:false,localHour:indiaHour(evening),outboundCountTodayOnChannel:0}).allowed,false);
  const midnight = new Date('2026-12-10T19:00:00Z'); assert.equal(indiaDate(midnight),'2026-12-11');assert.equal(overdueDays('2026-12-10',midnight),1);assert.equal(overdueDays('2026-12-13',midnight),0);assert.throws(()=>overdueDays('2026-02-31',midnight));
});
test('lead task has a real five-minute deadline and stable ID',()=>{
  const lead={id:'lead-123',instituteId:'tenant-1',createdAt:'2026-12-10T10:00:00Z',guardianName:'Example Guardian',studentName:'Example Student',phone:'9876543210',courseInterest:'JEE',assignedTo:'Owner',preferredLanguage:'Hindi'} as LeadRecord;
  const task=firstCallTask(lead);assert.equal(task.id,'task-lead-123');assert.equal(task.dueAt,'2026-12-10T10:05:00.000Z');assert.equal(task.entityId,lead.id);
  assert.equal(evaluateLeadSla({createdAt:lead.createdAt,firstContactedAt:null,responseMinutes:null},new Date('2026-12-10T10:05:01Z')).status,'Breached');
});
test('CSV quoted commas, newlines, BOM, escaped quotes and normalized duplicates',()=>{
  const csv='\uFEFFstudent,phone,course\r\n"Student, A",+91 9876543210,"Line 1\nLine ""2"""\r\nStudent B,9876543210,JEE';
  const result=parseAndDedupeCsv(csv,[],10000);assert.equal(result.importedCount,1);assert.equal(result.duplicateCount,1);assert.equal(result.rows[0].student,'Student, A');assert.equal(result.rows[0].course,'Line 1\nLine "2"');assert.equal(result.estimatedLeakageValue,200);
});
test('CSV invalid shape or unsafe headers fail rather than silently inventing records',()=>{
  for (const csv of ['student,phone\nA','student,phone\nA,123','phone,phone\n9876543210,9876543210','__proto__,phone\nA,9876543210','student,phone\n"A,9876543210','student,phone\nA,abc9876543210']) assert.throws(()=>parseAndDedupeCsv(csv,[],100));
});
test('a fully paid CSV does not fabricate recoverable value',()=>{const result=parseAndDedupeCsv('student,phone,due\nExample,9876543210,0',[],60000);assert.equal(result.estimatedLeakageValue,0);});

test('fee import does not silently discard siblings or separate due dates',()=>{
 const result=parseAndDedupeCsv('student,phone,class,due_date,due\nA,9876543210,8,2026-12-01,100\nB,9876543210,9,2026-12-01,100\nA,9876543210,8,2027-01-01,100\nA,9876543210,8,2026-12-01,100',[],0,'fees');
 assert.equal(result.importedCount,3);assert.equal(result.duplicateCount,1);assert.equal(result.estimatedLeakageValue,300);
});

test('concession calculation enforces paise balance bounds, approver metadata, and hold preservation',()=>{
  assert.throws(()=>computeConcessionPatch(account, 10, '', 'Principal'));
  assert.throws(()=>computeConcessionPatch(account, 90, 'Exceeds unpaid', 'Principal'));
  const settled = computeConcessionPatch(account, 80.20, 'Merit Waiver', 'Principal');
  assert.equal(settled.concessionAmount, 80.20);
  assert.equal(settled.cadenceStage, 'Settled');
  const held = computeConcessionPatch({...account, holdSensitive: true}, 80.20, 'Hardship Waiver', 'Principal');
  assert.equal(held.cadenceStage, 'Hold');
});

test('CSV export neutralizes spreadsheet formula injection and escapes commas/quotes',()=>{
  assert.equal(escapeCsvCell('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(escapeCsvCell('+91 9876543210'), "'+91 9876543210");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  const leadCsv = buildLeadsCsv([{id:'l1',instituteId:'i1',studentName:'=Evil',guardianName:'Parent, A',phone:'+91 9876543210',courseInterest:'NEET',source:'Meta Ads',campaign:'C1',stage:'New',temperature:'Hot',decisionMaker:'Parent',assignedTo:'Owner',createdAt:'2026-12-10T00:00:00Z',firstContactedAt:null,responseMinutes:null,demoSlot:null,feeValue:50000,lostReason:null,preferredLanguage:'Hindi',lastNote:'ok'}]);
  assert.ok(leadCsv.includes("'=Evil"));
  assert.ok(leadCsv.includes('"Parent, A"'));
  const feeCsv = buildFeesCsv([{...account,id:'f1',instituteId:'i1',studentName:'Student',guardianName:'Guardian',classBatch:'10-A',termLabel:'T1',concessionReason:null,concessionApprover:null,paymentMode:'UPI',reconciliationStatus:'Pending',autoPayEnrolled:false,holdReason:null,promiseDate:null,promiseAmount:null,preferredLanguage:'Hindi',lastOutboundAt:null}]);
  assert.ok(feeCsv.includes('70.1'));
});
