import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc,updateDoc,deleteDoc,writeBatch,serverTimestamp,collection,getDocs,query,where,Timestamp,deleteField,documentId,limit} from 'firebase/firestore';
const uid='PLmG06Uhhheef1hDE2MLfX6DEpg2';
const projectId='demo-deda-stage03-uid';
let env;
before(async()=>{if(!process.env.FIRESTORE_EMULATOR_HOST?.startsWith('127.0.0.1:')) throw Error('local emulator required');
  env=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync('firestore.rules','utf8')}});});
after(async()=>{await env?.cleanup()});
beforeEach(async()=>{await env.clearFirestore()});
const client=(id=uid,provider='password')=>env.authenticatedContext(id,{firebase:{sign_in_provider:provider}}).firestore();
const head=db=>doc(db,'deda_lab_uid_private',uid);
const receipt=(db,id)=>doc(db,'deda_lab_uid_private',uid,'versions',id);
const data=(v=1,id='a'.repeat(48),extra={})=>({format:1,uid,version:v,mutationId:id,payload:'{"favorites":["lab-only"]}',updatedAt:serverTimestamp(),...extra});
const commit=(db,d)=>{const b=writeBatch(db);b.set(head(db),d);b.set(receipt(db,d.mutationId),d);return b.commit()};
const ticket=()=>({ownerUid:uid,accountKey:uid,type:'problem',name:'Synthetic owner',phone:'Synthetic',
  message:'Synthetic support message',imageUrls:[],imageMimeTypes:[],imageUrl:null,imageBase64:null,
  imageMimeType:null,status:'new',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
test('04/11 same UID creates original support ticket; second device sees reply; no phone history',async()=>{
  const db=client(),ref=doc(db,'support_requests','synthetic-ticket');
  await assertSucceeds(setDoc(ref,ticket()));
  await env.withSecurityRulesDisabled(async ctx=>{await updateDoc(doc(ctx.firestore(),'support_requests','synthetic-ticket'),{status:'replied',adminReply:'Synthetic reply'});});
  const second=client();
  const records=await assertSucceeds(getDocs(query(collection(second,'support_requests'),where('ownerUid','==',uid))));
  assert.equal(records.size,1);assert.equal(records.docs[0].data().adminReply,'Synthetic reply');
  await assertFails(getDocs(query(collection(second,'support_requests'),where('accountKey','==',uid))));
});
test('04/11 wrong owner, guest, anonymous, role injection, forged reply and edits are denied',async()=>{
  for(const db of [client('other'),client(uid,'anonymous'),env.unauthenticatedContext().firestore()]) {
    await assertFails(setDoc(doc(db,'support_requests','foreign'),ticket()));
  }
  const db=client(),ref=doc(db,'support_requests','synthetic-ticket');
  await assertFails(setDoc(ref,{...ticket(),role:'admin'}));
  await assertFails(setDoc(ref,{...ticket(),accountKey:'07700000000'}));
  await assertFails(setDoc(ref,{...ticket(),status:'replied',adminReply:'fake'}));
  await assertSucceeds(setDoc(ref,ticket()));
  await assertFails(updateDoc(ref,{adminReply:'fake',status:'closed'}));
  await assertFails(deleteDoc(ref));
  await assertFails(getDoc(doc(client('other'),'support_requests','synthetic-ticket')));
  await assertFails(getDocs(collection(db,'support_requests')));
});
test('atomic commit and fresh client server read',async()=>{await assertSucceeds(commit(client(),data())); const s=await assertSucceeds(getDoc(head(client())));assert.equal(s.data().version,1);});
test('wrong UID, anonymous provider, signed out and collection list denied',async()=>{await assertSucceeds(commit(client(),data()));for(const db of [client('other'),client(uid,'anonymous'),env.unauthenticatedContext().firestore()]){await assertFails(getDoc(head(db)));await assertFails(commit(db,data(2,'b'.repeat(48))));}await assertFails(getDocs(collection(client(),'deda_lab_uid_private')));});
test('head alone, receipt alone, skipped version and repeated receipt denied',async()=>{let db=client();await assertFails(setDoc(head(db),data()));await assertFails(setDoc(receipt(db,'a'.repeat(48)),data()));await assertSucceeds(commit(db,data()));await assertFails(commit(db,data(3,'b'.repeat(48))));await assertFails(commit(db,data(2)));await assertSucceeds(commit(db,data(2,'b'.repeat(48))));await assertFails(deleteDoc(head(db)));await assertFails(deleteDoc(receipt(db,'a'.repeat(48))));});
test('financial or role fields and foreign paths denied; authority read only',async()=>{const db=client();await assertFails(commit(db,data(1,'a'.repeat(48),{diamonds:10000})));await assertFails(setDoc(doc(db,'users',uid),{role:'admin'}));const auth=doc(db,'deda_lab_uid_authority',uid);await assertFails(setDoc(auth,{diamonds:10000}));await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'deda_lab_uid_authority',uid),{diamonds:10})});assert.equal((await assertSucceeds(getDoc(auth))).data().diamonds,10);await assertFails(setDoc(auth,{diamonds:11}));await assertFails(getDoc(doc(client('other'),'deda_lab_uid_authority',uid)));});

const seed=async rows=>env.withSecurityRulesDisabled(async ctx=>{
  for(const [path,row] of Object.entries(rows))await setDoc(doc(ctx.firestore(),path),row);
});

const adminPhone='9647700000000',adminName='Synthetic QA manager';
const adminRole=()=>({uid,accountKey:adminPhone,email:'deda-qa-test@example.com',
  active:true,status:'active',role:'general_manager',displayName:adminName});
const adminGateway=()=>({accountKey:adminPhone,adminUid:uid,active:true,status:'active',
  accessType:'general_manager_gateway',allowedRole:'general_manager'});
const auditId='Abcdefghijklmnopqrst';
const provisionAdmin=async(role=adminRole(),gateway=adminGateway())=>seed({
  ['admins/'+uid]:role,['admin_entry_access/'+adminPhone]:gateway});
const supportReplyBatch=(db,{audit=true,patch={},auditPatch={},id=auditId}={})=>{
  const b=writeBatch(db);
  b.update(doc(db,'support_requests','synthetic-ticket'),{status:'replied',
    adminAuditId:id,updatedAt:serverTimestamp(),adminReply:'Synthetic reply',
    adminReplyAt:serverTimestamp(),adminReplyByUid:uid,adminReplyByName:adminName,
    adminReplyByRole:'general_manager',...patch});
  if(audit)b.set(doc(db,'admin_audit',id),{action:'support_replied',adminUid:uid,
    adminName,adminRole:'general_manager',sourceCollection:'support_requests',
    sourceId:'synthetic-ticket',createdAt:serverTimestamp(),...auditPatch});
  return b.commit();
};
test('04/12 admin proof uses the exact existing UID and server-bound gateway; no client role creation',async()=>{
  const db=client(),a=doc(db,'admins',uid),g=doc(db,'admin_entry_access',adminPhone);
  await assertFails(setDoc(a,adminRole()));await assertFails(setDoc(g,adminGateway()));
  await provisionAdmin();
  assert.equal((await assertSucceeds(getDoc(a))).data().uid,uid);
  assert.equal((await assertSucceeds(getDoc(g))).data().adminUid,uid);
  assert.equal((await assertSucceeds(getDoc(doc(client(),'admin_entry_access',adminPhone)))).id,adminPhone);
  await assertFails(getDoc(doc(db,'admin_entry_access','9647700000001')));
  await assertFails(getDoc(doc(client('foreign'),'admin_entry_access',adminPhone)));
  await assertFails(getDocs(query(collection(db,'admin_entry_access'),
    where('accessType','==','general_manager_gateway'),limit(51))));
  await assertFails(getDoc(doc(client('foreign'),'admins',uid)));
  await assertFails(updateDoc(a,{role:'employee'}));await assertFails(deleteDoc(g));
  await assertFails(getDocs(collection(db,'admins')));
});
test('04/12 original support reply and audit commit atomically; second device sees reply',async()=>{
  const db=client(),ticketRef=doc(db,'support_requests','synthetic-ticket');
  await assertSucceeds(setDoc(ticketRef,ticket()));await provisionAdmin();
  await assertSucceeds(supportReplyBatch(db));
  const second=client();
  const found=await assertSucceeds(getDocs(query(collection(second,'support_requests'),where('ownerUid','==',uid))));
  assert.equal(found.docs[0].data().adminReply,'Synthetic reply');
  const audit=await assertSucceeds(getDoc(doc(second,'admin_audit',auditId)));
  assert.equal(audit.data().sourceId,'synthetic-ticket');
  await assertFails(supportReplyBatch(db));await assertFails(deleteDoc(doc(db,'admin_audit',auditId)));
  await assertFails(updateDoc(doc(db,'admin_audit',auditId),{adminName:'changed'}));
});
test('04/12 role missing, revoked, wrong gateway UID, missing audit or payload manipulation fails',async()=>{
  const db=client(),ref=doc(db,'support_requests','synthetic-ticket');
  await assertSucceeds(setDoc(ref,ticket()));
  await assertFails(supportReplyBatch(db));
  await provisionAdmin({...adminRole(),active:false});await assertFails(supportReplyBatch(db));
  await provisionAdmin(adminRole(),{...adminGateway(),adminUid:'foreign'});await assertFails(supportReplyBatch(db));
  await provisionAdmin();
  await assertFails(supportReplyBatch(db,{audit:false}));
  await assertFails(supportReplyBatch(db,{patch:{ownerUid:'foreign'}}));
  await assertFails(supportReplyBatch(db,{patch:{message:'changed'}}));
  await assertFails(supportReplyBatch(db,{auditPatch:{sourceId:'wrong'}}));
  await assertFails(supportReplyBatch(client('foreign')));
  await assertFails(setDoc(doc(db,'admin_audit',auditId),{action:'support_replied',adminUid:uid,
    adminName,adminRole:'general_manager',sourceCollection:'support_requests',
    sourceId:'synthetic-ticket',createdAt:serverTimestamp()}));
  assert.equal((await assertSucceeds(getDoc(ref))).data().status,'new');
});
test('04/12 audited support status update remains visible to owner without changing ticket body',async()=>{
  const db=client(),ref=doc(db,'support_requests','synthetic-ticket');
  await assertSucceeds(setDoc(ref,ticket()));await provisionAdmin();
  const batch=writeBatch(db);
  batch.update(ref,{status:'closed',updatedAt:serverTimestamp(),closedAt:serverTimestamp(),
    reviewedBy:uid,reviewedByName:adminName,reviewedByRole:'general_manager',adminAuditId:auditId});
  batch.set(doc(db,'admin_audit',auditId),{action:'support_status_changed',adminUid:uid,
    adminName,adminRole:'general_manager',sourceCollection:'support_requests',
    sourceId:'synthetic-ticket',newStatus:'closed',createdAt:serverTimestamp()});
  await assertSucceeds(batch.commit());
  const result=await assertSucceeds(getDoc(doc(client(),'support_requests','synthetic-ticket')));
  assert.equal(result.data().status,'closed');assert.equal(result.data().message,'Synthetic support message');
});

const place=()=>({ownerUid:uid,accountKey:uid,published:true,placeName:'Synthetic place',
  latitude:33.3,longitude:44.4,isAvailableNow:true,sharePlaceId:'@DEDA-P-QA1234'});
const request=()=>({ownerUid:uid,accountKey:uid,requestType:'create',status:'pending',
  placeName:'Synthetic place',category:'shop',phone:'synthetic',governorate:'Test',address:'Test',
  latitude:33.3,longitude:44.4,isAvailableNow:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
const commitRequest=(db,id,row)=>{const batch=writeBatch(db);
  batch.set(doc(db,'place_requests',id),row);
  batch.set(doc(db,'place_request_locks',uid),{requestId:id,updatedAt:serverTimestamp()});
  return batch.commit();
};
const mapSeed=async()=>seed({
  'published_places/owned':place(),
  'deda_share_ids/@DEDA-QA1234':{ownerUid:uid,active:true,kind:'personal',publicId:'@DEDA-QA1234'},
  'deda_share_ids/@DEDA-P-QA1234':{ownerUid:uid,active:true,kind:'place',publicId:'@DEDA-P-QA1234',placeId:'owned'},
  [`deda_lab_uid_authority/${uid}/account/current`]:{profile:{displayName:'Synthetic QA',originalId:'@DEDA-QA1234'}},
});
const share=()=>({senderUid:uid,senderPublicId:'@DEDA-QA1234',senderName:'Synthetic QA',
  recipientUid:uid,recipientPublicId:'@DEDA-QA1234',shareType:'current',placeName:'',placeId:'',
  latitude:33.3,longitude:44.4,durationMinutes:30,status:'pending',createdAt:serverTimestamp(),
  updatedAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+30*60000)});
const hazard=()=>({reporterUid:uid,type:'congestion',latitude:33.3,longitude:44.4,heading:0,
  status:'active',confirmations:1,resolvedReports:0,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),
  lastConfirmedAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+3600000)});


