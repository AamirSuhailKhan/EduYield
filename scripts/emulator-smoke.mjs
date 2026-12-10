// Run ONLY against local Firebase emulators, never production.
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase/app';
import {getAuth,connectAuthEmulator,createUserWithEmailAndPassword,sendEmailVerification,applyActionCode} from 'firebase/auth';
import {getFirestore,connectFirestoreEmulator,doc,setDoc,getDoc,updateDoc,serverTimestamp,writeBatch} from 'firebase/firestore';
const projectId='demo-eduyield';
const authHost='http://127.0.0.1:9099';
const stamp=Date.now();
async function client(name){
 const app=initializeApp({apiKey:'demo-key',projectId,appId:'demo'},name);
 const auth=getAuth(app);connectAuthEmulator(auth,authHost,{disableWarnings:true});
 const db=getFirestore(app);connectFirestoreEmulator(db,'127.0.0.1',8080);
 const email=`${name}-${stamp}@example.test`;
 const credential=await createUserWithEmailAndPassword(auth,email,'local-smoke-only-123');
 await sendEmailVerification(credential.user);
 const response=await fetch(`${authHost}/emulator/v1/projects/${projectId}/oobCodes`);
 assert.ok(response.ok);
 const data=await response.json();const code=data.oobCodes.find(c=>c.email===email&&c.requestType==='VERIFY_EMAIL');
 assert.ok(code,'verification code missing');await applyActionCode(auth,code.oobCode);await credential.user.reload();await credential.user.getIdToken(true);
 return {app,auth,db,uid:credential.user.uid};
}
let a,b;
try {
 a=await client('owner-a');b=await client('owner-b');
 const inst=`i-${stamp}`,fee=`fee-${stamp}`;
 const institute={id:inst,ownerId:a.uid,name:'Example Institute',city:'Example City',segment:'Coaching',deskMode:'both',monthlyAdSpend:0,avgAdmissionValue:0,activeStudents:0,retainerFee:0,performanceRate:0,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
 await setDoc(doc(a.db,'institutes',inst),institute);
 await assert.rejects(getDoc(doc(b.db,'institutes',inst)),e=>e.code==='permission-denied');
 await assert.rejects(setDoc(doc(b.db,'institutes',`spoof-${stamp}`),{...institute,id:`spoof-${stamp}`}),e=>e.code==='permission-denied');
 const account={id:fee,ownerId:a.uid,instituteId:inst,studentName:'Example Student',guardianName:'Example Guardian',phone:'0000000000',classBatch:'8',termLabel:'Term 1',totalFee:1000,concessionAmount:0,paidAmount:0,dueDate:'2026-12-10',daysOverdue:0,paymentMode:'UPI',reconciliationStatus:'Pending',autoPayEnrolled:false,holdSensitive:false,promiseStatus:'None',preferredLanguage:'English',cadenceStage:'Manual review',createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
 const feeRef=doc(a.db,'feeAccounts',fee);await setDoc(feeRef,account);
 await assert.rejects(getDoc(doc(b.db,'feeAccounts',fee)),e=>e.code==='permission-denied');
 await assert.rejects(updateDoc(feeRef,{paidAmount:500,updatedAt:serverTimestamp()}),e=>e.code==='permission-denied');
 const paymentId=`receipt-${stamp}`,receipt=doc(a.db,'institutes',inst,'payments',paymentId);
 const batch=writeBatch(a.db);batch.update(feeRef,{paidAmount:500,lastPaymentId:paymentId,updatedAt:serverTimestamp()});batch.set(receipt,{id:paymentId,ownerId:a.uid,instituteId:inst,accountId:fee,amount:500,mode:'UPI',reference:'LOCAL-ONLY',source:'manual',createdAt:serverTimestamp()});await batch.commit();
 assert.equal((await getDoc(feeRef)).data().paidAmount,500);
 await assert.rejects(updateDoc(receipt,{amount:900}),e=>e.code==='permission-denied');
 await assert.rejects(updateDoc(feeRef,{paidAmount:1000,lastPaymentId:paymentId,updatedAt:serverTimestamp()}),e=>e.code==='permission-denied');
 console.log('Emulator smoke passed: owner isolation, spoof denial, direct ledger tamper denial, atomic receipt, immutable receipt, replay denial.');
} finally {if(a)await deleteApp(a.app);if(b)await deleteApp(b.app);}