const reviewId='Bcdefghijklmnopqrstu';
const reviewBatch=(db,{status='needs_changes',notice=true,audit=true,patch={}}={})=>{
  const b=writeBatch(db),note='Synthetic review note',sourceId='review-target';
  const isDecision=status!=='reviewing';
  const noticeData={type:'needs_changes',ownerUid:uid,accountKey:uid,placeId:sourceId,
    placeName:'Synthetic place',approvalNumber:'',governorate:'Test',
    titleAr:'يحتاج طلبك تعديل',titleEn:'Your request needs changes',
    bodyAr:'طلب المكان «Synthetic place» يحتاج إلى تعديل قبل اعتماده. ملاحظة الإدارة: '+note,
    bodyEn:'The request for "Synthetic place" needs changes before approval. Administration note: '+note,
    sourceType:'place_requests',sourceId,createdByUid:uid,createdByName:adminName,
    createdByRole:'general_manager',createdAt:serverTimestamp()};
  b.update(doc(db,'place_requests',sourceId),{status,adminReviewAuditId:reviewId,
    updatedAt:serverTimestamp(),reviewedBy:uid,reviewedByName:adminName,reviewedByRole:'general_manager',
    ...(isDecision?{decisionAction:status,decisionAt:serverTimestamp(),decisionByUid:uid,
      decisionByName:adminName,decisionByRole:'general_manager',decisionNote:note}:{}),...patch});
  if(audit)b.set(doc(db,'admin_audit',reviewId),{action:'place_status_changed',adminUid:uid,
    adminName,adminRole:'general_manager',sourceCollection:'place_requests',sourceId,newStatus:status,
    ...(isDecision?{reason:note}:{}),createdAt:serverTimestamp()});
  if(status==='needs_changes'&&notice){
    b.set(doc(db,'owner_place_notifications',reviewId),noticeData);
    b.set(doc(db,'admin_audit','notice_'+reviewId),{action:'owner_notification_sent',adminUid:uid,
      adminName,adminRole:'general_manager',notificationType:'needs_changes',sourceType:'place_requests',
      sourceId,placeId:sourceId,placeName:'Synthetic place',accountKey:uid,
      title:noticeData.titleAr,message:noticeData.bodyAr,createdAt:serverTimestamp()});
  }
  return b.commit();
};
test('04/12 place review and reject require original UID and atomic audit, never approve',async()=>{
  const db=client();await commitRequest(db,'review-target',request());
  await assertFails(reviewBatch(db,{status:'reviewing'}));await provisionAdmin();
  await assertFails(reviewBatch(db,{status:'reviewing',audit:false}));
  await assertFails(reviewBatch(db,{status:'approved'}));
  await assertFails(reviewBatch(db,{status:'reviewing',patch:{ownerUid:'other'}}));
  await assertSucceeds(reviewBatch(db,{status:'reviewing'}));
  assert.equal((await getDoc(doc(client(),'place_requests','review-target'))).data().status,'reviewing');
  await assertFails(reviewBatch(db,{status:'rejected'})); // reused receipt
});
test('04/12 request changes, owner notice and both audits are atomic; owner can resubmit',async()=>{
  const db=client();await commitRequest(db,'review-target',request());await provisionAdmin();
  await assertFails(reviewBatch(db,{notice:false}));
  await assertFails(reviewBatch(db,{audit:false}));
  await assertSucceeds(reviewBatch(db));
  const second=client(),ref=doc(second,'place_requests','review-target');
  assert.equal((await getDoc(ref)).data().status,'needs_changes');
  assert.equal((await getDoc(doc(second,'owner_place_notifications',reviewId))).data().type,'needs_changes');
  const b=writeBatch(second);b.update(ref,{status:'pending',placeName:'Edited',updatedAt:serverTimestamp(),
    resubmittedAt:serverTimestamp()});b.set(doc(second,'place_request_locks',uid),{
    requestId:'review-target',updatedAt:serverTimestamp()});await assertSucceeds(b.commit());
  await assertFails(deleteDoc(doc(db,'published_places','review-target')));
});
test('04/12 rejection is audited and never changes place owner or publishes',async()=>{
  const db=client();await commitRequest(db,'review-target',request());await provisionAdmin();
  await assertSucceeds(reviewBatch(db,{status:'rejected'}));
  assert.equal((await getDoc(doc(client(),'place_requests','review-target'))).data().status,'rejected');
  await assertFails(setDoc(doc(db,'published_places','review-target'),place()));
});

test('04/07 registry can bind only the existing protected original ID, never replace or grant one',async()=>{
  await seed({[`deda_lab_uid_authority/${uid}/account/current`]:{profile:{displayName:'Synthetic QA',originalId:'@DEDA-QA1234'}}});
  const db=client(),row={publicId:'@DEDA-QA1234',ownerUid:uid,kind:'personal',displayName:'Synthetic QA',active:true,
    createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  await assertSucceeds(setDoc(doc(db,'deda_share_ids',row.publicId),row));
  await assertFails(setDoc(doc(db,'deda_share_ids','@DEDA-FAKE12'),{...row,publicId:'@DEDA-FAKE12'}));
  await assertFails(updateDoc(doc(db,'deda_share_ids',row.publicId),{ownerUid:'other'}));
  await assertFails(deleteDoc(doc(db,'deda_share_ids',row.publicId)));
});

test('04/07 owner request and availability use same UID across clients without publishing rights',async()=>{
  await mapSeed();const a=client(),b=client();
  await assertFails(setDoc(doc(a,'place_requests','unlocked'),request()));
  await assertSucceeds(commitRequest(a,'pending',request()));
  await assertFails(commitRequest(b,'second-device-duplicate',request()));
  assert.equal((await assertSucceeds(getDoc(doc(b,'place_requests','pending')))).data().ownerUid,uid);
  await assertSucceeds(getDocs(query(collection(b,'place_requests'),where('ownerUid','==',uid))));
  await assertSucceeds(updateDoc(doc(a,'published_places','owned'),{isAvailableNow:false,updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(doc(b,'published_places','owned'))).data().isAvailableNow,false);
  await assertFails(updateDoc(doc(a,'place_requests','pending'),{status:'approved'}));
  await assertFails(updateDoc(doc(a,'published_places','owned'),{ownerUid:'other',updatedAt:serverTimestamp()}));
  await assertFails(setDoc(doc(a,'published_places','self-approved'),place()));
  await assertFails(deleteDoc(doc(a,'published_places','owned')));
  await assertFails(getDoc(doc(client('other'),'place_requests','pending')));
  await assertFails(setDoc(doc(a,'place_requests','forged'),{...request(),accountKey:'phone'}));
});
test('04/07 edit and resubmission require actual published owner and trusted review state',async()=>{
  await mapSeed();const db=client();
  await assertFails(commitRequest(db,'spoof-create',{...request(),originalPlaceId:'owned'}));
  await assertFails(commitRequest(db,'unknown',{...request(),requestType:'update',originalPlaceId:'missing'}));
  await assertSucceeds(commitRequest(db,'edit',{...request(),requestType:'update',originalPlaceId:'owned'}));
  await seed({'place_requests/changes':{...request(),createdAt:Timestamp.now(),updatedAt:Timestamp.now(),status:'needs_changes'},
    [`place_request_locks/${uid}`]:{requestId:'changes',updatedAt:Timestamp.now()}});
  const retry=writeBatch(db);retry.update(doc(db,'place_requests','changes'),{status:'pending',placeName:'Edited',
    updatedAt:serverTimestamp(),resubmittedAt:serverTimestamp()});
  retry.set(doc(db,'place_request_locks',uid),{requestId:'changes',updatedAt:serverTimestamp()});
  await assertSucceeds(retry.commit());
  await assertFails(updateDoc(doc(db,'place_requests','changes'),{status:'pending',ownerUid:'other',updatedAt:serverTimestamp()}));
});
test('04/07 deletion requests never delete the place and missing request is readable as absent',async()=>{
  await mapSeed();const db=client(),ref=doc(db,'place_deletion_requests','owned');
  assert.equal((await assertSucceeds(getDoc(ref))).exists(),false);
  await assertSucceeds(setDoc(ref,{requesterUid:uid,accountKey:uid,placeId:'owned',placeName:'Synthetic place',
    reason:'Synthetic request',status:'new',createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(doc(client(),'published_places','owned'))).exists(),true);
  await assertFails(updateDoc(ref,{status:'deleted',updatedAt:serverTimestamp()}));
  await assertFails(deleteDoc(doc(db,'published_places','owned')));
  await assertFails(setDoc(doc(db,'place_deletion_requests','missing'),{requesterUid:uid,accountKey:uid,
    placeId:'missing',reason:'No ownership',status:'new',createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
});
test('04/07 owner notifications permit read receipts only',async()=>{
  await seed({'owner_place_notifications/n':{ownerUid:uid,accountKey:uid,titleAr:'Synthetic'}});
  const db=client();await assertSucceeds(getDocs(query(collection(db,'owner_place_notifications'),where('accountKey','==',uid))));
  await assertSucceeds(updateDoc(doc(db,'owner_place_notifications','n'),{readAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(db,'owner_place_notifications','n'),{titleAr:'Forged'}));
  await assertFails(setDoc(doc(db,'owner_place_notifications','fake'),{ownerUid:uid,accountKey:uid}));
  await assertFails(getDoc(doc(client('other'),'owner_place_notifications','n')));
});
test('04/07 share creation and receipt across two clients bind canonical ID to UID',async()=>{
  await mapSeed();const a=client(),b=client();await assertSucceeds(setDoc(doc(a,'deda_location_shares','s'),share()));
  const rows=await assertSucceeds(getDocs(query(collection(b,'deda_location_shares'),where('recipientUid','==',uid))));
  assert.equal(rows.size,1);assert.equal(rows.docs[0].data().senderPublicId,'@DEDA-QA1234');
  await assertSucceeds(updateDoc(doc(b,'deda_location_shares','s'),{status:'accepted',updatedAt:serverTimestamp(),
    readAt:serverTimestamp(),acceptedAt:serverTimestamp()}));
  assert.equal((await getDoc(doc(a,'deda_location_shares','s'))).data().status,'accepted');
  await assertFails(updateDoc(doc(b,'deda_location_shares','s'),{status:'rejected',updatedAt:serverTimestamp(),
    readAt:serverTimestamp(),rejectedAt:serverTimestamp()}));
  await assertFails(getDoc(doc(client('other'),'deda_location_shares','s')));
});
test('04/07 sharing refuses spoofed sender, recipient, coordinates, duration and registry claims',async()=>{
  await mapSeed();const db=client();
  for(const extra of [{senderUid:'other'},{recipientUid:'other'},{senderName:'Forged'},
    {senderPublicId:'@DEDA-FAKE12'},{latitude:91},{durationMinutes:120},{role:'admin'}]){
    await assertFails(setDoc(doc(db,'deda_location_shares','forged'),{...share(),...extra}));
  }
  await assertFails(setDoc(doc(db,'deda_share_ids','@DEDA-FAKE12'),{ownerUid:uid,active:true,kind:'personal'}));
  await assertFails(setDoc(doc(client(uid,'anonymous'),'deda_location_shares','anonymous'),share()));
});
test('04/07 place share uses approved coordinates and expired share cannot be accepted',async()=>{
  await mapSeed();const db=client();
  const p={...share(),senderPublicId:'@DEDA-P-QA1234',senderName:'Synthetic place',shareType:'place',placeId:'owned',placeName:'Synthetic place'};
  await assertSucceeds(setDoc(doc(db,'deda_location_shares','place'),p));
  await assertFails(setDoc(doc(db,'deda_location_shares','wrong-place'),{...p,longitude:45}));
  await seed({'deda_location_shares/expired':{...share(),createdAt:Timestamp.now(),updatedAt:Timestamp.now(),
    expiresAt:Timestamp.fromMillis(Date.now()-1000)}});
  await assertFails(updateDoc(doc(db,'deda_location_shares','expired'),{status:'accepted',updatedAt:serverTimestamp(),
    readAt:serverTimestamp(),acceptedAt:serverTimestamp()}));
});
test('04/07 hazards are UID-owned reports without delete, position-edit or direct vote authority',async()=>{
  const db=client();await assertSucceeds(setDoc(doc(db,'road_hazards','h'),hazard()));
  await assertSucceeds(getDocs(query(collection(client(),'road_hazards'),where('status','==','active'))));
  for(const extra of [{reporterUid:'other'},{type:'unknown'},{latitude:91},{confirmations:50},{heading:'bad'}]){
    await assertFails(setDoc(doc(db,'road_hazards','bad'),{...hazard(),...extra}));
  }
  await assertFails(updateDoc(doc(db,'road_hazards','h'),{confirmations:2,updatedAt:serverTimestamp()}));
  await assertFails(deleteDoc(doc(db,'road_hazards','h')));
  await assertFails(getDoc(doc(client('other'),'road_hazards','h')));
});
test('04/07 two devices share one hazard vote and cannot multiply counters or forge another voter',async()=>{
  await seed({'road_hazards/h':{...hazard(),reporterUid:'synthetic-reporter',createdAt:Timestamp.now(),
    updatedAt:Timestamp.now(),lastConfirmedAt:Timestamp.now()}});
  const vote=async(db,present,confirmations,resolvedReports)=>{
    const batch=writeBatch(db);batch.set(doc(db,'road_hazards','h','votes',uid),{uid,present,updatedAt:serverTimestamp()});
    batch.update(doc(db,'road_hazards','h'),{confirmations,resolvedReports,updatedAt:serverTimestamp(),
      ...(present?{lastConfirmedAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+3600000)}:{})});
    return batch.commit();
  };
  await assertSucceeds(vote(client(),true,2,0));
  await assertFails(vote(client(),true,3,0));
  await assertSucceeds(vote(client(),false,1,1));
  await assertSucceeds(vote(client(),true,2,0));
  assert.equal((await getDoc(doc(client(),'road_hazards','h'))).data().confirmations,2);
  await assertFails(setDoc(doc(client(),'road_hazards','h','votes','other'),{uid:'other',present:true,updatedAt:serverTimestamp()}));
  await assertFails(setDoc(doc(client(),'road_hazards','h','votes',uid),{uid,present:false,updatedAt:serverTimestamp()}));
});


// Original archive transaction shape, using only synthetic single-owner data.
const archiveBatch=(db,c,id,original,{restore=false,restoreLock=true,audit=true,patch={},aid='Zbcdefghijklmnopqrst'}={})=>{
  const tc=c==='place_requests'?'admin_trash_place_requests':'admin_trash_places';
  const b=writeBatch(db),sp=doc(db,c,id),tp=doc(db,tc,id);
  let d;
  if(restore){
    d={...original};
    for(const k of ['originalId','trashKind','deletedFromCollection','deletedAt','deletedByUid','deletedByName','deletedByRole'])delete d[k];
    if(c==='published_places'){
      for(const k of ['hiddenByManager','hiddenAt','hiddenByUid','hiddenByName'])delete d[k];
      d.published=true;
    }
    d={...d,updatedAt:serverTimestamp(),adminArchiveAuditId:aid,...patch};
    b.set(sp,d);
    if(restoreLock&&c==='place_requests'&&['pending','reviewing'].includes(d.status))
      b.set(doc(db,'place_request_locks',uid),{requestId:id,updatedAt:serverTimestamp()});
    b.delete(tp);
  }else{
    d={...original,originalId:id,trashKind:c==='place_requests'?'place_request':'published_place',
      deletedFromCollection:c,deletedAt:serverTimestamp(),deletedByUid:uid,deletedByName:adminName,
      deletedByRole:'general_manager',adminArchiveAuditId:aid,...patch};
    b.set(tp,d);b.delete(sp);
  }
  if(audit)b.set(doc(db,'admin_audit',aid),{
    action:c==='place_requests'?(restore?'place_request_restored':'place_request_deleted'):
      (restore?'published_place_restored_from_trash':'published_place_deleted'),
    adminUid:uid,adminName,adminRole:'general_manager',sourceCollection:c,sourceId:id,
    placeName:d.placeName??d.name??'',approvalNumber:d.approvalNumber??'',
    ...(restore?{restoredByUid:uid}:{}),createdAt:serverTimestamp()});
  return b.commit();
};
for(const c of ['place_requests','published_places']){
  test(`04/12 ${c} exact reversible archive preserves data across devices and audits both writes`,async()=>{
    await mapSeed();await provisionAdmin();const db=client(),id='archive-target';
    const original={...(c==='place_requests'?request():place()),createdAt:Timestamp.now(),updatedAt:Timestamp.now()};
    await seed({[c+'/'+id]:original});
    await assertFails(archiveBatch(db,c,id,original,{audit:false}));
    await assertFails(archiveBatch(db,c,id,original,{patch:{ownerUid:'foreign'}}));
    await assertFails(archiveBatch(db,c,id,original,{patch:{placeName:'tampered'}}));
    await assertSucceeds(archiveBatch(db,c,id,original));
    const tc=c==='place_requests'?'admin_trash_place_requests':'admin_trash_places';
    const second=client(),archived=(await assertSucceeds(getDoc(doc(second,tc,id)))).data();
    assert.equal((await getDoc(doc(second,c,id))).exists(),false);
    assert.equal(archived.placeName,original.placeName);
    await assertFails(deleteDoc(doc(db,tc,id)));
    await assertFails(archiveBatch(db,c,id,archived,{restore:true,audit:false,aid:'Ybcdefghijklmnopqrst'}));
    await assertFails(archiveBatch(db,c,id,archived,{restore:true,aid:'Ybcdefghijklmnopqrst',patch:{accountKey:'foreign'}}));
    await assertSucceeds(archiveBatch(db,c,id,archived,{restore:true,aid:'Ybcdefghijklmnopqrst'}));
    assert.equal((await getDoc(doc(second,tc,id))).exists(),false);
    assert.equal((await getDoc(doc(second,c,id))).data().placeName,original.placeName);
    await assertFails(archiveBatch(db,c,id,original)); // audit replay
  });
  test(`04/12 ${c} archive rejects collision, revoked role and foreign ownership`,async()=>{
    await mapSeed();await provisionAdmin();const db=client(),id='archive-target';
    const original={...(c==='place_requests'?request():place()),createdAt:Timestamp.now(),updatedAt:Timestamp.now()};
    await seed({[c+'/'+id]:original});
    await assertFails(archiveBatch(client('foreign'),c,id,original));
    await seed({[c+'/'+id]:{...original,ownerUid:'foreign',accountKey:'foreign'}});
    await assertFails(archiveBatch(db,c,id,{...original,ownerUid:'foreign',accountKey:'foreign'}));
    await seed({[c+'/'+id]:original});await provisionAdmin({...adminRole(),active:false});
    await assertFails(archiveBatch(db,c,id,original));await provisionAdmin();
    await assertSucceeds(archiveBatch(db,c,id,original));
    await seed({[c+'/'+id]:{...original,placeName:'New live record'}});
    const tc=c==='place_requests'?'admin_trash_place_requests':'admin_trash_places';
    const archived=(await getDoc(doc(db,tc,id))).data();
    await assertFails(archiveBatch(db,c,id,original,{aid:'Ybcdefghijklmnopqrst'}));
    await assertFails(archiveBatch(db,c,id,archived,{restore:true,aid:'Ybcdefghijklmnopqrst'}));
    assert.equal((await getDoc(doc(db,c,id))).data().placeName,'New live record');
  });
}


test('04/12 archived pending request releases stale lock without allowing duplicate restore',async()=>{
  await mapSeed();await provisionAdmin();const db=client(),id='pending-to-archive';
  await assertSucceeds(commitRequest(db,id,request()));
  const original=(await getDoc(doc(db,'place_requests',id))).data();
  await assertSucceeds(archiveBatch(db,'place_requests',id,original));
  const archived=(await getDoc(doc(db,'admin_trash_place_requests',id))).data();
  await assertSucceeds(commitRequest(client(),'new-pending',request()));
  await assertFails(archiveBatch(db,'place_requests',id,archived,{restore:true,aid:'Ybcdefghijklmnopqrst'}));
  assert.equal((await getDoc(doc(db,'place_requests','new-pending'))).data().status,'pending');
  assert.equal((await getDoc(doc(db,'admin_trash_place_requests',id))).exists(),true);
});

const prepareId='Pcdefghijklmnopqrstu',approveId='Qcdefghijklmnopqrstu';
const approvalRow=()=>({...request(),openingHours:'09:00–18:00',description:'Synthetic description'});
const draftText=d=>'تم اعتماد: '+d.placeName+'\nرقم الاعتماد: '+d.approvalNumber+'\nتاريخ الاعتماد: '+d.approvalDate+'\nDEDA - الدليل الدقيق';
const prepareApproval=async(db,id,{audit=true,counter=true,patch={},counterPatch={},aid=prepareId}={})=>{
  const ref=doc(db,'place_requests',id),row=(await getDoc(ref)).data();
  const cp=doc(db,'system_counters','place_approval');
  const b=writeBatch(db);let number,date;
  if(row.requestType==='update'){
    const original=(await getDoc(doc(db,'published_places',row.originalPlaceId))).data();
    number=original.approvalNumber;date=original.approvalDate;
  }else{
    const count=(await getDoc(cp)).data()?.value??0;
    number='DEDA-'+new Date().getUTCFullYear()+'-'+String(count+1).padStart(7,'0');date='29/11/2026';
    if(counter)b.set(cp,{value:count+1,updatedAt:serverTimestamp(),requestId:id,adminApprovalPrepareAuditId:aid,...counterPatch});
  }
  const fields={approvalNumber:number,approvalDate:date,approvalMessageDraft:draftText({...row,approvalNumber:number,approvalDate:date}),
    approvalPreparedAt:serverTimestamp(),approvalPreparedByUid:uid,approvalPreparedByName:adminName,
    adminApprovalPrepareAuditId:aid,...patch};
  b.update(ref,fields);
  if(audit)b.set(doc(db,'admin_audit',aid),{action:'place_approval_prepared',adminUid:uid,adminName,
    adminRole:'general_manager',sourceCollection:'place_requests',sourceId:id,createdAt:serverTimestamp()});
  return b.commit();
};
const finalizeApproval=async(db,id,{audit=true,publish=true,notice=true,noticeAudit=true,patch={},publishedPatch={},noticePatch={},aid=approveId}={})=>{
  const ref=doc(db,'place_requests',id),row=(await getDoc(ref)).data(),edit=row.requestType==='update';
  const pid=edit?row.originalPlaceId:id,b=writeBatch(db),message=draftText(row);
  b.update(ref,{status:'approved',approvalNumber:row.approvalNumber,approvalDate:row.approvalDate,
    updatedAt:serverTimestamp(),reviewedBy:uid,reviewedByName:adminName,reviewedByRole:'general_manager',
    decisionAction:'approved',decisionAt:serverTimestamp(),decisionByUid:uid,decisionByName:adminName,
    decisionByRole:'general_manager',decisionNote:'',approvalMessage:message,adminApprovalAuditId:aid,...patch});
  if(publish)b.set(doc(db,'published_places',pid),{...row,requestId:pid,sourceRequestId:id,lastSourceRequestId:id,
    published:true,status:'approved',approvalNumber:row.approvalNumber,approvalDate:row.approvalDate,approvalMessage:message,
    approvedByUid:uid,approvedByName:adminName,approvedByRole:'general_manager',publishedAt:serverTimestamp(),
    updatedAt:serverTimestamp(),adminApprovalAuditId:aid,...publishedPatch},{merge:true});
  if(audit)b.set(doc(db,'admin_audit',aid),{action:'place_approved',adminUid:uid,adminName,
    adminRole:'general_manager',sourceCollection:'place_requests',sourceId:id,createdAt:serverTimestamp()});
  if(edit){
    const n={type:'edit_approved',accountKey:uid,ownerUid:uid,placeId:pid,placeName:row.placeName,
      approvalNumber:row.approvalNumber,governorate:row.governorate,titleAr:'تم اعتماد تعديل المكان',titleEn:'Place changes approved',
      bodyAr:'تم اعتماد التعديلات الخاصة بمكان «'+row.placeName+'» وتحديث بياناته في DEDA.',
      bodyEn:'The changes for "'+row.placeName+'" were approved and the place information was updated in DEDA.',
      sourceType:'place_requests',sourceId:id,createdByUid:uid,createdByName:adminName,createdByRole:'general_manager',createdAt:serverTimestamp()};
    if(notice)b.set(doc(db,'owner_place_notifications','edit_approved_'+aid),{...n,...noticePatch});
    if(noticeAudit)b.set(doc(db,'admin_audit','notice_'+aid),{action:'owner_notification_sent',adminUid:uid,adminName,
      adminRole:'general_manager',notificationType:'edit_approved',sourceType:'place_requests',sourceId:id,placeId:pid,
      placeName:row.placeName,accountKey:uid,title:n.titleAr,message:n.bodyAr,createdAt:serverTimestamp()});
  }
  return b.commit();
};
test('04/12 original create approval reserves serial then publishes atomically across devices',async()=>{
  const db=client();await provisionAdmin();await commitRequest(db,'approval-new',approvalRow());
  await assertFails(prepareApproval(db,'approval-new',{counter:false}));
  await assertFails(prepareApproval(db,'approval-new',{audit:false}));
  await assertFails(prepareApproval(db,'approval-new',{counterPatch:{value:99}}));
  await assertSucceeds(prepareApproval(db,'approval-new'));
  assert.equal((await getDoc(doc(db,'system_counters','place_approval'))).data().value,1);
  await assertFails(finalizeApproval(db,'approval-new',{audit:false}));
  await assertFails(finalizeApproval(db,'approval-new',{publish:false}));
  await assertFails(finalizeApproval(db,'approval-new',{publishedPatch:{ownerUid:'foreign'}}));
  await assertFails(finalizeApproval(db,'approval-new',{publishedPatch:{placeName:'Tampered'}}));
  await assertSucceeds(finalizeApproval(db,'approval-new'));
  const p=(await getDoc(doc(client(),'published_places','approval-new'))).data();
  assert.equal(p.approvalNumber,'DEDA-'+new Date().getUTCFullYear()+'-0000001');
  assert.equal(p.ownerUid,uid);assert.equal(p.placeName,'Synthetic place');
  await assertFails(finalizeApproval(db,'approval-new',{aid:'Rcdefghijklmnopqrstu'}));
  await assertSucceeds(commitRequest(db,'approval-next',approvalRow()));
  await assertSucceeds(prepareApproval(db,'approval-next',{aid:'Scdefghijklmnopqrstu'}));
  assert.equal((await getDoc(doc(db,'system_counters','place_approval'))).data().value,2);
});
test('04/12 original edit approval retains number, owner and extra data; notice and audit are inseparable',async()=>{
  const db=client();await provisionAdmin();await mapSeed();
  await seed({'published_places/owned':{...place(),approvalNumber:'DEDA-2025-0000123',approvalDate:'01/01/2025',trustedExtra:'Preserve'}});
  await commitRequest(db,'approval-edit',{...approvalRow(),requestType:'update',originalPlaceId:'owned',placeName:'Edited place'});
  await assertFails(prepareApproval(db,'approval-edit',{patch:{approvalNumber:'DEDA-2026-9999999'}}));
  await assertSucceeds(prepareApproval(db,'approval-edit'));
  await provisionAdmin({...adminRole(),active:false});
  await assertFails(finalizeApproval(db,'approval-edit'));await provisionAdmin();
  await assertFails(finalizeApproval(db,'approval-edit',{notice:false}));
  await assertFails(finalizeApproval(db,'approval-edit',{noticeAudit:false}));
  await assertFails(finalizeApproval(db,'approval-edit',{noticePatch:{ownerUid:'foreign'}}));
  await assertFails(finalizeApproval(db,'approval-edit',{noticePatch:{bodyAr:'Forged message'}}));
  await assertFails(setDoc(doc(db,'published_places','owned'),{sourceRequestId:'approval-edit',published:true},{merge:true}));
  await assertFails(finalizeApproval(db,'approval-edit',{publishedPatch:{trustedExtra:'Tampered'}}));
  await assertSucceeds(finalizeApproval(db,'approval-edit'));
  const p=(await getDoc(doc(client(),'published_places','owned'))).data();
  assert.equal(p.approvalNumber,'DEDA-2025-0000123');assert.equal(p.approvalDate,'01/01/2025');
  assert.equal(p.trustedExtra,'Preserve');assert.equal(p.placeName,'Edited place');assert.equal(p.ownerUid,uid);
  assert.equal((await getDoc(doc(client(),'owner_place_notifications','edit_approved_'+approveId))).data().placeId,'owned');
});
test('04/12 approval rejects absent or revoked role, forged drafts and destination collision',async()=>{
  const db=client();await commitRequest(db,'approval-safe',approvalRow());
  await assertFails(updateDoc(doc(db,'place_requests','approval-safe'),{approvalNumber:'Forged'}));
  await assertFails(setDoc(doc(db,'system_counters','place_approval'),{value:1}));
  await provisionAdmin();await assertSucceeds(prepareApproval(db,'approval-safe'));
  await provisionAdmin({...adminRole(),active:false});await assertFails(finalizeApproval(db,'approval-safe'));
  await provisionAdmin();await seed({'published_places/approval-safe':{...place(),placeName:'Existing destination'}});
  await assertFails(finalizeApproval(db,'approval-safe'));
  assert.equal((await getDoc(doc(db,'published_places','approval-safe'))).data().placeName,'Existing destination');
});

const visibilityBatch=(db,id,hide,{audit=true,patch={},aid='Vcdefghijklmnopqrstu'}={})=>{
  const b=writeBatch(db),p=doc(db,'published_places',id);
  b.update(p,{published:!hide,updatedAt:serverTimestamp(),adminVisibilityAuditId:aid,
    ...(hide?{hiddenByManager:true,hiddenAt:serverTimestamp(),hiddenByUid:uid,hiddenByName:adminName}:
      {hiddenByManager:deleteField(),hiddenAt:deleteField(),hiddenByUid:deleteField(),hiddenByName:deleteField()}),...patch});
  if(audit)b.set(doc(db,'admin_audit',aid),{action:hide?'published_place_hidden':'published_place_restored',
    adminUid:uid,adminName,adminRole:'general_manager',sourceCollection:'published_places',sourceId:id,
    placeName:'Synthetic place',approvalNumber:'DEDA-2026-0000001',...(!hide?{restoredByUid:uid}:{}),createdAt:serverTimestamp()});
  return b.commit();
};
test('04/12 original manager hide and unhide preserve place and approval with atomic audit',async()=>{
  const db=client();await mapSeed();await provisionAdmin();
  await seed({'published_places/visible':{...place(),approvalNumber:'DEDA-2026-0000001'}});
  await assertFails(visibilityBatch(db,'visible',true,{audit:false}));
  await assertFails(visibilityBatch(db,'visible',true,{patch:{approvalNumber:'Forged'}}));
  await assertSucceeds(visibilityBatch(db,'visible',true));
  let p=(await getDoc(doc(client(),'published_places','visible'))).data();
  assert.equal(p.published,false);assert.equal(p.hiddenByManager,true);assert.equal(p.ownerUid,uid);
  await provisionAdmin({...adminRole(),active:false});
  await assertFails(visibilityBatch(db,'visible',false,{aid:'Wcdefghijklmnopqrstu'}));await provisionAdmin();
  await assertSucceeds(visibilityBatch(db,'visible',false,{aid:'Wcdefghijklmnopqrstu'}));
  p=(await getDoc(doc(client(),'published_places','visible'))).data();
  assert.equal(p.published,true);assert.equal(p.approvalNumber,'DEDA-2026-0000001');assert.equal(p.hiddenAt,undefined);
});
test('04/12 visibility refuses unpublished origin, foreign ownership, standalone audit and stale replay',async()=>{
  const db=client();await provisionAdmin();
  await seed({'published_places/unpublished':{...place(),published:false,approvalNumber:'DEDA-2026-0000001'}});
  await assertFails(visibilityBatch(db,'unpublished',false));
  await seed({'published_places/foreign':{...place(),ownerUid:'foreign',accountKey:'foreign',approvalNumber:'DEDA-2026-0000001'}});
  await assertFails(visibilityBatch(db,'foreign',true));
  await seed({'published_places/visible':{...place(),approvalNumber:'DEDA-2026-0000001'}});
  await assertSucceeds(visibilityBatch(db,'visible',true));
  await assertFails(visibilityBatch(db,'visible',true,{aid:'Wcdefghijklmnopqrstu'}));
  await assertFails(visibilityBatch(db,'visible',false));
  await assertFails(setDoc(doc(db,'admin_audit','Wcdefghijklmnopqrstu'),{action:'published_place_restored',
    adminUid:uid,adminName,adminRole:'general_manager',sourceCollection:'published_places',sourceId:'visible',
    placeName:'Synthetic place',approvalNumber:'DEDA-2026-0000001',restoredByUid:uid,createdAt:serverTimestamp()}));
});

const deleteId='Dcdefghijklmnopqrstu';
const ownerDeletionRow=()=>({requesterUid:uid,accountKey:uid,placeId:'owned',placeName:'Synthetic place',
  approvalNumber:'DEDA-2026-0000001',governorate:'Test',address:'Test',phone:'synthetic',latitude:33.3,longitude:44.4,
  reason:'Synthetic owner removal request',status:'new',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
const deletionFixture=async()=>{
  await mapSeed();await seed({'published_places/owned':{...place(),approvalNumber:'DEDA-2026-0000001'}});
  await setDoc(doc(client(),'place_deletion_requests','owned'),ownerDeletionRow());await provisionAdmin();
};
const decideDeletion=async(db,status,{audit=true,archive=true,notice=true,noticeAudit=true,aid=deleteId,patch={},archivePatch={},noticePatch={}}={})=>{
  const rp=doc(db,'place_deletion_requests','owned'),old=(await getDoc(rp)).data();
  const b=writeBatch(db),reason='Synthetic manager review note',approved=status==='deleted',type=approved?'deletion_approved':'deletion_rejected';
  if(approved){
    const p=(await getDoc(doc(db,'published_places','owned'))).data();
    if(archive)b.set(doc(db,'admin_trash_places','owned'),{...p,originalId:'owned',trashKind:'owner_requested_place_deletion',
      deletedFromCollection:'published_places',deletionRequestId:'owned',deletedAt:serverTimestamp(),deletedByUid:uid,
      deletedByName:adminName,deletedByRole:'general_manager',adminDeletionAuditId:aid,...archivePatch});
    b.delete(doc(db,'published_places','owned'));
  }
  b.update(rp,{status,updatedAt:serverTimestamp(),reviewedByUid:uid,reviewedByName:adminName,
    reviewedByRole:'general_manager',reviewNote:reason,adminDeletionAuditId:aid,
    ...(approved?{completedAt:serverTimestamp()}:{}),...(status==='rejected'?{closedAt:serverTimestamp()}:{}),...patch});
  if(audit)b.set(doc(db,'admin_audit',aid),{action:'place_deletion_status_changed',adminUid:uid,adminName,
    adminRole:'general_manager',details:{requestId:'owned',placeId:'owned',placeName:old.placeName,
      approvalNumber:old.approvalNumber,requesterUid:old.requesterUid,oldStatus:old.status,newStatus:status,note:reason,placeArchived:approved},createdAt:serverTimestamp()});
  if(status!=='reviewing'){
    const n={type,accountKey:uid,ownerUid:uid,placeId:'owned',placeName:old.placeName,approvalNumber:old.approvalNumber,
      governorate:old.governorate,titleAr:approved?'تمت الموافقة على حذف المكان':'تم رفض طلب الحذف',
      titleEn:approved?'Place deletion approved':'Place deletion request rejected',
      bodyAr:approved?'بناءً على طلبك السابق، تمت الموافقة على حذف «'+old.placeName+'» من DEDA. يمكنك الآن إنشاء مكان جديد من قسم «إدارة مكاني».':
        'تمت مراجعة طلب حذف «'+old.placeName+'» ولم تتم الموافقة عليه. ملاحظة الإدارة: '+reason,
      bodyEn:approved?'Based on your previous request, “'+old.placeName+'” was removed from DEDA. You can now create a new place from Manage my place.':
        'The deletion request for “'+old.placeName+'” was reviewed and not approved. Administration note: '+reason,
      sourceType:'place_deletion_requests',sourceId:'owned',createdByUid:uid,createdByName:adminName,createdByRole:'general_manager',createdAt:serverTimestamp()};
    if(notice)b.set(doc(db,'owner_place_notifications',type+'_'+aid),{...n,...noticePatch});
    if(noticeAudit)b.set(doc(db,'admin_audit','notice_'+aid),{action:'owner_notification_sent',adminUid:uid,adminName,
      adminRole:'general_manager',notificationType:type,sourceType:'place_deletion_requests',sourceId:'owned',placeId:'owned',
      placeName:old.placeName,accountKey:uid,title:n.titleAr,message:n.bodyAr,createdAt:serverTimestamp()});
  }
  return b.commit();
};
test('04/12 owner deletion review and rejection preserve map and send exact audited decision',async()=>{
  await deletionFixture();const db=client();
  await assertFails(decideDeletion(db,'reviewing',{audit:false}));
  await assertSucceeds(decideDeletion(db,'reviewing'));
  await assertFails(decideDeletion(db,'rejected',{aid:'Ecdefghijklmnopqrstu',notice:false}));
  await assertFails(decideDeletion(db,'rejected',{aid:'Ecdefghijklmnopqrstu',noticeAudit:false}));
  await assertFails(decideDeletion(db,'rejected',{aid:'Ecdefghijklmnopqrstu',noticePatch:{ownerUid:'foreign'}}));
  await assertSucceeds(decideDeletion(db,'rejected',{aid:'Ecdefghijklmnopqrstu'}));
  assert.equal((await getDoc(doc(client(),'published_places','owned'))).exists(),true);
  assert.equal((await getDoc(doc(client(),'place_deletion_requests','owned'))).data().status,'rejected');
  assert.equal((await getDoc(doc(client(),'owner_place_notifications','deletion_rejected_Ecdefghijklmnopqrstu'))).data().type,'deletion_rejected');
  await assertFails(decideDeletion(db,'deleted',{aid:'Fcdefghijklmnopqrstu'}));
});
test('04/12 owner deletion approval requires intact backup, request, both audits and owner notice',async()=>{
  await deletionFixture();const db=client();
  await assertFails(decideDeletion(db,'deleted',{archive:false}));
  await assertFails(decideDeletion(db,'deleted',{audit:false}));
  await assertFails(decideDeletion(db,'deleted',{notice:false}));
  await assertFails(decideDeletion(db,'deleted',{noticeAudit:false}));
  await assertFails(decideDeletion(db,'deleted',{archivePatch:{approvalNumber:'Forged'}}));
  await assertSucceeds(decideDeletion(db,'deleted'));
  assert.equal((await getDoc(doc(client(),'published_places','owned'))).exists(),false);
  const backup=(await getDoc(doc(client(),'admin_trash_places','owned'))).data();
  assert.equal(backup.approvalNumber,'DEDA-2026-0000001');assert.equal(backup.ownerUid,uid);
  assert.equal(backup.trashKind,'owner_requested_place_deletion');
  assert.equal((await getDoc(doc(client(),'place_deletion_requests','owned'))).data().status,'deleted');
  assert.equal((await getDoc(doc(client(),'owner_place_notifications','deletion_approved_'+deleteId))).data().type,'deletion_approved');
});
test('04/12 owner deletion rejects revoked role, ownership mismatch and archive collision',async()=>{
  await deletionFixture();const db=client();await provisionAdmin({...adminRole(),active:false});
  await assertFails(decideDeletion(db,'deleted'));await provisionAdmin();
  await seed({'published_places/owned':{...place(),ownerUid:'foreign',accountKey:'foreign',approvalNumber:'DEDA-2026-0000001'}});
  await assertFails(decideDeletion(db,'deleted'));
  await seed({'published_places/owned':{...place(),approvalNumber:'DEDA-2026-0000001'},'admin_trash_places/owned':{...place(),placeName:'Existing archive'}});
  await assertFails(decideDeletion(db,'deleted'));
  assert.equal((await getDoc(doc(db,'admin_trash_places','owned'))).data().placeName,'Existing archive');
  assert.equal((await getDoc(doc(db,'published_places','owned'))).exists(),true);
});

const purgeArchive=async(db,c,id,{audit=true,aid,deleteLive=false}={})=>{
  const tc=c==='place_requests'?'admin_trash_place_requests':'admin_trash_places';
  const t=(await getDoc(doc(db,tc,id))).data(),b=writeBatch(db);
  b.delete(doc(db,tc,id));if(deleteLive)b.delete(doc(db,c,id));
  if(audit)b.set(doc(db,'admin_audit',aid??('purge_'+t.adminArchiveAuditId)),{
    action:c==='place_requests'?'place_request_permanently_deleted':'published_place_permanently_deleted',
    adminUid:uid,adminName,adminRole:'general_manager',sourceCollection:c,sourceId:id,
    placeName:t.placeName??t.name??'',approvalNumber:t.approvalNumber??'',deletedByUid:uid,createdAt:serverTimestamp()});
  return b.commit();
};
for(const c of ['place_requests','published_places']){
  test(`04/12 ${c} permanent archive cleanup is audited and never deletes replacement live data`,async()=>{
    await mapSeed();await provisionAdmin();const db=client(),id='permanent-target';
    const original={...(c==='place_requests'?request():place()),createdAt:Timestamp.now(),updatedAt:Timestamp.now()};
    await seed({[c+'/'+id]:original});await assertSucceeds(archiveBatch(db,c,id,original));
    await seed({[c+'/'+id]:{...original,placeName:'New live replacement'}});
    await assertFails(purgeArchive(db,c,id,{audit:false}));
    await assertFails(purgeArchive(db,c,id,{aid:'Fcdefghijklmnopqrstu'}));
    await assertFails(purgeArchive(db,c,id,{deleteLive:true}));
    await provisionAdmin({...adminRole(),active:false});await assertFails(purgeArchive(db,c,id));await provisionAdmin();
    await assertSucceeds(purgeArchive(db,c,id));
    assert.equal((await getDoc(doc(client(),c,id))).data().placeName,'New live replacement');
    const tc=c==='place_requests'?'admin_trash_place_requests':'admin_trash_places';
    assert.equal((await getDoc(doc(client(),tc,id))).exists(),false);
    assert.equal((await getDoc(doc(client(),'admin_audit','purge_Zbcdefghijklmnopqrst'))).data().deletedByUid,uid);
  });
}


test('04/12 restored pending request rebinds the lock after a newer request finishes',async()=>{
  await mapSeed();await provisionAdmin();const db=client(),id='archived-pending';
  await assertSucceeds(commitRequest(db,id,request()));
  const original=(await getDoc(doc(db,'place_requests',id))).data();
  await assertSucceeds(archiveBatch(db,'place_requests',id,original));
  await assertSucceeds(commitRequest(db,'newer-finished',request()));
  await seed({'place_requests/newer-finished':{...original,status:'approved'}});
  const archived=(await getDoc(doc(db,'admin_trash_place_requests',id))).data();
  await assertFails(archiveBatch(db,'place_requests',id,archived,{restore:true,restoreLock:false,aid:'Ybcdefghijklmnopqrst'}));
  await assertSucceeds(archiveBatch(db,'place_requests',id,archived,{restore:true,aid:'Ybcdefghijklmnopqrst'}));
  assert.equal((await getDoc(doc(client(),'place_request_locks',uid))).data().requestId,id);
  await assertFails(commitRequest(client(),'must-not-duplicate',request()));
});

const centralUserFixture=async()=>seed({[`deda_lab_uid_authority/${uid}/account/current`]:{
  format:1,uid,revision:1,complete:true,profile:{displayName:'Central QA owner',originalId:'@DEDA-QA1234',activeId:'@DEDA-QA1234',fixedColor:'gold'},friends:[],tasks:[],league:[]}});
const readUserReceipt=()=>({action:'read_user_account',ownerUid:uid,accountKey:uid,targetUserName:'Central QA owner',targetUserPhone:'',
  sourceCollection:'users',sourceId:uid,adminUid:uid,adminName,adminRole:'general_manager',createdAt:serverTimestamp()});
test('04/12 admin user view audits the existing protected profile without creating a users copy',async()=>{
  const db=client();await centralUserFixture();
  await assertFails(setDoc(doc(db,'admin_audit','Ucdefghijklmnopqrstu'),readUserReceipt()));await provisionAdmin();
  const p=(await getDoc(doc(client(),'deda_lab_uid_authority',uid,'account','current'))).data();
  assert.equal(p.profile.displayName,'Central QA owner');
  await assertFails(setDoc(doc(db,'users',uid),{name:'Duplicate'}));
  await assertFails(setDoc(doc(db,'admin_audit','Ucdefghijklmnopqrstu'),{...readUserReceipt(),sourceId:'foreign'}));
  await assertFails(setDoc(doc(db,'admin_audit','Ucdefghijklmnopqrstu'),{...readUserReceipt(),targetUserName:'Forged'}));
  await assertSucceeds(setDoc(doc(db,'admin_audit','Ucdefghijklmnopqrstu'),readUserReceipt()));
  await assertSucceeds(setDoc(doc(db,'admin_audit','Tcdefghijklmnopqrstu'),readUserReceipt()));
  assert.equal((await getDoc(doc(db,'deda_lab_uid_authority',uid,'account','current'))).data().revision,1);
  await assertFails(updateDoc(doc(db,'deda_lab_uid_authority',uid,'account','current'),{revision:2}));
});
const recoveryFixture=async()=>{await provisionAdmin();await seed({'recovery_requests/recovery-test':{
  requesterUid:uid,accountKey:uid,fullName:'Central QA owner',phone:'Synthetic',status:'new',
  createdAt:Timestamp.now(),updatedAt:Timestamp.now(),syntheticCredentialMarker:'preserve'}});};
const recoveryDecision=(db,{reject=false,audit=true,patch={},aid='Kcdefghijklmnopqrstu'}={})=>{
  const b=writeBatch(db),reason='Synthetic recovery review reason';
  b.update(doc(db,'recovery_requests','recovery-test'),{status:reject?'rejected':'review',updatedAt:serverTimestamp(),
    adminRecoveryAuditId:aid,...(reject?{rejectionReason:reason,rejectedBy:uid,rejectedAt:serverTimestamp()}:
      {reviewNote:reason,reviewedBy:uid}),...patch});
  if(audit)b.set(doc(db,'admin_audit',aid),{action:reject?'recovery_rejected':'recovery_reviewed',adminUid:uid,
    adminName,adminRole:'general_manager',sourceCollection:'recovery_requests',sourceId:'recovery-test',reason,createdAt:serverTimestamp()});
  return b.commit();
};
test('04/12 user recovery review and rejection keep UID and credentials intact across devices',async()=>{
  await recoveryFixture();const db=client();
  await assertSucceeds(getDocs(query(collection(db,'recovery_requests'),where('requesterUid','==',uid))));
  await assertFails(getDocs(collection(db,'recovery_requests')));
  await assertFails(recoveryDecision(db,{audit:false}));
  await assertFails(recoveryDecision(db,{patch:{accountKey:'9647700000000'}}));
  await assertFails(recoveryDecision(db,{patch:{syntheticCredentialMarker:'overwrite'}}));
  await assertSucceeds(recoveryDecision(db));
  assert.equal((await getDoc(doc(client(),'recovery_requests','recovery-test'))).data().status,'review');
  await assertFails(recoveryDecision(db,{reject:true,aid:'Lcdefghijklmnopqrstu',patch:{status:'approved',recoveryPin:'123456'}}));
  await assertSucceeds(recoveryDecision(db,{reject:true,aid:'Lcdefghijklmnopqrstu'}));
  const d=(await getDoc(doc(client(),'recovery_requests','recovery-test'))).data();
  assert.equal(d.requesterUid,uid);assert.equal(d.syntheticCredentialMarker,'preserve');assert.equal(d.status,'rejected');
  await assertFails(recoveryDecision(db,{reject:true,aid:'Mcdefghijklmnopqrstu'}));
  await assertFails(setDoc(doc(db,'deda_account_directory','9647700000000'),{ownerUid:uid}));
});
test('04/12 recovery rejects foreign identity, revoked role and standalone receipt',async()=>{
  await recoveryFixture();const db=client();await provisionAdmin({...adminRole(),active:false});
  await assertFails(recoveryDecision(db));await provisionAdmin();
  await seed({'recovery_requests/recovery-test':{requesterUid:'foreign',accountKey:'foreign',status:'new'}});
  await assertFails(recoveryDecision(db));await recoveryFixture();
  await assertFails(setDoc(doc(db,'admin_audit','Kcdefghijklmnopqrstu'),{action:'recovery_reviewed',adminUid:uid,adminName,
    adminRole:'general_manager',sourceCollection:'recovery_requests',sourceId:'recovery-test',reason:'Synthetic',createdAt:serverTimestamp()}));
});
test('04/12 team reads only existing bound role, own invites and own recovery without granting roles',async()=>{
  await provisionAdmin();const db=client();
  await seed({'admin_invites/own':{createdByUid:uid,createdAt:Timestamp.now(),status:'pending'},
    'admin_invites/foreign':{createdByUid:'foreign',status:'pending'},
    'admin_recovery_requests/own':{targetAdminUid:uid,status:'new'},
    'admin_recovery_requests/foreign':{targetAdminUid:'foreign',status:'new'}});
  const team=await assertSucceeds(getDocs(query(collection(db,'admins'),where(documentId(),'==',uid))));
  assert.equal(team.size,1);await assertFails(getDocs(collection(db,'admins')));
  await assertSucceeds(getDocs(query(collection(db,'admin_invites'),where('createdByUid','==',uid))));
  await assertSucceeds(getDocs(query(collection(db,'admin_recovery_requests'),where('targetAdminUid','==',uid))));
  await assertFails(getDoc(doc(db,'admin_invites','foreign')));
  await assertFails(getDocs(collection(db,'admin_recovery_requests')));
  await assertFails(setDoc(doc(db,'admin_invites','new'),{createdByUid:uid,status:'pending'}));
  await assertFails(updateDoc(doc(db,'admins',uid),{permissions:{manageReports:true}}));
  await provisionAdmin({...adminRole(),active:false});
  await assertFails(getDocs(query(collection(db,'admins'),where(documentId(),'==',uid))));
});
const roadFixture=async()=>{await provisionAdmin();const p={...hazard(),createdAt:Timestamp.fromMillis(1795950000123),updatedAt:Timestamp.now(),
  lastConfirmedAt:Timestamp.now(),expiresAt:Timestamp.fromMillis(Date.now()+3600000)};
  await seed({'road_hazards/admin-road':p});return p;};
const deleteRoad=(db,p,{audit=true,id,patch={}}={})=>{
  const b=writeBatch(db);b.delete(doc(db,'road_hazards','admin-road'));
  if(audit)b.set(doc(db,'admin_audit',id??('road_admin-road_'+p.createdAt.toMillis())),{action:'road_hazard_deleted',adminUid:uid,
    adminName,adminRole:'general_manager',details:{targetId:'admin-road',reason:'Synthetic obsolete report',hazardType:p.type,adminUid:uid},
    createdAt:serverTimestamp(),...patch});return b.commit();
};
test('04/12 reports reuse active scoped data and delete only with matching immutable audit',async()=>{
  const p=await roadFixture(),db=client();
  const rows=await assertSucceeds(getDocs(query(collection(db,'road_hazards'),where('reporterUid','==',uid),where('status','==','active'))));
  assert.equal(rows.size,1);await assertFails(deleteRoad(db,p,{audit:false}));
  await assertFails(deleteRoad(db,p,{id:'wrong-generation'}));
  await assertSucceeds(deleteRoad(db,p));assert.equal((await getDoc(doc(client(),'road_hazards','admin-road'))).exists(),false);
  const next={...p,createdAt:Timestamp.fromMillis(1795950001123)};
  await seed({'road_hazards/admin-road':next});await assertFails(deleteRoad(db,p));
  await assertSucceeds(deleteRoad(db,next));
});
test('04/12 report deletion rejects revoked role, foreign reporter and forged audit contents',async()=>{
  const p=await roadFixture(),db=client();await provisionAdmin({...adminRole(),active:false});
  await assertFails(deleteRoad(db,p));await provisionAdmin();
  await assertFails(deleteRoad(db,p,{patch:{adminUid:'foreign'}}));
  await seed({'road_hazards/admin-road':{...p,reporterUid:'foreign'}});await assertFails(deleteRoad(db,p));
});

const taskMeta=['revision','createdByUid','updatedByUid','createdAt','updatedAt'];
const taskSlots=['share_personal_location','open_map','share_registered_place','open_saved_place','open_received_place','review_added_place','traffic_skills','long_trip'];
const taskEditable=(slot,title='Synthetic daily task')=>({cycle:'daily',action:slot,titleAr:title,titleEn:title,
  targetCount:1,rewardUnit:'points',rewardAmount:5,url:'',status:'draft'});
const taskAudit=(c,id,revision,action,extra={})=>({action,adminUid:uid,adminName,adminRole:'general_manager',
  sourceCollection:c,sourceId:id,revision,createdAt:serverTimestamp(),...extra});
const taskAid=(c,id,revision)=>'task_'+c+'_'+id+'_'+revision;
const saveTaskDraft=async(db,slot,{audit=true,patch={},title,revision}={})=>{
  const id='daily_slot_'+slot,ref=doc(db,'admin_task_drafts',id),old=(await getDoc(ref)).data();
  const next=revision??((old?.revision??0)+1),editable=taskEditable(slot,title),b=writeBatch(db);
  b.set(ref,{...editable,revision:next,createdByUid:uid,updatedByUid:uid,createdAt:old?.createdAt??serverTimestamp(),updatedAt:serverTimestamp(),...patch});
  if(audit)b.set(doc(db,'admin_audit',taskAid('admin_task_drafts',id,next)),taskAudit('admin_task_drafts',id,next,
    old?'task_draft_updated':'task_draft_created',{after:editable,...(old?{before:Object.fromEntries(
      ['titleAr','cycle','action','targetCount','rewardUnit','rewardAmount'].map(k=>[k,old[k]]))}:{})}));
  return b.commit();
};
for(const slot of taskSlots)test(`04/12 original daily admin slot ${slot} saves and updates only with audit and revision`,async()=>{
  await provisionAdmin();const db=client();
  await assertFails(saveTaskDraft(db,slot,{audit:false}));await assertSucceeds(saveTaskDraft(db,slot));
  await assertFails(saveTaskDraft(db,slot,{patch:{status:'published'}}));
  await assertFails(saveTaskDraft(db,slot,{patch:{rewardAmount:5001}}));
  await assertSucceeds(saveTaskDraft(db,slot,{title:'Updated synthetic daily task'}));
  await assertFails(saveTaskDraft(db,slot,{revision:2}));
  const row=(await getDoc(doc(client(),'admin_task_drafts','daily_slot_'+slot))).data();
  assert.equal(row.revision,2);assert.equal(row.status,'draft');
});
const taskPreview=async(db,slot,{cancel=false,audit=true,patch={}}={})=>{
  const id='preview_'+slot,ref=doc(db,'admin_daily_schedule_previews',id),old=(await getDoc(ref)).data();
  const draft=(await getDoc(doc(db,'admin_task_drafts','daily_slot_'+slot))).data();
  const revision=(old?.revision??0)+1,b=writeBatch(db);
  const shifted=new Date(Date.now()+3*3600000),nextMidnight=Date.UTC(shifted.getUTCFullYear(),shifted.getUTCMonth(),shifted.getUTCDate()+1)-3*3600000;
  if(cancel)b.update(ref,{status:'cancelled',revision,updatedByUid:uid,updatedAt:serverTimestamp(),...patch});
  else b.set(ref,{slotId:slot,action:draft.action,titleAr:draft.titleAr,titleEn:draft.titleAr,targetCount:draft.targetCount,
    rewardUnit:draft.rewardUnit,rewardAmount:draft.rewardAmount,url:draft.url,status:'pending',revision,
    effectiveAt:Timestamp.fromMillis(nextMidnight),createdByUid:uid,createdAt:old?.createdAt??serverTimestamp(),
    updatedByUid:uid,updatedAt:serverTimestamp(),...patch});
  const after=Object.fromEntries(['cycle','action','titleAr','titleEn','targetCount','rewardUnit','rewardAmount','url','status'].map(k=>[k,draft[k]]));
  if(audit)b.set(doc(db,'admin_audit',taskAid('admin_daily_schedule_previews',id,revision)),taskAudit('admin_daily_schedule_previews',id,revision,
    cancel?'daily_schedule_preview_cancelled':'daily_schedule_preview_prepared',{slotId:slot,...(!cancel?{after}:{})}));
  return b.commit();
};
test('04/12 private daily preview preserves template, Baghdad boundary and audited cancellation without publication',async()=>{
  await provisionAdmin();const db=client();await saveTaskDraft(db,'open_map');
  await assertFails(taskPreview(db,'open_map',{audit:false}));
  await assertFails(taskPreview(db,'open_map',{patch:{rewardAmount:77}}));
  await assertSucceeds(taskPreview(db,'open_map'));
  assert.equal((await getDoc(doc(client(),'admin_daily_schedule_previews','preview_open_map'))).data().effectiveAt.toDate().getUTCHours(),21);
  await assertFails(taskPreview(db,'open_map',{cancel:true,audit:false}));
  await assertSucceeds(taskPreview(db,'open_map',{cancel:true}));
  await assertFails(setDoc(doc(db,'deda_daily_published_task_slots','open_map'),{rewardAmount:99}));
  await assertFails(setDoc(doc(db,'deda_lab_uid_authority',uid,'dailyAwards','forged'),{points:99}));
});
const socialAudit=(revision,action)=>taskAudit('deda_social_direct_drafts','featured',revision,action);
const socialSave=async(db,{audit=true,patch={}}={})=>{
  const ref=doc(db,'deda_social_direct_drafts','featured'),old=(await getDoc(ref)).data(),revision=(old?.revision??0)+1,b=writeBatch(db);
  b.set(ref,{platform:'telegram',action:'follow',title:'Synthetic Telegram task',url:'https://t.me/dedaqa',rewardUnit:'diamonds',rewardAmount:10,
    doubleWithRewardedAd:false,otherPlatform:'',otherAction:'',rewardsEnabled:false,status:'draft',revision,scheduledDay:'',activateAt:null,
    createdByUid:uid,createdAt:old?.createdAt??serverTimestamp(),updatedByUid:uid,updatedAt:serverTimestamp(),...patch});
  if(audit)b.set(doc(db,'admin_audit',taskAid('deda_social_direct_drafts','featured',revision)),socialAudit(revision,'social_task_draft_saved'));
  return b.commit();
};
const socialSchedule=async(db,{cancel=false,audit=true,day=true,draft=true,dayPatch={}}={})=>{
  const ref=doc(db,'deda_social_direct_drafts','featured'),old=(await getDoc(ref)).data(),revision=old.revision+1,b=writeBatch(db);
  const date=new Date(Date.now()+24*3600000+3*3600000),y=date.getUTCFullYear(),m=date.getUTCMonth()+1,d=date.getUTCDate();
  const dayId=cancel?old.scheduledDay:[y,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-');
  const when=cancel?old.activateAt:Timestamp.fromMillis(Date.UTC(y,m-1,d)-3*3600000);
  const dp=doc(db,'deda_social_direct_days',dayId);
  if(day){if(cancel){const previous=(await getDoc(dp)).data();b.update(dp,{status:'cancelled',revision:previous.revision+1,updatedByUid:uid,updatedAt:serverTimestamp(),...dayPatch});}
    else b.set(dp,{dayId,year:y,month:m,day:d,activateAt:when,status:'scheduled',revision:1,platform:old.platform,action:old.action,
      title:old.title,url:old.url,rewardUnit:old.rewardUnit,rewardAmount:old.rewardAmount,doubleWithRewardedAd:old.doubleWithRewardedAd,
      rewardsEnabled:false,rewardClaimMode:'blocked-until-trusted-proof-and-ssv-ledger',createdByUid:uid,createdAt:serverTimestamp(),
      updatedByUid:uid,updatedAt:serverTimestamp(),...dayPatch});}
  if(draft)b.update(ref,{status:cancel?'cancelled':'scheduled',revision,...(!cancel?{scheduledDay:dayId,activateAt:when}:{}),updatedByUid:uid,updatedAt:serverTimestamp()});
  if(audit)b.set(doc(db,'admin_audit',taskAid('deda_social_direct_drafts','featured',revision)),socialAudit(revision,cancel?'social_task_cancelled':'social_task_scheduled'));
  return b.commit();
};
test('04/12 social task remains private and reward-disabled through audited save, schedule and cancel',async()=>{
  await provisionAdmin();const db=client();await assertFails(socialSave(db,{audit:false}));
  await assertFails(socialSave(db,{patch:{rewardsEnabled:true}}));await assertSucceeds(socialSave(db));
  await assertFails(socialSchedule(db,{day:false}));await assertFails(socialSchedule(db,{draft:false}));
  await assertFails(socialSchedule(db,{audit:false}));await assertFails(socialSchedule(db,{dayPatch:{rewardAmount:11}}));
  await assertSucceeds(socialSchedule(db));
  const scheduled=(await getDoc(doc(client(),'deda_social_direct_drafts','featured'))).data();
  assert.equal(scheduled.rewardsEnabled,false);assert.equal(scheduled.activateAt.toDate().getUTCHours(),21);
  await assertFails(socialSchedule(db,{cancel:true,day:false}));
  await assertFails(socialSchedule(db,{cancel:true,draft:false}));
  await assertSucceeds(socialSchedule(db,{cancel:true}));
  assert.equal((await getDoc(doc(client(),'deda_social_direct_drafts','featured'))).data().status,'cancelled');
  await assertFails(setDoc(doc(db,'deda_lab_uid_authority',uid,'taskAwardHistory','forged'),{diamonds:10}));
});
test('04/12 task controls deny revoked role, foreign ownership, arbitrary slot and audit-only forgery',async()=>{
  await provisionAdmin();const db=client();await assertSucceeds(saveTaskDraft(db,'open_map'));
  await assertSucceeds(getDocs(query(collection(db,'admin_task_drafts'),where('createdByUid','==',uid))));
  await assertFails(getDocs(collection(db,'admin_task_drafts')));
  await assertFails(saveTaskDraft(db,'arbitrary_slot'));
  await provisionAdmin({...adminRole(),active:false});await assertFails(saveTaskDraft(db,'open_map'));await provisionAdmin();
  await assertFails(setDoc(doc(db,'admin_audit',taskAid('admin_task_drafts','daily_slot_open_map',99)),taskAudit('admin_task_drafts','daily_slot_open_map',99,'task_draft_updated',{after:taskEditable('open_map')})));
  const ref=doc(db,'admin_task_drafts','daily_slot_open_map'),owned=(await getDoc(ref)).data();
  await seed({'admin_task_drafts/daily_slot_open_map':{...owned,createdByUid:'foreign'}});
  await assertFails(getDoc(ref));
  await assertFails(updateDoc(ref,{revision:2,updatedByUid:uid,updatedAt:serverTimestamp()}));
});

const winnerKey='prize_v1_'+uid;
const winnerFixture=async()=>{await provisionAdmin();await centralUserFixture();await seed({['prize_winner_requests/'+winnerKey]:{
  ownerUid:uid,accountKey:uid,cycleId:'prize_v1',dedaId:'@DEDA-QA1234',rewardCode:'ABCDEF1234567890',finalReservedPoints:25000,
  pointsAtCompletion:25000,completedThresholds:[5000,10000,15000,20000,25000],status:'new',adminMessage:'',prizeDetails:'',
  userReply:'Preserved owner reply',createdAt:Timestamp.now(),updatedAt:Timestamp.now()}});};
const winnerDecision=async(db,{status='reviewing',message='Synthetic review',prize='',audit=true,patch={},money=false,aid='Jcdefghijklmnopqrstu'}={})=>{
  const ref=doc(db,'prize_winner_requests',winnerKey),old=(await getDoc(ref)).data(),b=writeBatch(db);
  const finalStatus=status==='approved'&&prize!==''?'prize_sent':status;
  b.update(ref,{status:finalStatus,adminMessage:message,prizeDetails:prize,adminByUid:uid,adminByName:adminName,adminByRole:'general_manager',
    adminUpdatedAt:serverTimestamp(),updatedAt:serverTimestamp(),adminWinnerAuditId:aid,
    ...(finalStatus==='prize_sent'&&old.status!=='prize_sent'?{prizeSentAt:serverTimestamp()}:{}),...patch});
  if(money)b.set(doc(db,'deda_lab_uid_authority',uid),{diamonds:999999});
  if(audit)b.set(doc(db,'admin_audit',aid),{action:'prize_winner_status_changed',adminUid:uid,adminName,adminRole:'general_manager',
    details:{sourceCollection:'prize_winner_requests',sourceId:winnerKey,targetAccountKey:old.accountKey,targetDedaId:old.dedaId,
      oldStatus:old.status,newStatus:finalStatus,statusOnlyNoDiamondTransfer:true},createdAt:serverTimestamp()});
  return b.commit();
};
test('04/12 winner request review and prize-sent metadata require audit and preserve owner confirmation',async()=>{
  await winnerFixture();const db=client();
  await assertSucceeds(getDocs(query(collection(db,'prize_winner_requests'),where('ownerUid','==',uid))));
  await assertFails(getDocs(collection(db,'prize_winner_requests')));
  await assertFails(winnerDecision(db,{audit:false}));await assertFails(winnerDecision(db,{status:'needs_info',message:''}));
  await assertFails(winnerDecision(db,{money:true}));await assertFails(winnerDecision(db,{patch:{userReply:'Forged'}}));
  await assertFails(winnerDecision(db,{patch:{finalReservedPoints:0}}));await assertSucceeds(winnerDecision(db));
  await assertSucceeds(winnerDecision(db,{status:'approved',aid:'Ncdefghijklmnopqrstu'}));
  await assertFails(winnerDecision(db,{status:'prize_sent',prize:'',aid:'Ocdefghijklmnopqrstu'}));
  await assertSucceeds(winnerDecision(db,{status:'prize_sent',prize:'Externally recorded prize details',aid:'Ocdefghijklmnopqrstu'}));
  const row=(await getDoc(doc(client(),'prize_winner_requests',winnerKey))).data();
  assert.equal(row.userReply,'Preserved owner reply');assert.equal(row.finalReservedPoints,25000);
  assert.equal(row.ownerUid,uid);assert.equal(row.status,'prize_sent');assert.ok(row.prizeSentAt instanceof Timestamp);
  await assertFails(winnerDecision(db,{status:'reviewing',aid:'Hcdefghijklmnopqrstu'}));
  assert.equal((await getDoc(doc(db,'deda_lab_uid_authority',uid,'account','current'))).data().complete,true);
});
test('04/12 winner review blocks revoked role, mismatched original ID and foreign UID',async()=>{
  await winnerFixture();const db=client();await provisionAdmin({...adminRole(),active:false});
  await assertFails(winnerDecision(db));await provisionAdmin();
  await env.withSecurityRulesDisabled(async ctx=>updateDoc(doc(ctx.firestore(),'prize_winner_requests',winnerKey),{dedaId:'@DEDA-FAKE12'}));
  await assertFails(winnerDecision(db));
  await env.withSecurityRulesDisabled(async ctx=>updateDoc(doc(ctx.firestore(),'prize_winner_requests',winnerKey),{ownerUid:'foreign'}));
  await assertFails(getDoc(doc(db,'prize_winner_requests',winnerKey)));
});
const accountQueueFixture=async()=>{await provisionAdmin();await centralUserFixture();await seed({'account_deletion_requests/own-queue':{
  requesterUid:uid,accountKey:uid,status:'new',reason:'Synthetic owner request',createdAt:Timestamp.now(),updatedAt:Timestamp.now()}});};
const accountQueueDecision=async(db,{status='reviewing',audit=true,patch={},deleteProfile=false,aid='Gcdefghijklmnopqrstu'}={})=>{
  const ref=doc(db,'account_deletion_requests','own-queue'),old=(await getDoc(ref)).data(),b=writeBatch(db),note='Synthetic queue decision';
  b.update(ref,{status,reviewNote:note,reviewedByUid:uid,reviewedByName:adminName,reviewedByRole:'general_manager',
    updatedAt:serverTimestamp(),adminAccountReviewAuditId:aid,...(status==='deleted'?{completedAt:serverTimestamp()}:{}),
    ...(['rejected','cancelled'].includes(status)?{closedAt:serverTimestamp()}:{}),...patch});
  if(deleteProfile)b.delete(doc(db,'deda_lab_uid_authority',uid,'account','current'));
  if(audit)b.set(doc(db,'admin_audit',aid),{action:'account_deletion_status_changed',adminUid:uid,adminName,adminRole:'general_manager',
    details:{requestId:'own-queue',targetUserUid:old.requesterUid,oldStatus:old.status,newStatus:status,note,statusOnlyNoAccountDeletion:true},createdAt:serverTimestamp()});
  return b.commit();
};
test('04/12 account-deletion card records only its original status decisions and never deletes account data',async()=>{
  await accountQueueFixture();const db=client();
  await assertSucceeds(getDocs(query(collection(db,'account_deletion_requests'),where('requesterUid','==',uid))));
  await assertFails(getDocs(collection(db,'account_deletion_requests')));
  await assertFails(accountQueueDecision(db,{audit:false}));
  await assertFails(accountQueueDecision(db,{patch:{requesterUid:'foreign'}}));
  await assertFails(accountQueueDecision(db,{deleteProfile:true}));await assertSucceeds(accountQueueDecision(db));
  await assertSucceeds(accountQueueDecision(db,{status:'rejected',aid:'Fcdefghijklmnopqrstu'}));
  await assertSucceeds(accountQueueDecision(db,{status:'deleted',aid:'Icdefghijklmnopqrstu'}));
  assert.equal((await getDoc(doc(client(),'account_deletion_requests','own-queue'))).data().status,'deleted');
  assert.equal((await getDoc(doc(client(),'deda_lab_uid_authority',uid,'account','current'))).data().profile.displayName,'Central QA owner');
  await assertFails(accountQueueDecision(db,{status:'reviewing',aid:'Hcdefghijklmnopqrstu'}));
});
test('04/12 account queue refuses revoked role, standalone audit and foreign account binding',async()=>{
  await accountQueueFixture();const db=client();await provisionAdmin({...adminRole(),active:false});
  await assertFails(accountQueueDecision(db));await provisionAdmin();
  await assertFails(setDoc(doc(db,'admin_audit','Gcdefghijklmnopqrstu'),{action:'account_deletion_status_changed',adminUid:uid,
    adminName,adminRole:'general_manager',details:{requestId:'own-queue',targetUserUid:uid,oldStatus:'new',newStatus:'reviewing',
      note:'Synthetic queue decision',statusOnlyNoAccountDeletion:true},createdAt:serverTimestamp()}));
  await env.withSecurityRulesDisabled(async ctx=>updateDoc(doc(ctx.firestore(),'account_deletion_requests','own-queue'),{accountKey:'foreign'}));
  await assertFails(accountQueueDecision(db));
});


const renameAdmin=(db,{name='Updated QA manager',audit=true,patch={},auditPatch={},aid='Rcdefghijklmnopqrstu'}={})=>{
  const b=writeBatch(db);
  b.update(doc(db,'admins',uid),{displayName:name,updatedAt:serverTimestamp(),adminProfileAuditId:aid,...patch});
  if(audit)b.set(doc(db,'admin_audit',aid),{action:'admin_display_name_updated',adminUid:uid,adminName:name,
    adminRole:'general_manager',sourceCollection:'admins',sourceId:uid,oldDisplayName:adminName,createdAt:serverTimestamp(),...auditPatch});
  return b.commit();
};
test('04/12 existing admin Settings name editor commits a fresh audit and preserves role, gateway and central profile',async()=>{
  await provisionAdmin();await centralUserFixture();const db=client();
  await assertSucceeds(renameAdmin(db));
  const row=(await getDoc(doc(client(),'admins',uid))).data();
  assert.equal(row.displayName,'Updated QA manager');assert.equal(row.role,'general_manager');
  assert.equal(row.uid,uid);assert.equal(row.email,'deda-qa-test@example.com');assert.equal(row.accountKey,adminPhone);
  assert.equal((await getDoc(doc(client(),'admin_entry_access',adminPhone))).data().adminUid,uid);
  assert.equal((await getDoc(doc(client(),'deda_lab_uid_authority',uid,'account','current'))).data().profile.displayName,'Central QA owner');
  assert.equal((await getDoc(doc(client(),'admin_audit','Rcdefghijklmnopqrstu'))).data().oldDisplayName,adminName);
  await assertSucceeds(renameAdmin(db,{name:'Another QA manager',aid:'Scdefghijklmnopqrstu',auditPatch:{oldDisplayName:'Updated QA manager'}}));
  assert.equal((await getDoc(doc(client(),'admins',uid))).data().displayName,'Another QA manager');
});
test('04/12 admin name changes reject missing or forged audit, replay, invalid text and permission changes',async()=>{
  await provisionAdmin();const db=client();
  await assertFails(renameAdmin(db,{audit:false}));
  for(const name of ['A','X'.repeat(101),'First\nSecond','First\nSecond\nThird','First\u0000Second'])
    await assertFails(renameAdmin(db,{name}));
  for(const patch of [{role:'employee'},{permissions:{viewUsers:true}},{uid:'foreign'},{accountKey:'9647700000001'},{email:'foreign@example.com'},{active:false},{status:'suspended'}])
    await assertFails(renameAdmin(db,{patch}));
  await assertFails(renameAdmin(db,{auditPatch:{oldDisplayName:'Forged prior name'}}));
  await assertSucceeds(renameAdmin(db));
  await assertFails(renameAdmin(db,{name:'Replay name'}));
  assert.equal((await getDoc(doc(db,'admins',uid))).data().displayName,'Updated QA manager');
});
test('04/12 admin name editor rejects revoked role, foreign UID, standalone audit and modifications of the audit',async()=>{
  await provisionAdmin();const db=client();
  await assertFails(setDoc(doc(db,'admin_audit','Rcdefghijklmnopqrstu'),{action:'admin_display_name_updated',adminUid:uid,
    adminName:'Forged name',adminRole:'general_manager',sourceCollection:'admins',sourceId:uid,oldDisplayName:adminName,createdAt:serverTimestamp()}));
  await assertFails(renameAdmin(client('foreign')));
  await provisionAdmin({...adminRole(),active:false});await assertFails(renameAdmin(db));await provisionAdmin();
  await assertSucceeds(renameAdmin(db));
  await assertFails(updateDoc(doc(db,'admin_audit','Rcdefghijklmnopqrstu'),{oldDisplayName:'Forged'}));
  await assertFails(deleteDoc(doc(db,'admin_audit','Rcdefghijklmnopqrstu')));
});

const labLeagueId = '@DEDA-QA1234';
const leagueWeekMs = 7 * 24 * 60 * 60 * 1000;
const leagueOriginMs = Date.UTC(2026, 9, 31, 3);
const leagueReason = 'Synthetic ranking review';
const leagueEvent = (db, id = auditId) => doc(db, 'deda_weekly_direct_admin_events', id);
const leagueAccountPath = 'deda_lab_uid_authority/' + uid + '/account/current';

function leagueTestWeek(previous = false) {
  const elapsed = Math.floor((Date.now() - leagueOriginMs) / leagueWeekMs);
  const start = new Date(leagueOriginMs + (elapsed - Number(previous)) * leagueWeekMs);
  return {weekId: start.toISOString().slice(0, 10), labWeekStart: Timestamp.fromDate(start)};
}

test('04/12 league proof, bounded rankings and weekly receipts are read-only and UID scoped', async () => {
  const db = client();
  const {weekId} = leagueTestWeek();
  const weekPath = 'deda_weekly_direct_weeks/' + weekId;
  const gift = {sourceType: 'weekly_league', targetPublicId: labLeagueId, amount: 250};
  await seed({
    [leagueAccountPath]: {uid, complete: true, profile: {originalId: labLeagueId}},
    [weekPath]: {format: 1, synthetic: true, complete: true, ownerUid: uid, weekId},
    [weekPath + '/scores/' + labLeagueId]: {publicId: labLeagueId, weekId, weeklyXp: 20},
    'deda_diamond_gifts/original': gift,
    'deda_diamond_gifts/foreign': {...gift, targetPublicId: '@OTHER'},
  });
  const scored = collection(db, weekPath, 'scores');
  assert.equal((await assertSucceeds(getDocs(query(scored, limit(3))))).size, 1);
  await assertFails(getDocs(scored));
  await assertFails(getDoc(doc(client('foreign'), weekPath)));
  await assertFails(updateDoc(doc(db, weekPath), {complete: false}));
  await assertFails(updateDoc(doc(db, weekPath, 'scores', labLeagueId), {weeklyXp: 999}));
  const gifts = collection(db, 'deda_diamond_gifts');
  assert.equal((await assertSucceeds(getDocs(query(gifts,
    where('sourceType', '==', 'weekly_league'), where('targetPublicId', '==', labLeagueId))))).size, 1);
  await assertFails(getDoc(doc(db, 'deda_diamond_gifts', 'foreign')));
  await assertFails(setDoc(doc(db, 'deda_diamond_gifts', 'minted'), gift));
});

test('04/05 original Hadaya query returns admin and league receipts only for the complete UID account', async () => {
  const db = client();
  const gifts = collection(db, 'deda_diamond_gifts');
  const receipt = {targetPublicId: labLeagueId, amount: 30, status: 'pending'};
  const account = {uid, complete: true, profile: {originalId: labLeagueId}};
  const ownGifts = (firestore, types = ['weekly_league', 'admin']) =>
    query(collection(firestore, 'deda_diamond_gifts'),
      where('targetPublicId', '==', labLeagueId), where('sourceType', 'in', types));
  await seed({
    [leagueAccountPath]: account,
    'deda_diamond_gifts/admin-own': {...receipt, sourceType: 'admin'},
    'deda_diamond_gifts/weekly-own': {...receipt, sourceType: 'weekly_league'},
    'deda_diamond_gifts/admin-foreign': {...receipt, sourceType: 'admin', targetPublicId: '@DEDA-QA5678'},
    'deda_diamond_gifts/unverified-type': {...receipt, sourceType: 'other'},
  });
  const received = await assertSucceeds(getDocs(ownGifts(client())));
  assert.deepEqual(received.docs.map(d => d.id).sort(), ['admin-own', 'weekly-own']);
  await assertSucceeds(getDoc(doc(db, 'deda_diamond_gifts', 'admin-own')));
  await assertFails(getDocs(ownGifts(client('foreign'))));
  await assertFails(getDocs(ownGifts(client(uid, 'anonymous'))));
  await assertFails(getDocs(ownGifts(db, ['admin', 'other'])));
  await assertFails(getDocs(query(gifts, where('targetPublicId', '==', labLeagueId))));
  await assertFails(getDoc(doc(db, 'deda_diamond_gifts', 'admin-foreign')));
  await provisionAdmin();
  await assertFails(setDoc(doc(db, 'deda_diamond_gifts', 'admin-new'), {...receipt, sourceType: 'admin'}));
  await assertFails(updateDoc(doc(db, 'deda_diamond_gifts', 'admin-own'), {status: 'received'}));
  await seed({[leagueAccountPath]: {...account, complete: false}});
  await assertFails(getDocs(ownGifts(db)));
});

test('04/12 admin wallet readback is bound to the live manager role and exact UID', async () => {
  const db = client();
  const path = 'deda_admin_diamond_wallets/' + uid;
  const wallet = {adminUid: uid, initialBalance: 100000000, balance: 99999970};
  await seed({[path]: wallet, 'deda_admin_diamond_wallets/foreign': {...wallet, adminUid: 'foreign'}});
  await assertFails(getDoc(doc(db, path)));
  await provisionAdmin();
  await assertFails(getDocs(collection(db, 'deda_admin_diamond_wallets')));
  await assertFails(getDoc(doc(db, 'deda_admin_diamond_wallets/foreign')));
  await assertFails(getDoc(doc(client('foreign'), path)));
  await assertFails(getDoc(doc(client(uid, 'anonymous'), path)));
  const second = await assertSucceeds(getDoc(doc(client(), path)));
  assert.equal(second.data().balance, 99999970);
  await assertFails(updateDoc(doc(db, path), {balance: 100000000}));
  await assertFails(deleteDoc(doc(db, path)));
  await provisionAdmin(adminRole(), {...adminGateway(), active: false});
  await assertFails(getDoc(doc(db, path)));
});

test('04/12 same UID issues and claims the original admin gift atomically with both inventories and audit', async () => {
  const db = client(), recipient = client(), id = auditId, amount = 30;
  const root = 'deda_lab_uid_authority/' + uid;
  const wallet = 'deda_admin_diamond_wallets/' + uid;
  const gift = 'deda_diamond_gifts/' + id;
  const balance = 'deda_diamond_gift_balances/' + labLeagueId;
  const personal = 'deda_gm_personal_diamond_wallets/' + uid;
  const audit = 'admin_audit/' + id;
  const createdAt = Timestamp.now(), initialBalance = 100000000;
  const card = {giftId:id,sourceType:'admin',adminUid:uid,adminName,
    senderLabel:'إدارة DEDA',targetPublicId:labLeagueId,targetName:'Synthetic QA',
    amount,reason:'Synthetic QA gift',status:'pending',createdAt};
  const pending = {giftId:id,uid,sourceType:'admin',weekId:null,amount,
    status:'pending',createdMs:createdAt.toMillis(),receivedMs:null};
  const inventory = {format:1,uid,complete:true,revision:1,frames:[],idGifts:[],diamondGifts:[]};
  const view = root+'/inventory/current', source = root+'/inventorySources/current';
  await seed({
    [leagueAccountPath]:{uid,complete:true,profile:{originalId:labLeagueId}},
    [wallet]:{adminUid:uid,initialBalance,balance:initialBalance},
    [personal]:{accountKey:uid,balance:1000000},
    [view]:inventory,[source]:inventory,[root+'/inventoryHistory/1']:inventory,
  });
  const writeInventory = (batch, actor, revision, row, mirror = true) => {
    const next = {...inventory,revision,diamondGifts:[row]};
    batch.update(doc(actor,view),next);
    if (mirror) batch.update(doc(actor,source),next);
    batch.set(doc(actor,root+'/inventoryHistory/'+revision),next);
  };
  const issue = ({debit=amount, withAudit=true, mirror=true, row=pending}={}) => {
    const batch = writeBatch(db);
    batch.update(doc(db,wallet),{balance:initialBalance-debit,lastGiftId:id,updatedAt:serverTimestamp()});
    batch.set(doc(db,gift),card);
    if (withAudit) batch.set(doc(db,audit),{action:'diamond_gift_created',adminUid:uid,adminName,
      adminRole:'general_manager',sourceCollection:'deda_diamond_gifts',
      sourceId:id,amount,createdAt:serverTimestamp()});
    writeInventory(batch,db,2,row,mirror);
    return batch.commit();
  };
  await assertFails(issue());
  await provisionAdmin();
  await assertFails(issue({debit:amount-1}));
  await assertFails(issue({withAudit:false}));
  await assertFails(issue({mirror:false}));
  await assertFails(issue({row:{...pending,amount:amount+1}}));
  await assertSucceeds(issue());
  await assertFails(issue());
  assert.equal((await assertSucceeds(getDoc(doc(db,wallet)))).data().balance,initialBalance-amount);
  assert.equal((await assertSucceeds(getDoc(doc(recipient,gift)))).data().status,'pending');
  assert.equal((await assertSucceeds(getDoc(doc(recipient,balance)))).exists(),false);
  const claimedAt = Timestamp.now();
  const received = {...pending,status:'received',receivedMs:claimedAt.toMillis()};
  const claim = (credit = amount) => {
    const batch = writeBatch(recipient);
    batch.update(doc(recipient,gift),{status:'received',claimedAt});
    batch.set(doc(recipient,balance),{publicId:labLeagueId,balance:credit,lastClaimGiftId:id,
      createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    writeInventory(batch,recipient,3,received);
    return batch.commit();
  };
  await assertFails(claim(amount+1));
  await assertSucceeds(claim());
  await assertFails(claim());
  assert.equal((await assertSucceeds(getDoc(doc(recipient,balance)))).data().balance,amount);
  assert.equal((await assertSucceeds(getDoc(doc(recipient,personal)))).data().balance,1000000);
  assert.equal((await assertSucceeds(getDoc(doc(db,wallet)))).data().balance,initialBalance-amount);
  await assertFails(updateDoc(doc(recipient,personal),{balance:1000030}));
  assert.deepEqual((await assertSucceeds(getDoc(doc(client(),view)))).data().diamondGifts,[received]);
  await assertFails(getDoc(doc(client('foreign'),balance)));
});

test('04/12 league pause requires its original immutable audit and a current GM grant', async () => {
  const db = client();
  const week = leagueTestWeek();
  const control = doc(db, 'deda_weekly_direct_control', 'active');
  const change = {
    ...week, paused: true, reason: leagueReason, updatedAt: serverTimestamp(),
    updatedBy: uid, adminEventId: auditId,
  };
  const audit = {
    ...week, action: 'pause', publicId: '', reason: leagueReason,
    createdBy: uid, createdAt: serverTimestamp(),
  };
  const pause = (override = {}) => {
    const batch = writeBatch(db);
    batch.set(control, change);
    batch.set(leagueEvent(db), {...audit, ...override});
    return batch.commit();
  };
  await assertFails(pause());
  await provisionAdmin();
  await assertFails(setDoc(control, change));
  await assertFails(setDoc(leagueEvent(db), audit));
  await assertFails(pause({action: 'resume'}));
  await assertSucceeds(pause());
  assert.equal((await assertSucceeds(getDoc(doc(client(), control.path)))).data().paused, true);
  await assertFails(pause());
  await assertFails(updateDoc(leagueEvent(db), {reason: 'Changed after commit'}));
});

test('04/12 league freeze links owner review, notification and audit atomically', async () => {
  const db = client();
  const week = leagueTestWeek(true);
  const weekPath = 'deda_weekly_direct_weeks/' + week.weekId;
  const review = doc(db, 'deda_weekly_direct_reviews', week.weekId, 'users', labLeagueId);
  const notice = doc(db, 'deda_weekly_direct_notices', week.weekId, 'users', labLeagueId);
  const shared = {
    ...week, publicId: labLeagueId, frozen: true, updatedAt: serverTimestamp(),
    updatedBy: uid, adminEventId: auditId,
    notice: 'تم تعليق اعتماد نقاطك في الدوري الأسبوعي مؤقتاً لغرض المراجعة. تستمر المهام ونقاط المستوى بصورة طبيعية.',
  };
  await provisionAdmin();
  await seed({
    [leagueAccountPath]: {profile: {originalId: labLeagueId}},
    [weekPath]: {...week, format: 1, synthetic: true, complete: true, ownerUid: uid},
    [weekPath + '/scores/' + labLeagueId]: {publicId: labLeagueId, weekId: week.weekId, weeklyXp: 20},
  });
  const freeze = (message = shared.notice) => {
    const batch = writeBatch(db);
    batch.set(review, {...shared, reason: leagueReason});
    batch.set(notice, {...shared, notice: message});
    batch.set(leagueEvent(db), {
      ...week, action: 'freeze', publicId: labLeagueId, reason: leagueReason,
      createdBy: uid, createdAt: serverTimestamp(),
    });
    return batch.commit();
  };
  await assertFails(setDoc(notice, shared));
  await assertFails(freeze('Unapproved text'));
  await assertSucceeds(freeze());
  assert.equal((await assertSucceeds(getDoc(doc(client(), notice.path)))).data().frozen, true);
  const reviews = collection(db, 'deda_weekly_direct_reviews', week.weekId, 'users');
  const own = query(reviews, where('publicId', 'in', [labLeagueId, '@DEDA-QA5678']), limit(3));
  assert.equal((await assertSucceeds(getDocs(own))).size, 1);
  await assertFails(freeze());
});

test('04/12 league prize-plan edit requires an audited increase during the paused current week', async () => {
  const db = client();
  const week = leagueTestWeek();
  const plan = doc(db, 'deda_weekly_direct_prize_plans', week.weekId);
  const weekPath = 'deda_weekly_direct_weeks/' + week.weekId;
  const proof = {...week, format: 1, synthetic: true, complete: true, ownerUid: uid};
  const baseline = [250, 200, 150, 100, 100, 100, 100, 100, 100, 100];
  const amounts = [260, ...baseline.slice(1)];
  const change = (next, receipt = true, id = auditId) => {
    const batch = writeBatch(db);
    batch.set(plan, {
      ...week, amounts: next, reason: leagueReason, adminEventId: id,
      updatedBy: uid, updatedAt: serverTimestamp(),
    });
    if (receipt) batch.set(leagueEvent(db, id), {
      ...week, action: 'prizes_increase', publicId: '', reason: leagueReason,
      createdBy: uid, createdAt: serverTimestamp(),
    });
    return batch.commit();
  };
  await provisionAdmin();
  await seed({
    [weekPath]: proof,
    'deda_weekly_direct_control/active': {weekId: week.weekId, paused: false},
  });
  await assertFails(change(amounts));
  await seed({'deda_weekly_direct_control/active': {weekId: week.weekId, paused: true}});
  await assertFails(change(amounts, false));
  await assertFails(change(baseline));
  if (Date.now() >= week.labWeekStart.toMillis() + 162 * 60 * 60 * 1000) {
    await assertFails(change(amounts));
    assert.equal((await assertSucceeds(getDoc(plan))).exists(), false);
  } else {
    await assertSucceeds(change(amounts));
    assert.deepEqual((await assertSucceeds(getDoc(plan))).data().amounts, amounts);
    await assertFails(change(baseline, true, 'Bbcdefghijklmnopqrst'));
  }
});
