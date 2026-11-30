'use strict';
const {test,before,after,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {doc,getDocFromServer,setDoc,deleteDoc,collection,getDocs,writeBatch,query,where,limit,serverTimestamp,runTransaction}=require('firebase/firestore');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore,FieldValue,Timestamp}=require('firebase-admin/firestore');
const {DedaTrustedProgressTransactionStore}=require('./reconcile-store.cjs');
const {LAB_UID:uid}=require('./reconcile-core.cjs');
const {generateStoreDirectCandidateRules,prepareStoreFrameCandidate,purchaseStoreFrameCandidate,syncStoreFrameReceipts,project,projectAccount,readWalletEvidence,refreshWallet,activateOwnedId,pointTier,generateWalletRead,mutateFriendCandidate,executeFriendCandidateCommand,generateFriendCandidateRules,buildLeagueCandidate,syncLeagueGiftCandidate,settleLeagueCandidate,generateLeagueCandidateRules,generateGiftsReadCandidateRules,syncHadayaReceiptCandidate}=require('./uid-ownership-projection.cjs');
const projectId='demo-deda-stage03-uid',base='deda_lab_uid_authority/'+uid,source=base+'/inventorySources/current',view=base+'/inventory/current';
const weekId='2026-10-31',ms=Date.UTC(2026,10,7,3),identifier='@DEDA-QAFIXTURE';
let env,app,db,store;
const client=(id=uid,provider='password')=>env.authenticatedContext(id,{firebase:{sign_in_provider:provider}}).firestore();
const frame=()=>({frameId:'FRAME_03',receipt:{uid,frameId:'FRAME_03',kind:'lab_frame',cost:1000,createdMs:ms},ownership:{uid,frameId:'FRAME_03',receiptId:uid+'_FRAME_03',createdMs:ms}});
const gift=()=>({identifier,grant:{uid,identifier,group:'001',baseColor:'gold',kind:'gifted',grantedMs:ms},acceptance:null});
const prize=()=>({giftId:'deda-weekly-'+weekId+'-'+uid,uid,sourceType:'weekly_league',weekId,amount:250,status:'pending',createdMs:ms,receivedMs:null});
const admin=()=>({giftId:'synthetic-admin-gift',uid,sourceType:'admin',weekId:null,amount:30,status:'pending',createdMs:ms,receivedMs:null});
const fixture=(revision=1)=>({format:1,uid,revision,complete:true,frames:[frame()],idGifts:[gift()],diamondGifts:[prize(),admin()]});
const seed=v=>db.doc(source).set(v);
const apply=()=>project({store,uid});
const read=async()=> (await db.doc(view).get()).data();
before(async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:[0-9]+$/);
  assert.equal(process.env.GCLOUD_PROJECT,projectId);
  env=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync('firestore.rules','utf8')}});
  app=initializeApp({projectId},'stage03-ownership-demo');db=getFirestore(app);
  store=new DedaTrustedProgressTransactionStore({db,serverTimestamp:()=>FieldValue.serverTimestamp()});
});
after(async()=>{if(db)await db.terminate();if(app)await deleteApp(app);if(env)await env.cleanup()});
beforeEach(async()=>{await env.clearFirestore()});
test('missing or explicitly incomplete source never yields empty inventory',async()=>{
  await assert.rejects(apply(),{code:'ownership-source-missing'});
  await seed({...fixture(),complete:false});
  await assert.rejects(apply(),{code:'ownership-source-incomplete'});
  assert.equal(await read(),undefined);
});
test('paired frame, pending ID and diamond gifts restored by same UID, no financial credit',async()=>{
  await seed(fixture());const result=await apply();
  assert.equal(result.replayed,false);
  const restored=await assertSucceeds(getDocFromServer(doc(client(),view)));
  assert.deepEqual(restored.data(),result.view);
  assert.equal(restored.data().frames.length,1);assert.equal(restored.data().idGifts[0].acceptance,null);
  assert.equal(restored.data().diamondGifts.every(g=>g.status==='pending'),true);
  assert.equal((await db.doc(base).get()).exists,false);
  assert.equal((await db.doc('deda_verified_progress/'+uid).get()).exists,false);
});
test('wrong owner, unapproved frame and mismatched pair are rejected',async()=>{
  for(const mutate of [v=>v.frames[0].receipt.uid='foreign',v=>v.frames[0].frameId='FRAME_01',
    v=>v.frames[0].ownership.receiptId='bad',v=>v.frames[0].receipt.cost=1]){
    const v=fixture();mutate(v);await seed(v);await assert.rejects(apply());assert.equal(await read(),undefined);
  }
});
test('accepting already granted ID and already issued gifts updates history without payout',async()=>{
  await seed(fixture());await apply();
  const v=fixture(2);v.idGifts[0].acceptance={uid,identifier,group:'001',receivedMs:ms+1};
  for(const g of v.diamondGifts){g.status='received';g.receivedMs=ms+1;}
  await seed(v);await apply();const current=await read();assert.equal(current.idGifts[0].acceptance.receivedMs,ms+1);
  assert.equal(current.diamondGifts.every(g=>g.status==='received'),true);
  assert.equal((await db.doc(base).get()).exists,false);
  const replay=await apply();assert.equal(replay.replayed,true);
  assert.equal((await db.collection(base+'/inventoryHistory').get()).size,2);
  assert.deepEqual(await read(),current);
});
test('duplicate ID or weekly receipt, early prize, changed recipient and forged acceptance denied',async()=>{
  for(const mutate of [v=>v.idGifts.push(gift()),v=>v.diamondGifts.push(prize()),
    v=>v.diamondGifts[0].createdMs=ms-1,v=>v.diamondGifts[0].uid='foreign',
    v=>v.idGifts[0].acceptance={uid:'foreign',identifier,group:'001',receivedMs:ms+1}]){
    const v=fixture();mutate(v);await seed(v);await assert.rejects(apply());assert.equal(await read(),undefined);
  }
});
test('later source cannot remove purchased frames or erase grants, gifts, amounts or acceptance',async()=>{
  const first=fixture();first.idGifts[0].acceptance={uid,identifier,group:'001',receivedMs:ms+1};
  first.diamondGifts[0].status='received';first.diamondGifts[0].receivedMs=ms+1;
  await seed(first);await apply();const old=await read();
  for(const mutate of [v=>v.frames=[],v=>v.idGifts=[],v=>v.idGifts[0].acceptance=null,
    v=>v.diamondGifts=[],v=>v.diamondGifts[0].amount=500,
    v=>{v.diamondGifts[0].status='pending';v.diamondGifts[0].receivedMs=null}]){
    const v=structuredClone(first);v.revision=2;mutate(v);await seed(v);
    await assert.rejects(apply(),{code:'ownership-history-regression'});assert.deepEqual(await read(),old);
  }
});
test('same revision different content and skipped revision fail, competing replay commits once',async()=>{
  await seed(fixture());const a=await Promise.all([apply(),apply()]);assert.equal(a.filter(x=>x.replayed).length,1);
  const bad=fixture();bad.diamondGifts[0].amount=999;await seed(bad);
  await assert.rejects(apply(),{code:'ownership-revision-conflict'});
  await seed(fixture(3));await assert.rejects(apply(),{code:'ownership-revision-conflict'});
  assert.equal((await read()).revision,1);
});
test('client reads only own view and cannot write source, view, history or grant itself anything',async()=>{
  await seed(fixture());await apply();const owner=client();
  await assertSucceeds(getDocFromServer(doc(owner,view)));
  for(const c of [owner,client('foreign'),client(uid,'anonymous'),env.unauthenticatedContext().firestore()]){
    await assertFails(setDoc(doc(c,source),fixture(2)));
    await assertFails(setDoc(doc(c,view),fixture(2)));
    await assertFails(deleteDoc(doc(c,view)));
    await assertFails(setDoc(doc(c,base+'/inventoryHistory/2'),fixture(2)));
    await assertFails(getDocFromServer(doc(c,source)));
    await assertFails(getDocFromServer(doc(c,base+'/inventoryHistory/1')));
    await assertFails(getDocs(collection(c,base,'inventory')));
  }
  for(const c of [client('foreign'),client(uid,'anonymous'),env.unauthenticatedContext().firestore()])await assertFails(getDocFromServer(doc(c,view)));
  assert.equal((await read()).revision,1);
});

const acctSource=base+'/accountSources/current',acctView=base+'/account/current';
const other='synthetic-peer-001', original='@DEDA-QA1234',peerId='@DEDA-QA5678';
const claimMs=Date.UTC(2026,10,1,10),claimKey='2026-11-01|open_map';
test('04/05 original Hadaya query reads only the protected owner and permits no card or balance writes',async()=>{
  const rules=readFileSync('firestore.rules','utf8');
  const local=await initializeTestEnvironment({projectId,firestore:{rules:generateGiftsReadCandidateRules(rules)}});
  const ownerContext=(id=uid,provider='password')=>
    local.authenticatedContext(id,{firebase:{sign_in_provider:provider}}).firestore();
  try {
    await db.doc(acctView).set(accountFixture());
    const own='deda_diamond_gifts/synthetic-admin-gift';
    const foreign='deda_diamond_gifts/foreign-gift';
    await db.doc(own).set({giftId:'synthetic-admin-gift',targetPublicId:original,status:'pending',amount:30});
    await db.doc(foreign).set({giftId:'foreign-gift',targetPublicId:peerId,status:'pending',amount:999});
    const inbox=(actor,id)=>getDocs(query(collection(actor,'deda_diamond_gifts'),where('targetPublicId','==',id)));
    for(const actor of [ownerContext(),ownerContext()]){
      const rows=await assertSucceeds(inbox(actor,original));
      assert.deepEqual(rows.docs.map(row=>row.id),['synthetic-admin-gift']);
    }
    const owner=ownerContext();
    await assertFails(getDocs(collection(owner,'deda_diamond_gifts')));
    await assertFails(inbox(owner,peerId));
    await assertFails(inbox(ownerContext(other),original));
    await assertFails(inbox(ownerContext(uid,'anonymous'),original));
    await assertFails(getDocFromServer(doc(owner,foreign)));
    await assertFails(setDoc(doc(owner,own),{status:'received'},{merge:true}));
    await assertFails(setDoc(doc(owner,'deda_diamond_gift_balances/'+original),{balance:30}));
    await db.doc(acctView).delete();
    await assertFails(inbox(owner,original));
  } finally {
    await local.cleanup();
    const restored=await initializeTestEnvironment({projectId,firestore:{rules}});
    await restored.cleanup();
  }
});

const accountFixture=(revision=1)=>({format:1,uid,revision,complete:true,
  profile:{displayName:'Synthetic QA',originalId:original,activeId:original,fixedColor:null},
  friends:[{pairKey:[uid,other].sort().join('__'),members:[uid,other],requesterUid:uid,recipientUid:other,
    requesterPublicId:original,recipientPublicId:peerId,requesterName:'Synthetic QA',recipientName:'Synthetic peer',status:'accepted'}],
  tasks:[{claimKey,dayId:'2026-11-01',taskId:'open_map',completedMs:claimMs,claimedMs:claimMs+1}],
  league:[{weekId,claimedKeys:[claimKey],completedTasks:1,weeklyXp:20}]});
const accountSeed=v=>db.doc(acctSource).set(v);
const accountApply=()=>projectAccount({store,uid});
// Existing UID and trusted synthetic peer records only. No Auth enrolment.
const friendGraphPath='deda_friendships/'+[uid,other].sort().join('__');
async function seedFriendActionFixture(direction='accepted'){
  const a=accountFixture();
  if(direction==='incoming'){
    a.friends[0]={...a.friends[0],members:[other,uid],requesterUid:other,
      recipientUid:uid,requesterPublicId:peerId,recipientPublicId:original,
      requesterName:'Synthetic peer',recipientName:'Synthetic QA',status:'pending'};
  }
  await accountSeed(a);await accountApply();
  const seed={
    ['users/'+uid]:{accountKey:uid,sharePersonalId:original},
    ['deda_sessions/'+uid]:{uid,accountKey:uid},
    ['deda_share_ids/'+original]:{ownerUid:uid,publicId:original,kind:'personal',active:true},
    ['deda_share_ids/'+peerId]:{ownerUid:other,publicId:peerId,kind:'personal',active:true},
    ['deda_social_profiles/'+peerId]:{ownerUid:other,publicId:peerId,displayName:'Synthetic peer'},
    [friendGraphPath]:a.friends[0],
  };
  await Promise.all(Object.entries(seed).map(([p,v])=>db.doc(p).set(v)));
  return a;
}
test('04/05 original receipts refresh the same UID once across two sessions without crediting diamonds',async()=>{
  await seedFriendActionFixture();
  await seed(fixture());
  await apply();
  const grant='deda_stage71_granted_registry/'+identifier;
  const acceptance='deda_stage74_id_gift_receipts/'+identifier;
  const card='deda_diamond_gifts/'+admin().giftId;
  const balance='deda_diamond_gift_balances/'+original;
  const sync=(kind,id)=>syncHadayaReceiptCandidate({store,uid,kind,id});
  await db.doc(grant).set({identifier,recipientOriginalId:original,group:'001',baseColor:'gold',kind:'gifted'});
  const originalCard={giftId:admin().giftId,sourceType:'admin',targetPublicId:original,amount:30,
    createdAt:Timestamp.fromMillis(ms),status:'received',claimedAt:Timestamp.fromMillis(ms+1)};
  const receipt={identifier,originalId:original,group:'001',receivedAt:Timestamp.fromMillis(ms+1)};
  await db.doc(acceptance).set({...receipt,originalId:peerId});
  await db.doc(card).set({...originalCard,amount:31});
  await db.doc(balance).set({publicId:original,balance:30});
  await assert.rejects(sync('identifier',identifier),{code:'hadaya-identifier-original-receipt'});
  await assert.rejects(sync('admin',admin().giftId),{code:'hadaya-admin-original-receipt'});
  assert.equal((await read()).revision,1);
  await db.doc(acceptance).set(receipt);
  await db.doc(card).set(originalCard);
  const results=await Promise.all([
    sync('identifier',identifier),sync('identifier',identifier),
    sync('admin',admin().giftId),sync('admin',admin().giftId),
  ]);
  assert.equal(results.filter(r=>r.replayed).length,2);
  for(const actor of [client(),client()]){
    const projection=(await getDocFromServer(doc(actor,view))).data();
    assert.equal(projection.revision,3);
    assert.equal(projection.idGifts[0].acceptance.receivedMs,ms+1);
    assert.equal(projection.diamondGifts.find(g=>g.sourceType==='admin').status,'received');
    assert.deepEqual(projection.frames,[frame()]);
    assert.deepEqual(projection.diamondGifts.find(g=>g.sourceType==='weekly_league'),prize());
  }
  assert.equal((await db.doc(balance).get()).data().balance,30);
  assert.equal((await db.doc(base).get()).exists,false);
  assert.equal((await db.collection(base+'/inventoryHistory').get()).size,3);
  await db.doc(acceptance).update({receivedAt:Timestamp.fromMillis(ms+2)});
  await assert.rejects(sync('identifier',identifier),{code:'ownership-history-regression'});
});

test('04/12 original admin debit and Hadaya claim settle once on the same UID',async()=>{
  await seedFriendActionFixture();
  await seed(fixture());
  await apply();
  const phone='9647700000000', id='original-admin-demo-gift', amount=30;
  const walletPath='deda_admin_diamond_wallets/'+uid;
  const giftPath='deda_diamond_gifts/'+id;
  const balancePath='deda_diamond_gift_balances/'+original;
  const personalPath='deda_gm_personal_diamond_wallets/'+uid;
  const gatewayPath='admin_entry_access/'+phone;
  const adminProfile={uid,accountKey:phone,role:'general_manager',active:true,
    status:'active',displayName:'Synthetic manager'};
  const gateway={adminUid:uid,accountKey:phone,active:true,status:'active',
    accessType:'general_manager_gateway',allowedRole:'general_manager'};
  const initial=1000000, createdAt=Timestamp.fromMillis(ms);
  await db.doc('admins/'+uid).set(adminProfile);
  await db.doc(gatewayPath).set(gateway);
  await db.doc(walletPath).set({adminUid:uid,initialBalance:initial,balance:initial,
    createdAt,updatedAt:createdAt});
  await db.doc(personalPath).set({accountKey:uid,balance:initial});
  const rules=readFileSync('firestore.rules','utf8');
  const originalRules=await initializeTestEnvironment({projectId,firestore:{
    rules:readFileSync('original-firestore.rules','utf8'),
  }});
  const asOwner=()=>originalRules.authenticatedContext(uid,{
    firebase:{sign_in_provider:'password'},
  }).firestore();
  const sender=asOwner(), recipient=asOwner();
  const sync=()=>syncHadayaReceiptCandidate({store,uid,kind:'admin',id});
  const gift={giftId:id,sourceType:'admin',adminUid:uid,adminName:adminProfile.displayName,
    senderLabel:'إدارة DEDA',targetPublicId:original,targetName:'Synthetic QA',
    amount,reason:'Synthetic admin gift',status:'pending',createdAt:serverTimestamp()};
  const issue=(debit)=>{
    const batch=writeBatch(sender);
    batch.update(doc(sender,walletPath),{balance:initial-debit,lastGiftId:id,
      updatedAt:serverTimestamp()});
    batch.set(doc(sender,giftPath),gift);
    return batch.commit();
  };
  const claim=(credit)=>{
    const batch=writeBatch(recipient);
    batch.update(doc(recipient,giftPath),{status:'received',claimedAt:serverTimestamp()});
    batch.set(doc(recipient,balancePath),{publicId:original,balance:credit,
      lastClaimGiftId:id,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    return batch.commit();
  };
  try {
    await assertFails(setDoc(doc(sender,giftPath),gift));
    await assertFails(issue(amount-1));
    await assertSucceeds(issue(amount));
    await assertFails(issue(amount));
    assert.equal((await db.doc(walletPath).get()).data().balance,initial-amount);
    assert.equal((await db.doc(balancePath).get()).exists,false);
    const wallet=(await db.doc(walletPath).get()).data();
    await db.doc(walletPath).update({lastGiftId:'unrelated'});
    await assert.rejects(sync(),{code:'hadaya-admin-issue-debit'});
    await db.doc(walletPath).set(wallet);
    await db.doc(gatewayPath).update({active:false});
    await assert.rejects(sync(),{code:'hadaya-admin-issue-debit'});
    await db.doc(gatewayPath).set(gateway);
    const pending=await Promise.all([sync(),sync()]);
    assert.equal(pending.filter(r=>r.replayed).length,1);
    assert.equal((await read()).diamondGifts.find(g=>g.giftId===id).status,'pending');
    assert.equal((await getDocFromServer(doc(recipient,giftPath))).data().status,'pending');
    await assertFails(claim(amount+1));
    await assertSucceeds(claim(amount));
    await assertFails(claim(amount));
    assert.equal((await sync()).replayed,false);
    assert.equal((await sync()).replayed,true);
    assert.equal((await read()).diamondGifts.find(g=>g.giftId===id).status,'received');
    assert.equal((await db.doc(balancePath).get()).data().balance,amount);
    assert.equal((await db.doc(personalPath).get()).data().balance,initial);
    assert.equal((await db.doc(walletPath).get()).data().balance,initial-amount);
  } finally {
    await originalRules.cleanup();
    const restored=await initializeTestEnvironment({projectId,firestore:{rules}});
    await restored.cleanup();
  }
  const current=await assertSucceeds(getDocFromServer(doc(client(),view)));
  assert.equal(current.data().revision,3);
  assert.equal(current.data().diamondGifts.find(g=>g.giftId===id).status,'received');
  assert.equal((await db.collection(base+'/inventoryHistory').get()).size,3);
});

const friendAction=(action,expectedRevision,peerUid=other)=>
  mutateFriendCandidate({store,uid,peerUid,action,expectedRevision});
test('04/02 trusted demo removes and sends exactly once, protects source and unrelated rights',async()=>{
  const old=await seedFriendActionFixture();
  const removed=await friendAction('remove',1);
  assert.equal(removed.friends.length,0);
  assert.equal((await db.doc(friendGraphPath).get()).exists,false);
  await assert.rejects(friendAction('send',1),{code:'friends-revision-conflict'});
  const sent=await friendAction('send',2);
  assert.equal(sent.friends[0].status,'pending');
  assert.equal(sent.friends[0].requesterUid,uid);
  assert.deepEqual((await db.doc(friendGraphPath).get()).data(),sent.friends[0]);
  await assert.rejects(friendAction('accept',3),{code:'friends-not-pending-recipient'});
  await assert.rejects(friendAction('send',3),{code:'friends-existing-request-or-relation'});
  await assert.rejects(friendAction('remove',3),{code:'friends-not-accepted'});
  await assert.rejects(friendAction('send',3,uid),{code:'friends-candidate-input'});
  assert.deepEqual(sent.profile,old.profile);assert.deepEqual(sent.tasks,old.tasks);
  assert.deepEqual(sent.league,old.league);
  assert.deepEqual((await db.doc(acctSource).get()).data(),sent);
  assert.deepEqual((await db.doc(base+'/accountHistory/3').get()).data(),sent);
  await assertFails(setDoc(doc(client(),friendGraphPath),{...sent.friends[0],status:'accepted'}));
  await assertFails(setDoc(doc(client(),acctView),{...sent,revision:4}));
});
test('04/02 incoming response requires recipient, matching canonical relationship and exact revision',async()=>{
  for(const action of ['accept','reject']){
    await env.clearFirestore();
    await seedFriendActionFixture('incoming');
    const row=(await db.doc(friendGraphPath).get()).data();
    await db.doc(friendGraphPath).set({...row,status:'accepted'});
    await assert.rejects(friendAction(action,1),{code:'friends-canonical-projection-conflict'});
    await db.doc(friendGraphPath).set(row);
    await db.doc('deda_share_ids/'+peerId).update({ownerUid:uid});
    await assert.rejects(friendAction(action,1),{code:'friends-directory-owner-unproven'});
    await db.doc('deda_share_ids/'+peerId).update({ownerUid:other});
    const result=await friendAction(action,1);
    assert.equal(result.friends[0].status,action==='accept'?'accepted':'rejected');
    assert.deepEqual((await db.doc(friendGraphPath).get()).data(),result.friends[0]);
    await assert.rejects(friendAction(action,1),{code:'friends-revision-conflict'});
    await assert.rejects(friendAction(action,2),{code:'friends-not-pending-recipient'});
  }
});
test('04/02 bilateral synthetic lifecycle uses one owner UID, canonical row and monotonic history',async()=>{
  const old=await seedFriendActionFixture();
  const peer=(action,expectedRevision)=>mutateFriendCandidate({
    store,uid,peerUid:other,action,expectedRevision,simulatePeer:true});
  await friendAction('remove',1);
  const sent=await friendAction('send',2);
  assert.equal(sent.friends[0].recipientUid,other);
  await assert.rejects(friendAction('accept',3),{code:'friends-not-pending-recipient'});
  const rejected=await peer('reject',3);
  assert.equal(rejected.friends[0].status,'rejected');
  const incoming=await peer('send',4);
  assert.equal(incoming.friends[0].requesterUid,other);
  assert.equal(incoming.friends[0].recipientUid,uid);
  assert.equal(sent.friends[0].requestRevision,3);
  assert.equal(rejected.friends[0].requestRevision,3);
  assert.equal(incoming.friends[0].requestRevision,5);
  await assert.rejects(peer('accept',5),{code:'friends-not-pending-recipient'});
  const accepted=await friendAction('accept',5);
  assert.equal(accepted.friends[0].status,'accepted');
  assert.equal(accepted.friends[0].requestRevision,5);
  assert.deepEqual((await db.doc(friendGraphPath).get()).data(),accepted.friends[0]);
  const gone=await peer('remove',6);
  assert.equal(gone.friends.length,0);
  assert.equal((await db.doc(friendGraphPath).get()).exists,false);
  const competing=await Promise.allSettled([friendAction('send',7),peer('send',7)]);
  assert.equal(competing.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(competing.find(x=>x.status==='rejected').reason.code,'friends-revision-conflict');
  const next=competing.find(x=>x.status==='fulfilled').value;
  assert.equal(next.revision,8);
  assert.deepEqual((await db.doc(friendGraphPath).get()).data(),next.friends[0]);
  assert.deepEqual((await db.doc(acctView).get()).data(),next);
  assert.deepEqual((await db.doc(acctSource).get()).data(),next);
  assert.equal((await db.collection(base+'/accountHistory').get()).size,8);
  assert.deepEqual(next.profile,old.profile);
  assert.deepEqual(next.tasks,old.tasks);
  assert.deepEqual(next.league,old.league);
  assert.equal((await db.doc('users/'+other).get()).exists,false);
  assert.equal((await db.doc('deda_sessions/'+other).get()).exists,false);
  assert.equal((await db.doc('deda_lab_uid_authority/'+other+'/account/current').get()).exists,false);
  await assertFails(setDoc(doc(client(),friendGraphPath),{...next.friends[0],status:'accepted'}));
});
test('04/02 UI command boundary uses existing trusted worker and rejects forged peer or stale event',async()=>{
  await seedFriendActionFixture('incoming');
  const cmd={format:1,action:'accept',peerUid:other,peerPublicId:peerId,
    pairKey:[uid,other].sort().join('__'),expectedRevision:1,requestRevision:null};
  const run=command=>executeFriendCandidateCommand({store,uid,command});
  await assert.rejects(run({...cmd,simulatePeer:true}),{code:'ownership-schema'});
  await assert.rejects(run({...cmd,peerPublicId:original}),{code:'friends-command-invalid'});
  await assert.rejects(run({...cmd,requestRevision:1}),{code:'friends-command-stale-request'});
  const accepted=await run(cmd);
  assert.equal(accepted.friends[0].status,'accepted');
  await assert.rejects(run(cmd),{code:'friends-revision-conflict'});
  const removed=await run({...cmd,action:'remove',expectedRevision:2});
  assert.equal(removed.friends.length,0);
  const sent=await run({...cmd,action:'send',expectedRevision:3});
  assert.equal(sent.friends[0].status,'pending');
  assert.equal(sent.friends[0].requestRevision,4);
  await assert.rejects(run({...cmd,action:'reject',expectedRevision:4,requestRevision:4}),
    {code:'friends-not-pending-recipient'});
  await assertFails(setDoc(doc(client(),acctView),{...sent,revision:5}));
});
test('04/02 scoped Spark client candidate accepts only exact atomic friend transitions',async()=>{
  const initial=await seedFriendActionFixture('incoming');
  const p='deda_social_profiles/'+peerId;
  await db.doc(p).update({avatarStyle:1,frameStyle:0,backgroundStyle:0,level:1,badges:[]});
  const rules=generateFriendCandidateRules(readFileSync('firestore.rules','utf8'));
  const local=await initializeTestEnvironment({projectId,firestore:{rules}});
  try{
    const c=(id=uid,provider='password')=>local.authenticatedContext(id,{firebase:{sign_in_provider:provider}}).firestore();
    const owner=c();
    await assertSucceeds(getDocFromServer(doc(owner,p)));
    await assertFails(getDocFromServer(doc(c(other),p)));
    await assertFails(getDocs(collection(owner,'deda_social_profiles')));
    await assertFails(setDoc(doc(owner,p),{ownerUid:uid}));
    const commit=(client,next,omit='')=>{
      const batch=writeBatch(client);
      for(const path of [acctView,acctSource,base+'/accountHistory/'+next.revision])
        if(path!==omit)batch.set(doc(client,path),next);
      if(omit!==friendGraphPath){
        if(next.friends.length)batch.set(doc(client,friendGraphPath),next.friends[0]);
        else batch.delete(doc(client,friendGraphPath));
      }
      return batch.commit();
    };
    const accepted={...initial,revision:2,friends:[{...initial.friends[0],status:'accepted'}]};
    await assertFails(commit(owner,{...accepted,profile:{...initial.profile,displayName:'forged'}}));
    await assertFails(commit(owner,{...accepted,tasks:[]}));
    await assertFails(commit(owner,accepted,acctSource));
    await assertFails(commit(owner,accepted,friendGraphPath));
    await assertFails(commit(c(other),accepted));
    await assertFails(commit(c(uid,'anonymous'),accepted));
    await assertSucceeds(commit(owner,accepted));
    await assertFails(commit(owner,accepted));
    const removed={...accepted,revision:3,friends:[]};
    await assertSucceeds(commit(owner,removed));
    const pending={...removed,revision:4,friends:[{pairKey:[uid,other].sort().join('__'),
      members:[uid,other],requesterUid:uid,recipientUid:other,requesterPublicId:original,
      recipientPublicId:peerId,requesterName:initial.profile.displayName,
      recipientName:'Synthetic peer',status:'pending',requestRevision:4}]};
    await assertSucceeds(commit(owner,pending));
    await assertFails(commit(owner,{...pending,revision:5,friends:[{...pending.friends[0],status:'accepted'}]}));
    await assertFails(commit(owner,{...pending,revision:5,friends:[]}));
    assert.deepEqual((await assertSucceeds(getDocFromServer(doc(c(),acctView)))).data(),pending);
    assert.deepEqual((await db.doc(acctSource).get()).data(),pending);
    assert.equal((await db.doc('users/'+other).get()).exists,false);
    await assertFails(getDocFromServer(doc(owner,acctSource)));
  }finally{await local.cleanup();}
});
test('04/03 existing week fixture is complete, read-only and restricted to the same UID',async()=>{
  await seedFriendActionFixture();
  const peerTasks=[{claimKey:'2026-11-01|long_trip',dayId:'2026-11-01',
    taskId:'long_trip',completedMs:claimMs-10,claimedMs:claimMs-9}];
  const docs=await buildLeagueCandidate({store,uid,weekId,peerTasks});
  const path='deda_weekly_direct_weeks/'+weekId;
  assert.equal(docs[path].rows.length,2);
  assert.equal(docs[path+'/scores/'+original].weeklyXp,20);
  assert.equal(docs[path+'/scores/'+peerId].weeklyXp,20);
  assert.ok(docs[path+'/scores/'+peerId].updatedAt.toMillis()<docs[path+'/scores/'+original].updatedAt.toMillis());
  await assert.rejects(buildLeagueCandidate({store,uid,weekId,peerTasks:[peerTasks[0],peerTasks[0]]}),
    {code:'duplicate-ownership-source'});
  const empty=await buildLeagueCandidate({store,uid,weekId:'2026-11-07'});
  assert.deepEqual(empty['deda_weekly_direct_weeks/2026-11-07'].rows,[]);
  const batch=db.batch();for(const [p,d] of Object.entries(docs))batch.set(db.doc(p),d);
  batch.set(db.doc('deda_weekly_direct_prize_plans/'+weekId),{weekId,amounts:[250,200,150,100,100,100,100,100,100,100]});
  batch.set(db.doc('deda_weekly_direct_control/active'),{weekId,paused:false});
  await batch.commit();
  const local=await initializeTestEnvironment({projectId,firestore:{rules:generateLeagueCandidateRules(readFileSync('firestore.rules','utf8'))}});
  try{
    const c=(id=uid,provider='password')=>local.authenticatedContext(id,{firebase:{sign_in_provider:provider}}).firestore();
    const owner=c(), scores=d=>query(collection(d,path+'/scores'),limit(5001));
    assert.equal((await assertSucceeds(getDocs(scores(owner)))).size,2);
    await assertSucceeds(getDocFromServer(doc(owner,path)));
    await assertSucceeds(getDocFromServer(doc(owner,'deda_weekly_direct_prize_plans/'+weekId)));
    await assertSucceeds(getDocFromServer(doc(owner,'deda_weekly_direct_control/active')));
    await assertFails(getDocs(scores(c(other))));
    await assertFails(getDocs(scores(c(uid,'anonymous'))));
    await assertFails(getDocs(collection(owner,path+'/scores')));
    await assertFails(setDoc(doc(owner,path),{...docs[path],rows:[]}));
    await assertFails(setDoc(doc(owner,path+'/scores/'+original),{weeklyXp:1120}));
    await assertFails(setDoc(doc(owner,'deda_weekly_direct_prize_plans/'+weekId),{amounts:[1]}));
    await assertFails(setDoc(doc(owner,'deda_weekly_direct_control/active'),{paused:false}));
    await assertFails(setDoc(doc(owner,'deda_diamond_gifts/fake'),{amount:250}));
    await assertFails(getDocFromServer(doc(owner,acctSource)));
    assert.equal((await db.doc('users/'+other).get()).exists,false);
    assert.equal((await db.collection('deda_diamond_gifts').get()).size,0);
  }finally{await local.cleanup();}
});

test('04/03 original weekly award receipt maps once to UID inventory, without minting or crediting',async()=>{
  await seedFriendActionFixture();
  const inv=fixture();inv.diamondGifts=[admin()];await seed(inv);await apply();
  const docs=await buildLeagueCandidate({store,uid,weekId});
  const batch=db.batch();for(const [p,d] of Object.entries(docs))batch.set(db.doc(p),d);
  const amounts=[300,200,150,100,100,100,100,100,100,100];
  const planPath='deda_weekly_direct_prize_plans/'+weekId;
  const control='deda_weekly_direct_control/active';
  batch.set(db.doc(planPath),{weekId,amounts});
  batch.set(db.doc(control),{weekId,paused:false});
  await batch.commit();
  const sync=(atMs=ms+100)=>syncLeagueGiftCandidate({store,uid,weekId,atMs});
  await assert.rejects(sync(ms-1),{code:'league-gift-before-close'});
  assert.equal((await sync()).state,'awaiting-issuance');
  assert.equal((await read()).revision,1);
  const legacyId='deda-weekly-'+weekId+'-'+original.slice(1);
  const giftPath='deda_diamond_gifts/'+legacyId;
  const {Timestamp}=require('firebase-admin/firestore');
  const originalGift={giftId:legacyId,sourceType:'weekly_league',
    adminUid:'deda-weekly-league-system',adminName:'دوري DEDA',
    senderLabel:'إدارة DEDA',targetPublicId:original,targetName:'Synthetic QA',
    amount:300,reason:'جائزة الدوري',status:'pending',createdAt:Timestamp.fromMillis(ms)};
  await db.doc(giftPath).set({...originalGift,amount:250});
  await assert.rejects(sync(),{code:'league-gift-receipt-conflict'});
  await db.doc(giftPath).set(originalGift);
  await db.doc(control).set({weekId,paused:true});
  await assert.rejects(sync(),{code:'league-gift-control-held'});
  await db.doc(control).set({weekId,paused:false});
  const reviewPath='deda_weekly_direct_reviews/'+weekId+'/users/'+original;
  await db.doc(reviewPath).set({frozen:true});
  await assert.rejects(sync(),{code:'league-gift-existing-conflict'});
  await db.doc(reviewPath).delete();
  const extra='deda_weekly_direct_weeks/'+weekId+'/scores/@DEDA-EXTRA1';
  await db.doc(extra).set({weeklyXp:20});
  await assert.rejects(sync(),{code:'league-gift-ranking-conflict'});
  await db.doc(extra).delete();
  const outcomes=await Promise.all([sync(),sync()]);
  assert.deepEqual(outcomes.map(v=>v.state).sort(),['projected','replayed']);
  const pending=(await read()).diamondGifts.find(x=>x.sourceType==='weekly_league');
  assert.deepEqual(pending,{giftId:'deda-weekly-'+weekId+'-'+uid,uid,
    sourceType:'weekly_league',weekId,amount:300,status:'pending',createdMs:ms,receivedMs:null});
  assert.equal((await db.collection('deda_diamond_gifts').get()).size,1);
  assert.equal((await db.doc('deda_diamond_gift_balances/'+original).get()).exists,false);
  // Mirror the already-authorized original claim receipt, never credit again.
  await db.doc(giftPath).update({status:'received',claimedAt:Timestamp.fromMillis(ms+50)});
  await db.doc('deda_diamond_gift_balances/'+original).set({publicId:original,balance:300});
  assert.equal((await sync()).state,'projected');
  assert.equal((await sync()).state,'replayed');
  assert.equal((await read()).diamondGifts.find(x=>x.sourceType==='weekly_league').receivedMs,ms+50);
  assert.equal((await db.doc('deda_diamond_gift_balances/'+original).get()).data().balance,300);
  assert.equal((await db.collection(base+'/inventoryHistory').get()).size,3);
  assert.equal((await db.doc('users/'+other).get()).exists,false);
  assert.deepEqual((await db.doc(acctView).get()).data(),accountFixture());
});


test('04/03 actual original payout worker creates one demo gift, then projects same UID; repeat cannot mint twice',async()=>{
  await seedFriendActionFixture();
  const inv=fixture();inv.diamondGifts=[admin()];await seed(inv);await apply();
  const docs=await buildLeagueCandidate({store,uid,weekId});
  const batch=db.batch();for(const [p,d] of Object.entries(docs))batch.set(db.doc(p),d);
  const planPath='deda_weekly_direct_prize_plans/'+weekId;
  const control='deda_weekly_direct_control/active';
  await batch.commit();
  // Reuse checked-in rules and the existing secondary-admin / recipient
  // transaction shapes against the SAME isolated demo records. No Auth user
  // is enrolled; these are mocked rules contexts, not a second player UID.
  const originalRules=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync('original-firestore.rules','utf8')}});
  try {
  const gmUid='qa_manager_uid',staffUid='qa_staff_uid';
  await db.doc('admins/'+gmUid).set({role:'general_manager',active:true,status:'active'});
  await db.doc('admins/'+staffUid).set({role:'employee',active:true,status:'active'});
  const manager=originalRules.authenticatedContext(gmUid).firestore();
  const staff=originalRules.authenticatedContext(staffUid).firestore();
  const player=originalRules.authenticatedContext(uid,{firebase:{sign_in_provider:'password'}}).firestore();
  const reason='QA verified weekly plan and protected UID';
  const managerChange=async (actor,action,path,fields,publicId='')=>runTransaction(actor,async tx=>{
    const target=doc(actor,path);
    const prior=await tx.get(target);
    tx.set(target,{weekId,...fields,reason,updatedAt:serverTimestamp(),updatedBy:gmUid});
    if(action==='freeze'||action==='unfreeze')tx.set(doc(actor,'deda_weekly_direct_notices/'+weekId+'/users/'+original),{
      weekId,publicId:original,frozen:fields.frozen,notice:fields.notice,updatedAt:serverTimestamp(),updatedBy:gmUid});
    tx.set(doc(actor,'deda_weekly_direct_admin_events/qa_uid_'+action),{action,weekId,publicId,reason,createdAt:serverTimestamp(),createdBy:gmUid});
  });
  await assertFails(setDoc(doc(staff,control),{weekId,paused:true,reason,updatedAt:serverTimestamp(),updatedBy:staffUid}));
  await assertFails(setDoc(doc(player,control),{weekId,paused:true,reason,updatedAt:serverTimestamp(),updatedBy:uid}));
  await assertSucceeds(managerChange(manager,'pause',control,{paused:true}));
  await assertSucceeds(managerChange(manager,'prizes_increase',planPath,{amounts:[350,200,150,100,100,100,100,100,100,100]}));
  await assertFails(setDoc(doc(manager,planPath),{weekId,amounts:[250,200,150,100,100,100,100,100,100,100],reason,updatedAt:serverTimestamp(),updatedBy:gmUid}));
  const run=(atMs=ms+100)=>settleLeagueCandidate({store,uid,weekId,atMs});
  await assert.rejects(run(ms-1),{code:'league-settlement-window'});
  await assert.rejects(run(),{code:'league-gift-control-held'});
  assert.equal((await db.collection('deda_diamond_gifts').get()).size,0);
  const reviewPath='deda_weekly_direct_reviews/'+weekId+'/users/'+original;
  await assertSucceeds(managerChange(manager,'freeze',reviewPath,{publicId:original,frozen:true,notice:'QA weekly points held for review'},original));
  await assertSucceeds(managerChange(manager,'resume',control,{paused:false}));
  await assert.rejects(run(),{code:'league-settlement-single-proven-owner'});
  assert.equal((await db.collection('deda_diamond_gifts').get()).size,0);
  await assertSucceeds(managerChange(manager,'unfreeze',reviewPath,{publicId:original,frozen:false,notice:'QA weekly points review completed'},original));
  const route='deda_share_ids/'+original;
  const prior=(await db.doc(route).get()).data();
  await db.doc(route).set({...prior,ownerUid:other});
  await assert.rejects(run(),{code:'league-gift-directory-conflict'});
  await db.doc(route).set(prior);
  const proofPath='deda_weekly_direct_weeks/'+weekId;
  await db.doc(proofPath).update({accountRevision:99});
  await assert.rejects(run(),{code:'league-gift-ranking-conflict'});
  await db.doc(proofPath).set(docs[proofPath]);
  const result=await run();
  assert.equal(result.report.created,1);assert.equal(result.projection,'projected');
  assert.equal(result.view.diamondGifts.find(g=>g.sourceType==='weekly_league').amount,350);
  const replay=await run();
  assert.equal(replay.report.existing,1);assert.equal(replay.projection,'replayed');
  const gifts=await db.collection('deda_diamond_gifts').get();
  assert.equal(gifts.size,1);assert.equal(gifts.docs[0].data().status,'pending');
  assert.equal(gifts.docs[0].data().targetPublicId,original);
  assert.equal((await db.doc('deda_diamond_gift_balances/'+original).get()).exists,false);
  assert.equal((await db.collection(base+'/inventoryHistory').get()).size,2);
  assert.deepEqual((await db.doc(acctView).get()).data(),accountFixture());
  // The ORIGINAL recipient rule requires the original deterministic gift ID
  // and the paired credit, not the UID projection key. Verify the actual
  // client transaction instead of fabricating a received receipt via SDK.
  const giftPath=gifts.docs[0].ref.path;
  const balancePath='deda_diamond_gift_balances/'+original;
  const claim=(actor,amount=350)=>{
    const batch=writeBatch(actor);
    batch.update(doc(actor,giftPath),{status:'received',claimedAt:serverTimestamp()});
    batch.set(doc(actor,balancePath),{publicId:original,balance:amount,lastClaimGiftId:gifts.docs[0].id,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    return batch.commit();
  };
  await assertSucceeds(getDocFromServer(doc(player,giftPath)));
  await assertFails(getDocFromServer(doc(staff,giftPath)));
  await assertFails(claim(staff));
  await assertFails(claim(player,351));
  await assertSucceeds(claim(player));
  await assertFails(claim(player));
  const actual=(await db.doc(giftPath).get()).data();
  assert.equal(actual.status,'received');
  const sync=()=>syncLeagueGiftCandidate({store,uid,weekId,atMs:actual.claimedAt.toMillis()+1});
  assert.equal((await sync()).state,'projected');
  assert.equal((await sync()).state,'replayed');
  assert.equal((await read()).diamondGifts.find(g=>g.sourceType==='weekly_league').status,'received');
  assert.equal((await db.doc(balancePath).get()).data().balance,350);
  assert.equal((await db.collection('deda_diamond_gifts').get()).size,1);
  assert.equal((await db.collection(base+'/inventoryHistory').get()).size,3);
  assert.deepEqual((await db.doc(acctView).get()).data(),accountFixture());
  } finally {
    await originalRules.cleanup();
    const restored=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync('firestore.rules','utf8')}});
    await restored.cleanup();
  }
  const {settleWeek}=require('./deda_weekly_direct_prize_worker.cjs');
  await assert.rejects(settleWeek({projectId:'not-the-demo'},weekId,ms+100,
    {verifyDemoCandidate:async()=>{}}),/WEEKLY_CANDIDATE_GUARD_EMULATOR_ONLY/);
});

test('complete protected account projection retains actual relationships, task claims and week history under same UID',async()=>{
  await accountSeed(accountFixture());const a=await accountApply();
  assert.equal(a.view.friends[0].recipientUid,other);
  assert.equal(a.view.tasks[0].claimKey,claimKey);
  assert.equal(a.view.league[0].weeklyXp,20);
  assert.deepEqual((await db.doc(acctView).get()).data(),a.view);
  assert.equal((await accountApply()).replayed,true);
  assert.equal((await db.doc(base).get()).exists,false);
  // Candidate only: independent authenticated owner clients restore exact data.
  // This does NOT prove that these rules are published in the live lab.
  for(const c of [client(),client()]){
    assert.deepEqual((await assertSucceeds(getDocFromServer(doc(c,acctView)))).data(),a.view);
    await assertFails(getDocs(collection(c,base,'account')));
    await assertFails(getDocFromServer(doc(c,acctSource)));
    await assertFails(getDocFromServer(doc(c,base+'/accountHistory/1')));
    await assertFails(getDocFromServer(doc(c,'deda_lab_uid_authority/'+other+'/account/current')));
  }
  const unsigned=env.unauthenticatedContext().firestore();
  for(const c of [client(other),client(uid,'anonymous'),unsigned]){
    await assertFails(getDocFromServer(doc(c,acctView)));
  }
  for(const c of [client(),client(other),client(uid,'anonymous'),unsigned]){
    for(const path of [acctSource,acctView,base+'/accountHistory/1']){
      await assertFails(setDoc(doc(c,path),accountFixture()));
      await assertFails(deleteDoc(doc(c,path)));
    }
  }
});
test('missing/foreign/duplicate or unsupported account sources fail closed',async()=>{
  await assert.rejects(accountApply());
  for(const mutate of [v=>v.complete=false,v=>v.uid=other,v=>v.friends[0].members=[other,'alien-uid'],
    v=>v.tasks.push(v.tasks[0]),v=>v.tasks[0].dayId='2026-02-30',
    v=>v.league[0].weeklyXp=200,v=>v.league[0].claimedKeys=['unknown']]){
    const v=accountFixture();mutate(v);await accountSeed(v);await assert.rejects(accountApply());
    assert.equal((await db.doc(acctView).get()).exists,false);
  }
});
test('active premium ID requires matching accepted protected inventory grant',async()=>{
  const v=accountFixture();v.profile.activeId=identifier;v.profile.fixedColor='gold';
  await accountSeed(v);await assert.rejects(accountApply(),{code:'account-active-id-unproven'});
  const inv=fixture();await seed(inv);await apply();await assert.rejects(accountApply(),{code:'account-active-id-unproven'});
  inv.revision=2;inv.idGifts[0].acceptance={uid,identifier,group:'001',receivedMs:ms+1};
  await seed(inv);await apply();assert.equal((await accountApply()).view.profile.activeId,identifier);
});
test('task claim history and weekly history cannot regress or reassign original ID',async()=>{
  await accountSeed(accountFixture());await accountApply();
  for(const mutate of [v=>{v.tasks=[];v.league=[];},v=>v.league=[],
    v=>{v.tasks[0].claimedMs=null;v.league=[];},
    v=>{v.profile.originalId='@DEDA-OTHER1';v.profile.activeId=v.profile.originalId;v.friends=[];}]){
    const v=accountFixture(2);mutate(v);await accountSeed(v);await assert.rejects(accountApply());
    assert.equal((await db.doc(acctView).get()).data().revision,1);
  }
});

test('separate exact live account candidate only permits atomic fixed synthetic snapshot',async()=>{
  const {generateAccount}=require('./uid-spark-fixture-rules.cjs');
  const {buildAccount,build}=require('./uid-trusted-fixture.cjs');
  const {writeBatch}=require('firebase/firestore');
  const local=await initializeTestEnvironment({projectId,firestore:{rules:generateAccount(readFileSync('firestore.rules','utf8'))}});
  try{
    await local.clearFirestore();
    const owner=local.authenticatedContext(uid,{firebase:{sign_in_provider:'password'}}).firestore();
    const foreign=local.authenticatedContext(other,{firebase:{sign_in_provider:'password'}}).firestore();
    const docs=buildAccount();
    const save=(db,rows)=>{const batch=writeBatch(db);for(const [p,v] of Object.entries(rows))batch.set(doc(db,p),v);return batch.commit();};
    await assertFails(save(owner,{[acctView]:docs[acctView]}));
    const bad=structuredClone(docs);bad[acctView].league[0].weeklyXp=200;
    await assertFails(save(owner,bad));await assertFails(save(foreign,docs));
    await assertFails(save(owner,build()));
    await assertSucceeds(save(owner,docs));
    const second=local.authenticatedContext(uid,{firebase:{sign_in_provider:'password'}}).firestore();
    assert.deepEqual((await assertSucceeds(getDocFromServer(doc(second,acctView)))).data(),docs[acctView]);
    await assertFails(save(owner,docs));
    await assertFails(deleteDoc(doc(owner,acctView)));
    await assertFails(getDocFromServer(doc(owner,acctSource)));
    await assertFails(getDocFromServer(doc(owner,base+'/accountHistory/1')));
    await assertFails(getDocFromServer(doc(foreign,acctView)));
  }finally{await local.cleanup();}
});

test('exact account candidate changes only its three immutable blocks and preserves other namespaces',()=>{
  const {generateAccount}=require('./uid-spark-fixture-rules.cjs');
  const original=require('node:fs').readFileSync('firestore.rules','utf8');
  const rules=generateAccount(original);
  const block='      match /account/current {\n        allow get: if owner(uid);\n        allow list, create, update, delete: if false;\n      }';
  const start=original.indexOf(block);
  assert.ok(start>0);assert.equal(rules.slice(0,start),original.slice(0,start));
  const suffix=original.slice(start+block.length);
  assert.ok(rules.endsWith(suffix));
  const accountOnly=rules.slice(start,rules.length-suffix.length);
  assert.equal((accountOnly.match(/allow create: if owner\(uid\) && request.resource.data ==/g)||[]).length,3);
  assert.equal((accountOnly.match(/allow list, update, delete: if false;/g)||[]).length,3);
  assert.ok(!rules.includes('DEDA_STAGE03_SYNTHETIC_ONLY'));
  require('node:fs').writeFileSync('account-fixed-candidate.rules',rules);
});

 
// Legacy-shaped synthetic records only. No production read or wallet mutation
// by readWalletEvidence; the pinned lab UID is the only account key.
const walletGiftPath='deda_diamond_gift_balances/'+original;
const walletPersonalPath='deda_gm_personal_diamond_wallets/'+uid;
const walletAdminPath='admins/'+uid, walletAccessPath='admin_entry_access/'+uid;
const walletRoutePath='deda_share_ids/'+original;
async function seedWalletEvidence(){
  const {build,buildAccount}=require('./uid-trusted-fixture.cjs');
  const docs={...build(),...buildAccount()};
  // The fixture's earned balance is already net of its verified frame debit.
  for(const p of [base,view,acctView])await db.doc(p).set(docs[p]);
  const rows={
    ['users/'+uid]:{accountKey:uid,sharePersonalId:original},
    ['deda_sessions/'+uid]:{accountKey:uid,uid},
    [walletRoutePath]:{publicId:original,ownerUid:uid,active:true,kind:'personal'},
    [walletGiftPath]:{publicId:original,balance:70},
  };
  for(const [p,v] of Object.entries(rows))await db.doc(p).set(v);
  return rows;
}
const readWallet=()=>readWalletEvidence({store,uid});
async function seedWalletManager(){
  await db.doc(walletAdminPath).set({role:'general_manager',active:true,status:'active'});
  await db.doc(walletAccessPath).set({accountKey:uid,active:true,status:'active',
    accessType:'general_manager_gateway',allowedRole:'general_manager'});
  await db.doc(walletPersonalPath).set({accountKey:uid,balance:1000000});
}
test('04/01 wallet reads residuals from original-shaped records, not gift receipts or admin gifting pool',async()=>{
  await seedWalletEvidence();
  const oldProgress=(await db.doc(base).get()).data(),oldInventory=await read();
  const result=await readWallet();
  assert.deepEqual(result,{format:1,uid,complete:true,sourceKind:'synthetic-lab-wallet-v1',
    progressVersion:4,inventoryRevision:1,accountRevision:1,originalId:original,
    giftResidual:70,managerPersonal:0,hasManagerPersonal:false});
  assert.equal(oldProgress.balances.earnedDiamonds+result.giftResidual,270);
  await db.doc(walletGiftPath).update({balance:0});
  assert.equal((await readWallet()).giftResidual,0);
  await seedWalletManager();
  const manager=await readWallet();
  assert.equal(manager.hasManagerPersonal,true);assert.equal(manager.managerPersonal,1000000);
  assert.equal(oldProgress.balances.earnedDiamonds+manager.giftResidual+manager.managerPersonal,1000200);
  assert.deepEqual((await db.doc(base).get()).data(),oldProgress);
  assert.deepEqual(await read(),oldInventory);
  assert.equal((await db.doc(walletPersonalPath).get()).data().balance,1000000);
  assert.equal((await db.doc(walletGiftPath).get()).data().balance,0);
});
test('04/01 missing gift, wrong route, foreign UID and inconsistent manager proof fail closed',async()=>{
  await seedWalletEvidence();
  await db.doc(walletGiftPath).delete();
  await assert.rejects(readWallet(),{code:'wallet-gift-source-unproven'});
  await db.doc(walletGiftPath).set({publicId:original,balance:70,ownerUid:other});
  await assert.rejects(readWallet(),{code:'wallet-gift-source-unproven'});
  await db.doc(walletGiftPath).set({publicId:original,balance:70});
  await db.doc(walletRoutePath).update({ownerUid:other});
  await assert.rejects(readWallet(),{code:'wallet-owner-unproven'});
  await db.doc(walletRoutePath).update({ownerUid:uid});
  await assert.rejects(readWalletEvidence({store,uid:other}),{code:'invalid-account'});
  await db.doc(walletPersonalPath).set({accountKey:uid,balance:1000000});
  await assert.rejects(readWallet(),{code:'wallet-role-unproven'});
  await seedWalletManager();
  await db.doc(walletPersonalPath).delete();
  await assert.rejects(readWallet(),{code:'wallet-manager-source-unproven'});
  await db.doc(walletPersonalPath).set({accountKey:uid,balance:9007199254740990});
  await assert.rejects(readWallet(),{code:'wallet-overflow'});
  await db.doc(walletPersonalPath).set({accountKey:other,balance:1});
  await assert.rejects(readWallet(),{code:'wallet-manager-source-unproven'});
  await assert.rejects(readWalletEvidence({store:{db:{projectId:'not-demo'}},uid}),{code:'wallet-emulator-only'});
});

 
test('04/01 static wallet projection read by same UID only, all client writes denied',async()=>{
  await seedWalletEvidence();
  const proof=await readWallet();
  const wallet=base+'/wallet/current';
  const originalRules=readFileSync('firestore.rules','utf8');
  const anchor='      match /account/current {';
  assert.equal(originalRules.split(anchor).length,2);
  // Temporary emulator rules only. Never export, generate a live candidate
  // from this test, or grant writes to the client.
  const candidate=generateWalletRead(originalRules);
  const local=await initializeTestEnvironment({projectId,firestore:{rules:candidate}});
  try{
    const c=(id=uid,provider='password')=>local.authenticatedContext(id,{firebase:{sign_in_provider:provider}}).firestore();
    await local.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),wallet),proof));
    for(const owner of [c(),c()]){
      assert.deepEqual((await assertSucceeds(getDocFromServer(doc(owner,wallet)))).data(),proof);
      await assertFails(setDoc(doc(owner,wallet),{...proof,giftResidual:99999}));
      await assertFails(deleteDoc(doc(owner,wallet)));
      await assertFails(getDocs(collection(owner,base,'wallet')));
      await assertFails(setDoc(doc(owner,base+'/wallet/other'),proof));
      await assertFails(getDocFromServer(doc(owner,walletGiftPath)));
      // The direct reader needs to distinguish an absent personal wallet
      // from a real manager wallet to avoid substituting a local balance.
      assert.equal((await assertSucceeds(getDocFromServer(doc(owner,walletPersonalPath)))).exists(),false);
    }
    await assertFails(getDocFromServer(doc(c(other),walletPersonalPath)));
    await db.doc(walletPersonalPath).set({accountKey:uid,balance:1000000});
    await assertFails(getDocFromServer(doc(c(),walletPersonalPath)));
    await db.doc(walletPersonalPath).delete();
    for(const denied of [c(other),c(uid,'anonymous'),local.unauthenticatedContext().firestore()]){
      await assertFails(getDocFromServer(doc(denied,wallet)));
      await assertFails(setDoc(doc(denied,wallet),proof));
    }
    assert.deepEqual((await db.doc(wallet).get()).data(),proof);
    await db.doc('deda_sessions/'+uid).update({accountKey:other});
    await assertFails(getDocFromServer(doc(c(),wallet)));
    await db.doc('deda_sessions/'+uid).update({accountKey:uid});
    await db.doc('users/'+uid).update({sharePersonalId:'@DEDA-QA9999'});
    await assertFails(getDocFromServer(doc(c(),wallet)));
    await db.doc('users/'+uid).update({sharePersonalId:original});
    await db.doc(walletGiftPath).update({balance:20});
    await assertFails(getDocFromServer(doc(c(),wallet)));
    const fresh=await readWallet();
    assert.equal(fresh.giftResidual,20);
    await local.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),wallet),fresh));
    assert.deepEqual((await assertSucceeds(getDocFromServer(doc(c(),wallet)))).data(),fresh);
    await db.doc(acctView).update({revision:2});
    await assertFails(getDocFromServer(doc(c(),wallet)));
    await db.doc(acctView).update({revision:1});
    await seedWalletManager();
    await assertFails(getDocFromServer(doc(c(),wallet)));
    const manager=await readWallet();
    await local.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),wallet),manager));
    assert.deepEqual((await assertSucceeds(getDocFromServer(doc(c(),wallet)))).data(),manager);
    await db.doc(walletPersonalPath).update({balance:50});
    await assertFails(getDocFromServer(doc(c(),wallet)));
    // No publication or live writer: remove only the test fixture.
    await local.withSecurityRulesDisabled(ctx=>deleteDoc(doc(ctx.firestore(),wallet)));
  }finally{await local.cleanup();}
});


test('04/01 trusted wallet refresh writes only derived projection and is idempotent',async()=>{
  await seedWalletEvidence();
  const wallet=base+'/wallet/current', before=(await db.doc(base).get()).data();
  const first=await refreshWallet({store,uid});
  assert.equal(first.replayed,false);assert.equal(first.view.giftResidual,70);
  assert.equal((await refreshWallet({store,uid})).replayed,true);
  await db.doc(walletGiftPath).update({balance:15});
  const second=await refreshWallet({store,uid});
  assert.equal(second.view.giftResidual,15);
  assert.deepEqual((await db.doc(wallet).get()).data(),second.view);
  await db.doc(walletGiftPath).delete();
  await assert.rejects(refreshWallet({store,uid}),{code:'wallet-gift-source-unproven'});
  assert.deepEqual((await db.doc(wallet).get()).data(),second.view);
  assert.deepEqual((await db.doc(base).get()).data(),before);
  await assertFails(setDoc(doc(client(),wallet),{...second.view,giftResidual:1000000}));
});
test('04/01 use received ID atomically in existing account and public directory; return original; retain ownership',async()=>{
  await seedWalletEvidence();
  const {buildAccount}=require('./uid-trusted-fixture.cjs');
  for(const [path,row] of Object.entries(buildAccount()))await db.doc(path).set(row);
  const inv={...require('./uid-trusted-fixture.cjs').build()[view],idGifts:[]};
  await seed(inv);
  await db.doc(view).set(inv);
  await db.doc(base+'/inventoryHistory/1').set(inv);
  const active='deda_stage71_active_identifier/'+original,pub='deda_public_active_aliases/'+original;
  const aliasPath='deda_public_alias_routes/'+identifier;
  const registry='deda_stage71_granted_registry/'+identifier;
  const catalog='deda_stage71_admin_catalog/'+identifier;
  const receipt='deda_stage74_id_gift_receipts/'+identifier;
  await db.doc(active).set({originalId:original,activeId:original,updatedAt:FieldValue.serverTimestamp()});
  await db.doc(pub).set({originalId:original,activeId:original,baseColor:null,updatedAt:FieldValue.serverTimestamp()});
  const use=(id,rev)=>activateOwnedId({store,uid,identifier:id,expectedRevision:rev});
  const sync=()=>syncHadayaReceiptCandidate({store,uid,kind:'identifier',id:identifier});
  await assert.rejects(use(identifier,1),{code:'active-id-ownership-unproven'});
  const originalGrant={identifier,recipientOriginalId:original,group:'001',baseColor:'gold',
    kind:'gifted',grantedByUid:uid,grantedAt:Timestamp.fromMillis(ms)};
  await db.doc(registry).set(originalGrant);
  await assert.rejects(sync(),{code:'hadaya-identifier-original-grant'});
  const catalogProof={identifier,recipientOriginalId:original,group:'001',baseColor:'gold',
    status:'gifted',grantedAt:Timestamp.fromMillis(ms)};
  await db.doc(catalog).set({...catalogProof,recipientOriginalId:peerId});
  await assert.rejects(sync(),{code:'hadaya-identifier-original-grant'});
  await db.doc(catalog).set(catalogProof);
  assert.equal((await sync()).replayed,false);
  assert.equal((await sync()).replayed,true);
  assert.equal((await getDocFromServer(doc(client(),view))).data().idGifts[0].acceptance,null);
  await assert.rejects(use(identifier,1),{code:'active-id-ownership-unproven'});
  await db.doc(receipt).set({identifier,originalId:original,group:'001',receivedAt:Timestamp.fromMillis(ms+1)});
  assert.equal((await sync()).view.idGifts[0].acceptance.receivedMs,ms+1);
  await db.doc(aliasPath).set({aliasId:identifier,originalId:peerId,baseColor:'gold'});
  await assert.rejects(use(identifier,1),{code:'active-id-ownership-unproven'});
  await db.doc(aliasPath).delete();
  const old=(await db.doc(acctView).get()).data(),before=(await db.doc(base).get()).data();
  const owned=await read();
  const switched=await use(identifier,1);
  assert.equal(switched.view.profile.activeId,identifier);
  assert.equal(switched.view.profile.fixedColor,'gold');
  assert.deepEqual(switched.view,{...old,revision:2,profile:{...old.profile,activeId:identifier,fixedColor:'gold'}});
  for(const p of [acctSource,acctView,base+'/accountHistory/2'])
    assert.deepEqual((await db.doc(p).get()).data(),switched.view);
  assert.equal((await db.doc(active).get()).data().activeId,identifier);
  assert.equal((await db.doc(pub).get()).data().activeId,identifier);
  assert.equal((await db.doc(aliasPath).get()).data().originalId,original);
  await assert.rejects(use(original,1),{code:'active-id-revision-conflict'});
  assert.equal((await use(identifier,2)).replayed,true);
  const returned=await use(original,2);
  assert.equal(returned.view.profile.activeId,original);
  assert.equal(returned.view.profile.fixedColor,null);
  assert.equal((await db.doc(pub).get()).data().activeId,original);
  assert.equal((await db.doc(aliasPath).get()).data().originalId,original);
  assert.deepEqual(await read(),owned);
  assert.deepEqual((await db.doc(base).get()).data(),before);
  await assertFails(setDoc(doc(client(),acctView),{...returned.view,revision:4}));
});
test('04/01 original five point stages use one ledger, reserve/return once and terminal spend stays spent',async()=>{
  const core=require('./reconcile-core.cjs');
  const {reconcileLabReceipt}=require('./reconcile-store.cjs');
  const {build}=require('./uid-trusted-fixture.cjs');
  const docs=build();
  await db.doc(base).set(docs[base]);
  const operate=(threshold,action)=>pointTier({store,uid,threshold,action});
  await assert.rejects(operate(5000,'reserve'),{code:'insufficient-points'});
  await assert.rejects(operate(5000,'claim'),{code:'point-tier-not-reserved'});
  // The existing trusted receipt worker supplies synthetic earned points.
  const receiptId='stage04_synthetic_points_0001';
  const award=core.parseReceipt({format:1,accountKey:uid,source:'task-claim-v1',
    sourceId:'stage04-synthetic-earned-points',kind:'award',
    delta:{points:25000,coins:0,xp:0,earnedDiamonds:0}},uid,'lab-uid');
  await db.doc(base+'/receipts/'+receiptId).set(award);
  await reconcileLabReceipt({store,accountKey:uid,receiptId});
  const before=(await db.doc(base).get()).data();
  await assert.rejects(operate(10000,'reserve'),{code:'point-tier-previous-unclaimed'});
  for(const threshold of [5000,10000,15000,20000,25000]){
    const initial=(await db.doc(base).get()).data();
    const reserved=await Promise.all([operate(threshold,'reserve'),operate(threshold,'reserve')]);
    assert.equal(reserved.filter(x=>x.replayed).length,1);
    assert.equal(reserved[0].state.balances.points,initial.balances.points-threshold);
    if(threshold===25000){
      await assert.rejects(operate(threshold,'claim'),{code:'point-tier-ineligible'});
    }else{
      const claimed=await Promise.all([operate(threshold,'claim'),operate(threshold,'claim')]);
      assert.equal(claimed.filter(x=>x.replayed).length,1);
      assert.equal(claimed[0].state.balances.points,initial.balances.points+threshold/100);
    }
  }
  const final=(await db.doc(base).get()).data();
  assert.equal(final.balances.points,before.balances.points+500-25000);
  for(const unit of ['coins','xp','earnedDiamonds'])assert.equal(final.balances[unit],before.balances[unit]);
  assert.equal((await operate(5000,'claim')).state.balances.points,final.balances.points);
  assert.equal((await db.collection(base+'/events').get()).size,10);
  await assertFails(setDoc(doc(client(),base),{...final,balances:{...final.balances,points:999999}}));
});

 
// 04/04 original checkout readback uses the existing protected inventory,
// canonical route and wallet. All legacy-shaped records below are synthetic.
async function seedStoreReadback(){
  await seedWalletEvidence();
  const {build}=require('./uid-trusted-fixture.cjs');
  const docs=build();
  for(const p of [source,base+'/inventoryHistory/1'])await db.doc(p).set(docs[p]);
  const old=await read();
  const {Timestamp}=require('firebase-admin/firestore');
  async function pair(frameId,createdMs){
    const createdAt=Timestamp.fromMillis(createdMs);
    await db.doc('deda_lab_frame_receipts/'+original+'/frames/'+frameId).set(
      {publicId:original,frameId,kind:'lab_frame',cost:1000,createdAt});
    await db.doc('deda_lab_owned_frames/'+original+'/frames/'+frameId).set(
      {publicId:original,frameId,receiptId:original+'_'+frameId,createdAt});
  }
  await pair(old.frames[0].frameId,old.frames[0].receipt.createdMs);
  return {old,pair};
}
const syncStore=()=>syncStoreFrameReceipts({store,uid});
test('04/04 completed original checkout reflects ownership once across two sessions, never debits again',async()=>{
  const {old,pair}=await seedStoreReadback();
  assert.equal((await syncStore()).replayed,true);
  const beforeProgress=(await db.doc(base).get()).data();
  const beforeWallet=(await db.doc(walletGiftPath).get()).data();
  const beforeAccount=(await db.doc(acctView).get()).data();
  await pair('FRAME_05',old.frames[0].receipt.createdMs+1000);
  const outcomes=await Promise.all([syncStore(),syncStore()]);
  assert.equal(outcomes.filter(x=>!x.replayed).length,1);
  const result=await read();
  assert.equal(result.revision,2);
  assert.deepEqual(result.frames.map(x=>x.frameId),['FRAME_03','FRAME_05']);
  assert.deepEqual(result.idGifts,old.idGifts);
  assert.deepEqual(result.diamondGifts,old.diamondGifts);
  assert.deepEqual((await db.doc(source).get()).data(),result);
  assert.deepEqual((await db.doc(base+'/inventoryHistory/2').get()).data(),result);
  assert.deepEqual((await db.doc(base).get()).data(),beforeProgress);
  assert.deepEqual((await db.doc(walletGiftPath).get()).data(),beforeWallet);
  assert.deepEqual((await db.doc(acctView).get()).data(),beforeAccount);
  assert.deepEqual((await getDocFromServer(doc(client(),view))).data(),result);
  await assertFails(setDoc(doc(client(),view),{...result,revision:3}));
});
test('04/04 rejects partial, forged, missing historical receipt and wrong canonical route',async()=>{
  const {old,pair}=await seedStoreReadback();
  await pair('FRAME_05',old.frames[0].receipt.createdMs+1000);
  const path='deda_lab_owned_frames/'+original+'/frames/FRAME_05';
  const owned=(await db.doc(path).get()).data();
  await db.doc(path).delete();
  await assert.rejects(syncStore(),{code:'store-frame-pair-incomplete'});
  await db.doc(path).set({...owned,receiptId:'foreign_FRAME_05'});
  await assert.rejects(syncStore(),{code:'store-frame-proof-mismatch'});
  await db.doc(path).set(owned);
  await db.doc(walletRoutePath).update({ownerUid:'foreign'});
  await assert.rejects(syncStore(),{code:'wallet-owner-unproven'});
  await db.doc(walletRoutePath).update({ownerUid:uid});
  await db.doc('deda_lab_frame_receipts/'+original+'/frames/FRAME_03').delete();
  await db.doc('deda_lab_owned_frames/'+original+'/frames/FRAME_03').delete();
  await assert.rejects(syncStore(),{code:'ownership-history-regression'});
  assert.deepEqual(await read(),old);
  assert.equal((await db.doc(base+'/inventoryHistory/2').get()).exists,false);
});

const nativeStorePath='deda_native_account_cosmetics/'+original;
const purchaseStore=(frameId='FRAME_05')=>purchaseStoreFrameCandidate({store,uid,frameId});
async function seedStorePurchase(){
  const {old}=await seedStoreReadback();
  await db.doc(nativeStorePath).set({originalId:original,ownedFrames:old.frames.map(f=>f.frameId),pendingFrames:[]});
  return old;
}
test('04/04 trusted demo purchase uses existing earned and gift residual exactly once, atomic with all ownership proof',async()=>{
  const old=await seedStorePurchase();
  await db.doc(walletGiftPath).update({balance:900});
  const oldProgress=(await db.doc(base).get()).data(),oldAccount=(await db.doc(acctView).get()).data();
  const outcomes=await Promise.all([purchaseStore(),purchaseStore()]);
  assert.equal(outcomes.filter(x=>!x.replayed).length,1);
  const paid=outcomes.find(x=>!x.replayed);
  assert.deepEqual(paid.payment,{earnedDiamonds:200,giftedDiamonds:800,managerDiamonds:0});
  assert.deepEqual(paid.state.balances,{...oldProgress.balances,earnedDiamonds:0});
  assert.equal((await db.doc(walletGiftPath).get()).data().balance,100);
  assert.deepEqual((await db.doc(acctView).get()).data(),oldAccount);
  const inv=await read();
  assert.equal(inv.revision,2);assert.deepEqual(inv.idGifts,old.idGifts);assert.deepEqual(inv.diamondGifts,old.diamondGifts);
  assert.deepEqual(inv.frames.map(x=>x.frameId),['FRAME_03','FRAME_05']);
  assert.deepEqual((await db.doc(source).get()).data(),inv);
  assert.deepEqual((await db.doc(base+'/inventoryHistory/2').get()).data(),inv);
  assert.equal((await syncStore()).replayed,true);
  assert.equal((await purchaseStore()).replayed,true);
  assert.equal((await readWallet()).giftResidual,100);
  assert.deepEqual((await db.doc(base+'/wallet/current').get()).data(),await readWallet());
  await assertFails(setDoc(doc(client(),base),oldProgress));
  await assertFails(setDoc(doc(client(),view),{...inv,revision:3}));
  await assertFails(setDoc(doc(client(),base+'/framePurchases/FRAME_06'),{cost:0}));
});
test('04/04 manager demo payment uses personal residual only, not earned, gift or admin pool',async()=>{
  await seedStorePurchase();await seedWalletManager();
  const oldState=(await db.doc(base).get()).data();
  const r=await purchaseStore();
  assert.deepEqual(r.payment,{earnedDiamonds:0,giftedDiamonds:0,managerDiamonds:1000});
  assert.equal((await db.doc(walletPersonalPath).get()).data().balance,999000);
  assert.equal((await db.doc(walletGiftPath).get()).data().balance,70);
  assert.deepEqual((await db.doc(base).get()).data(),oldState);
  assert.equal((await purchaseStore()).replayed,true);
});
test('04/04 insufficient funds, old native-only ownership, pending purchase, partial pair and foreign route fail closed',async()=>{
  const old=await seedStorePurchase();
  await assert.rejects(purchaseStore(),{code:'store-insufficient-diamonds'});
  await db.doc(walletGiftPath).update({balance:1000});
  await db.doc(nativeStorePath).update({ownedFrames:['FRAME_03','FRAME_05']});
  await assert.rejects(purchaseStore(),{code:'store-purchase-proof-conflict'});
  await db.doc(nativeStorePath).update({ownedFrames:['FRAME_03'],pendingFrames:['FRAME_05']});
  await assert.rejects(purchaseStore(),{code:'store-native-proof-held'});
  await db.doc(nativeStorePath).update({pendingFrames:[]});
  await db.doc('deda_lab_frame_receipts/'+original+'/frames/FRAME_05').set({publicId:original});
  await assert.rejects(purchaseStore(),{code:'store-frame-pair-incomplete'});
  await db.doc('deda_lab_frame_receipts/'+original+'/frames/FRAME_05').delete();
  await db.doc(walletRoutePath).update({ownerUid:'foreign'});
  await assert.rejects(purchaseStore(),{code:'wallet-owner-unproven'});
  assert.deepEqual(await read(),old);
  assert.equal((await db.doc(walletGiftPath).get()).data().balance,1000);
  assert.equal((await db.doc(base+'/framePurchases/FRAME_05').get()).exists,false);
  assert.equal((await db.doc(base+'/inventoryHistory/2').get()).exists,false);
  await assert.rejects(purchaseStore('FRAME_01'),{code:'store-frame-invalid'});
});


// Spark feasibility proof only. Reuse the already tested checkout to derive
// exact before/after documents for the synthetic fixture. No rule is written
// to a deployable file and no production or live laboratory is contacted.
// The ring requires every changed document to observe the next exact write.
// The purchase audit must not exist yet; its own rule verifies owner routing
// and role. No wildcard owner write or caller-controlled amount is allowed.
function storeExactRuleValue(v){
  if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
  if(typeof v==='number'&&Number.isSafeInteger(v))return String(v);
  if(v&&typeof v.toMillis==='function'){
    const ms=v.toMillis();
    if(!Number.isSafeInteger(ms))throw Error('store-fixture-timestamp');
    return 'timestamp.value('+ms+')';
  }
  if(Array.isArray(v))return '['+v.map(storeExactRuleValue).join(',')+']';
  if(v&&typeof v==='object')return '{'+Object.entries(v).map(([k,x])=>JSON.stringify(k)+':'+storeExactRuleValue(x)).join(',')+'}';
  throw Error('store-fixture-rule-value');
}
function storeExactClientValue(v){
  if(v&&typeof v.toMillis==='function')return require('firebase/firestore').Timestamp.fromMillis(v.toMillis());
  if(Array.isArray(v))return v.map(storeExactClientValue);
  if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,storeExactClientValue(x)]));
  return v;
}
async function exactStoreRules(originalRules,rows,frameId,manager,{protectedPlan=false,direct=false}={}){
  assert.ok(!(protectedPlan&&direct));
  const tail='    match /{document=**} { allow read, write: if false; }';
  assert.equal(originalRules.split(tail).length,2);
  const audit=base+'/framePurchases/'+frameId;
  assert.ok(rows.some(r=>r.p===audit&&r.before===null));
  const fp=p=>'/databases/$(database)/documents/'+p;
  const check=async p=>{
    const snap=await db.doc(p).get();
    return snap.exists?'get('+fp(p)+').data == '+storeExactRuleValue(snap.data()):'!exists('+fp(p)+')';
  };
  const guard=[];
  for(const p of ['users/'+uid,'deda_sessions/'+uid,walletRoutePath,walletAdminPath,walletAccessPath]){
    guard.push(await check(p));
  }
  if(!manager)guard.push(await check(walletPersonalPath));
  // The exact plan also depends on read-only authority rows. A client may
  // bypass Dart's revision checks, so bind these dependencies at the audit
  // rule. Rows already written have their own exact resource.data guard.
  guard.push(await check(acctView));
  for(const p of [base,walletGiftPath]){
    if(!rows.some(row=>row.p===p))guard.push(await check(p));
  }
  // Candidate only: keep the approved path topology and read-only
  // dependencies fixed, but read the values from the trusted plan document.
  // This avoids recompiling rules merely because the spend amount's source
  // balance changed. It does NOT grant a client any plan issuance authority.
  const planPath=base+'/storeCheckoutPlans/'+frameId;
  const planExpr='get('+fp(planPath)+').data';
  const planRow=i=>planExpr+'.rows['+i+']';
  // Direct-rule feasibility: no plan document read or client-issued approval.
  // Deliberately restricted to the existing synthetic account, revision and
  // mixed/manager write topology. Other fields are exact fixture invariants.
  const read=p=>'get('+fp(p)+').data';
  const earned=read(base)+'.balances.earnedDiamonds';
  const gifted=read(walletGiftPath)+'.balance';
  const personal=read(walletPersonalPath)+'.balance';
  const spendsEarned=rows.some(r=>r.p===base),spendsGift=rows.some(r=>r.p===walletGiftPath);
  const e=manager||!spendsEarned?'0':spendsGift?earned:'1000',
    g=manager||!spendsGift?'0':spendsEarned?'(1000 - '+earned+')':'1000',
    m=manager?'1000':'0';
  const created=rows.find(r=>r.p===audit).after.createdMs;
  const directValue=(row,side,clock)=>{
    const before=side==='before', root=row[side];
    function walk(v,keys=[]){
      const k=keys.join('.'),last=keys.at(-1);
      if(row.p===base&&k==='balances.earnedDiamonds')return before?earned:'('+earned+' - '+e+')';
      if(row.p===walletGiftPath&&k==='balance')return before?gifted:'('+gifted+' - '+g+')';
      if(row.p===walletPersonalPath&&k==='balance')return before?personal:'('+personal+' - '+m+')';
      if(row.p===base+'/wallet/current'){
        if(k==='giftResidual'&&!manager)return before?gifted:'('+gifted+' - '+g+')';
        if(k==='managerPersonal'&&manager)return before?personal:'('+personal+' - '+m+')';
      }
      if(!before){
        if(row.p===audit&&k==='payment.earnedDiamonds')return e;
        if(row.p===audit&&k==='payment.giftedDiamonds')return g;
        if(row.p===audit&&k==='payment.managerDiamonds')return m;
        if((row.p.startsWith(base+'/receipts/')||row.p.startsWith(base+'/events/'))&&
          (k==='delta.earnedDiamonds'||k==='receipt.delta.earnedDiamonds'))return '(0 - '+e+')';
        if(row.p.startsWith(base+'/events/')&&k==='afterBalances.earnedDiamonds')return '('+earned+' - '+e+')';
        if(last==='createdMs'&&v===created)return clock;
        if((last==='createdAt'||last==='updatedAt')&&v&&typeof v.toMillis==='function'&&v.toMillis()===created)
          return 'timestamp.value('+clock+')';
      }
      if(Array.isArray(v))return '['+v.map((x,i)=>walk(x,[...keys,String(i)])).join(',')+']';
      if(v&&typeof v==='object'&&typeof v.toMillis!=='function')
        return '{'+Object.entries(v).map(([key,x])=>JSON.stringify(key)+':'+walk(x,[...keys,key])).join(',')+'}';
      return storeExactRuleValue(v);
    }
    return walk(root);
  };
  const blocks=rows.map((row,i)=>{
    assert.match(row.p,/^[A-Za-z0-9_@/-]+$/);
    const nextIndex=(i+1)%rows.length,next=rows[nextIndex];
    const clock=row.p===audit?'request.resource.data.createdMs':'getAfter('+fp(audit)+').data.createdMs';
    const value=(r,index,side)=>direct?directValue(r,side,clock):
      protectedPlan?planRow(index)+'.'+side:storeExactRuleValue(r[side]);
    const conditions=['owner('+JSON.stringify(uid)+')',
      'request.resource.data == '+value(row,i,'after'),
      'getAfter('+fp(next.p)+').data == '+value(next,nextIndex,'after')];
    if(protectedPlan){
      conditions.push(planRow(i)+'.p == '+JSON.stringify(row.p));
      if(row.before===null)conditions.push(planRow(i)+'.before == null');
    }
    if(row.before!==null)conditions.push('resource.data == '+value(row,i,'before'));
    if(row.p===audit){
      if(protectedPlan)conditions.push(planExpr+'.uid == '+JSON.stringify(uid),
        planExpr+'.originalId == '+JSON.stringify(original),
        planExpr+'.frameId == '+JSON.stringify(frameId),
        planExpr+'.cost == 1000',planExpr+'.format == 1',
        planExpr+'.rows.size() == '+rows.length);
      if(direct){
        conditions.push(clock+' is int',clock+' > 0',
          'timestamp.value('+clock+') <= request.time + duration.value(5, "s")',
          'timestamp.value('+clock+') >= request.time - duration.value(5, "m")');
        if(manager)conditions.push(personal+' is int',personal+' >= 1000',personal+' <= 9007199254740990');
        else {
          conditions.push(earned+' is int',gifted+' is int',
            gifted+' >= '+g,earned+' >= '+e,gifted+' <= 9007199254740990 - '+earned);
          if(spendsEarned&&spendsGift)conditions.push(earned+' > 0',earned+' < 1000');
          else if(spendsEarned)conditions.push(earned+' >= 1000');
          else conditions.push(earned+' == 0');
        }
      }
      conditions.push(...guard);
    }
    else conditions.push('!exists('+fp(audit)+')');
    return '    match /'+row.p+' {\n      allow '+(row.before===null?'create':'update')+
      ': if '+conditions.join(' &&\n        ')+';\n    }';
  });
  return originalRules.replace(tail,()=>blocks.join('\n')+'\n'+
    (direct?[walletGiftPath,nativeStorePath,...(manager?[walletPersonalPath]:[])].map(p=>
      '    match /'+p+' { allow get: if owner('+JSON.stringify(uid)+'); }\n').join(''):
      '    match /'+base+'/storeCheckoutPlans/'+frameId+' { allow get: if owner('+JSON.stringify(uid)+'); }\n')+
    '    match /'+base+'/wallet/current { allow get: if owner('+JSON.stringify(uid)+'); }\n'+tail);
}
test('04/04 Spark direct-client exact fixture transaction feasibility: atomic rule gate, reject partial/forged/foreign/replay',async()=>{
  const originalRules=readFileSync('firestore.rules','utf8');
  const install=async rules=>{
    await env.cleanup();
    env=await initializeTestEnvironment({projectId,firestore:{rules}});
  };
  try{
    // Both original payment paths, using one existing synthetic UID and
    // the same native inventory paths. This is not a general checkout rule.
    for(const [frameId,manager] of [...require('./purchase-frames.cjs').frames.filter(f=>f!=='FRAME_03').map(f=>[f,false]),['FRAME_05',true]]){
      await env.clearFirestore();await seedStorePurchase();
      if(manager)await seedWalletManager();
      else await db.doc(walletGiftPath).update({balance:900});
      await refreshWallet({store,uid});
      let plan=await prepareStoreFrameCandidate({store,uid,frameId}),rows=plan.rows;
      const planPath=base+'/storeCheckoutPlans/'+frameId;
      await db.doc(planPath).set(plan);
      const protectedPlan=frameId==='FRAME_05';
      const rules=await exactStoreRules(originalRules,rows,frameId,manager,{protectedPlan});
      await install(rules);
      const c=client();
      const commit=(target,entries=rows)=>{
        const batch=writeBatch(target);
        for(const row of entries)batch.set(doc(target,row.p),storeExactClientValue(row.after));
        return batch.commit();
      };
      const audit=base+'/framePurchases/'+frameId;
      await assertFails(setDoc(doc(c,planPath),storeExactClientValue({...plan,cost:1})));
      await assertFails(getDocFromServer(doc(client('foreign'),planPath)));
      await assertFails(commit(c,rows.filter(r=>r.p!==audit)));
      await assertFails(commit(c,rows.filter(r=>r.p!==view)));
      await assertFails(commit(c,rows.map(r=>r.p===audit?{...r,after:{...r.after,cost:1}}:r)));
      await assertFails(commit(client('foreign')));
      await assertFails(commit(client(uid,'anonymous')));
      // Independent trusted changes between approval and submission must
      // invalidate even a raw client batch that skips the Dart transaction.
      if(frameId==='FRAME_05'){
        const stale=[ [acctView, data=>({...data,revision:data.revision+1})] ];
        if(manager){
          stale.push([base,data=>({...data,version:data.version+1})]);
          stale.push([walletGiftPath,data=>({...data,balance:data.balance+1})]);
        }
        for(const [path,change] of stale){
          const ref=db.doc(path),before=(await ref.get()).data();
          await ref.set(change(before));
          try{await assertFails(commit(c));}
          finally{await ref.set(before);}
        }
      }
      for(const row of rows){
        const snap=await db.doc(row.p).get();
        assert.deepEqual(snap.exists?snap.data():null,row.before);
      }
      if(protectedPlan){
        // Refresh one protected source and issue a new plan with exactly
        // the same path topology. No install() between old and new plans.
        const previous=rows;
        const balanceRef=db.doc(manager?walletPersonalPath:walletGiftPath);
        const balance=(await balanceRef.get()).data().balance;
        await balanceRef.update({balance:balance+37});
        await refreshWallet({store,uid});
        await assertFails(commit(c,previous));
        plan=await prepareStoreFrameCandidate({store,uid,frameId});
        rows=plan.rows;
        assert.deepEqual(rows.map(r=>[r.p,r.before===null]),
          previous.map(r=>[r.p,r.before===null]));
        assert.notDeepEqual(rows,previous);
        await assertFails(setDoc(doc(c,planPath),storeExactClientValue(plan)));
        await db.doc(planPath).set(plan);
        await assertFails(commit(c,previous));
        for(const row of rows){
          const snap=await db.doc(row.p).get();
          assert.deepEqual(snap.exists?snap.data():null,row.before);
        }
      }
      // Same guard at actual client transaction boundary, not Admin SDK.
      await assertSucceeds(runTransaction(c,async tx=>{
        const root=await tx.get(doc(c,base)),inv=await tx.get(doc(c,view)),
          account=await tx.get(doc(c,acctView)),approved=await tx.get(doc(c,planPath));
        assert.ok(root.exists()&&inv.exists()&&account.exists()&&approved.exists());
        const plan=approved.data();
        assert.equal(plan.progressRevision,root.data().version);
        assert.equal(plan.inventoryRevision,inv.data().revision);
        assert.equal(plan.accountRevision,account.data().revision);
        for(const row of plan.rows)tx.set(doc(c,row.p),row.after);
      }));
      for(const row of rows)assert.deepEqual((await db.doc(row.p).get()).data(),row.after);
      await assertFails(commit(client()));
      assert.equal((await purchaseStore(frameId)).replayed,true);
      assert.equal((await syncStore()).replayed,true);
      await install(originalRules);
    }
  }finally{await install(originalRules);}
});


test('04/04 Spark direct rule feasibility without approval: all 13 frames and four payment sources',async()=>{
  const originalRules=readFileSync('firestore.rules','utf8');
  const install=async rules=>{await env.cleanup();env=await initializeTestEnvironment({projectId,firestore:{rules}});};
  try{
    const cases=[...require('./purchase-frames.cjs').frames.map(f=>[f,'mixed']),
      ['FRAME_05','earned'],['FRAME_05','gift'],['FRAME_05','manager']];
    for(const [frameId,mode] of cases){
      const manager=mode==='manager';
      await env.clearFirestore();await seedStorePurchase();
      if(frameId==='FRAME_03'){
        // Separate synthetic fresh ownership fixture to exercise the first
        // catalog item without overwriting an already-owned real frame.
        for(const path of [source,view,base+'/inventoryHistory/1'])await db.doc(path).update({frames:[]});
        await db.doc(nativeStorePath).update({ownedFrames:[]});
        await db.doc('deda_lab_frame_receipts/'+original+'/frames/'+frameId).delete();
        await db.doc('deda_lab_owned_frames/'+original+'/frames/'+frameId).delete();
      }
      if(manager)await seedWalletManager();
      else{
        await db.doc(walletGiftPath).update({balance:mode==='gift'?1400:900});
        if(mode!=='mixed')await db.doc(base).update({'balances.earnedDiamonds':mode==='earned'?1500:0});
      }
      await refreshWallet({store,uid});
      const audit=base+'/framePurchases/'+frameId,
        planPath=base+'/storeCheckoutPlans/'+frameId;
      const first=await prepareStoreFrameCandidate({store,uid,frameId});
      const rules=await exactStoreRules(originalRules,first.rows,frameId,manager,{direct:true});
      await install(rules);
      const c=client();
      const commit=(target,rows)=>{const b=writeBatch(target);for(const row of rows)b.set(doc(target,row.p),storeExactClientValue(row.after));return b.commit();};
      // Same rules after legitimate synthetic source changes; no approval
      // document exists. The trusted engine is only the test oracle here.
      const balanceRef=db.doc(manager?walletPersonalPath:walletGiftPath);
      if(mode!=='earned')await balanceRef.update({balance:(await balanceRef.get()).data().balance+37});
      if(mode==='mixed'||mode==='earned')await db.doc(base).update({'balances.earnedDiamonds':mode==='mixed'?350:1700});
      await refreshWallet({store,uid});
      const fresh=await prepareStoreFrameCandidate({store,uid,frameId}),rows=fresh.rows;
      assert.deepEqual(rows.map(r=>[r.p,r.before===null]),first.rows.map(r=>[r.p,r.before===null]));
      assert.equal((await db.doc(planPath).get()).exists,false);
      await assertFails(getDocFromServer(doc(c,planPath)));
      await assertFails(setDoc(doc(c,planPath),storeExactClientValue(fresh)));
      await assertFails(commit(c,first.rows));
      await assertFails(commit(c,rows.filter(r=>r.p!==audit)));
      await assertFails(commit(c,rows.filter(r=>r.p!==view)));
      await assertFails(commit(client('foreign'),rows));
      await assertFails(commit(c,rows.map(r=>r.p===audit?{...r,after:{...r.after,cost:1}}:r)));
      const debit=manager?walletPersonalPath:mode==='earned'?base:walletGiftPath;
      await assertFails(commit(c,rows.map(r=>r.p!==debit?r:{...r,after:mode==='earned'?
        {...r.after,balances:{...r.after.balances,earnedDiamonds:r.after.balances.earnedDiamonds+1}}:
        {...r.after,balance:r.after.balance+1}})));
      for(const path of [nativeStorePath,walletGiftPath,...(manager?[walletPersonalPath]:[])]){
        await assertSucceeds(getDocFromServer(doc(c,path)));
        await assertFails(getDocFromServer(doc(client('foreign'),path)));
      }
      for(const row of rows){const v=await db.doc(row.p).get();assert.deepEqual(v.exists?v.data():null,row.before);}
      await assertSucceeds(commit(c,rows));
      for(const row of rows)assert.deepEqual((await db.doc(row.p).get()).data(),row.after);
      assert.equal((await db.doc(planPath).get()).exists,false);
      await assertFails(commit(c,rows));
      assert.equal((await purchaseStore(frameId)).replayed,true);
      assert.equal((await syncStore()).replayed,true);
      await install(originalRules);
    }
  }finally{await install(originalRules);}
});


test('04/04 stable direct candidate purchases catalog in sequence without rules reinstall or approval',async()=>{
  const originalRules=readFileSync('firestore.rules','utf8');
  const rules=generateStoreDirectCandidateRules({store,uid,originalRules});
  const install=async value=>{await env.cleanup();env=await initializeTestEnvironment({projectId,firestore:{rules:value}});};
  try{
    await install(rules);
    const cases=[false,true];
    for(const manager of cases){
      await env.clearFirestore();await seedStorePurchase();
      if(manager)await seedWalletManager();
      else {
        await db.doc(base).update({'balances.earnedDiamonds':2500});
        await db.doc(walletGiftPath).update({balance:12000});
      }
      await refreshWallet({store,uid});
      const ids=require('./purchase-frames.cjs').frames.filter(id=>id!=='FRAME_03');
      const old=await read(), initialAccount=(await db.doc(acctView).get()).data();
      const c=client();
      const commit=(target,rows)=>{const b=writeBatch(target);for(const row of rows)b.set(doc(target,row.p),storeExactClientValue(row.after));return b.commit();};
      for(const [index,frameId] of ids.entries()){
        const approved=await prepareStoreFrameCandidate({store,uid,frameId}),rows=approved.rows,
          audit=base+'/framePurchases/'+frameId;
        assert.equal((await db.doc(base+'/storeCheckoutPlans/'+frameId).get()).exists,false);
        if(index<4){
          await assertFails(commit(c,rows.filter(r=>r.p!==audit)));
          await assertFails(commit(c,rows.filter(r=>r.p!==base+'/inventoryHistory/'+(old.revision+index+1))));
          await assertFails(commit(c,rows.map(r=>r.p===audit?{...r,after:{...r.after,cost:1}}:r)));
          await assertFails(commit(client('foreign'),rows));
          await assertFails(commit(c,rows.map(r=>r.p===view?{...r,after:{...r.after,diamondGifts:[]}}:r)));
          for(const row of rows){const snap=await db.doc(row.p).get();assert.deepEqual(snap.exists?snap.data():null,row.before);}
        }
        // Use the protected source reads like the existing Flutter route;
        // the trusted engine provides expected rows, not an approval doc.
        await assertSucceeds(runTransaction(c,async tx=>{
          const p=await tx.get(doc(c,base)),i=await tx.get(doc(c,view)),a=await tx.get(doc(c,acctView)),
            w=await tx.get(doc(c,base+'/wallet/current')),g=await tx.get(doc(c,walletGiftPath)),
            n=await tx.get(doc(c,nativeStorePath));
          if(manager)assert.ok((await tx.get(doc(c,walletPersonalPath))).exists());
          assert.ok(p.exists()&&i.exists()&&a.exists()&&w.exists()&&g.exists()&&n.exists());
          for(const row of rows)tx.set(doc(c,row.p),storeExactClientValue(row.after));
        }));
        for(const row of rows)assert.deepEqual((await db.doc(row.p).get()).data(),row.after);
        await assertFails(commit(c,rows));
        assert.equal((await purchaseStore(frameId)).replayed,true);
        assert.equal((await syncStore()).replayed,true);
      }
      const final=await read(),wallet=(await db.doc(base+'/wallet/current').get()).data(),
        progress=(await db.doc(base).get()).data();
      assert.equal(final.frames.length,13);
      assert.equal(final.revision,old.revision+ids.length);
      assert.deepEqual(final.idGifts,old.idGifts);assert.deepEqual(final.diamondGifts,old.diamondGifts);
      assert.deepEqual((await db.doc(acctView).get()).data(),initialAccount);
      assert.equal(progress.balances.points,5);assert.equal(progress.balances.coins,10);assert.equal(progress.balances.xp,20);
      assert.equal(progress.balances.earnedDiamonds,manager?200:0);
      assert.equal(wallet.giftResidual,manager?70:2500);
      assert.equal(wallet.managerPersonal,manager?988000:0);
      assert.equal((await db.collection(base+'/storeCheckoutPlans').get()).size,0);
    }
  }finally{await install(originalRules);}
});

// 04/06 uses the same progress receipt engine and account/league history.
const {claimDailyTaskCandidate}=require('./uid-ownership-projection.cjs');
async function dailyFixture(at=Date.UTC(2026,10,27,9)){
  const {build}=require('./uid-trusted-fixture.cjs');
  await db.doc(base).set(build()[base]);
  const a=accountFixture();a.tasks=[];a.league=[];
  const day=new Date(at+3*3600000).toISOString().slice(0,10);
  for(const taskId of ['open_map','open_saved_place'])a.tasks.push({
    claimKey:day+'|'+taskId,dayId:day,taskId,completedMs:at-1000,claimedMs:null});
  await accountSeed(a);await accountApply();
  return at;
}
test('04/06 concurrent task claims from two sessions credit points and XP once, same league history',async()=>{
  const at=await dailyFixture(),before=(await db.doc(base).get()).data();
  const call=taskId=>claimDailyTaskCandidate({store,uid,taskId,nowMs:at});
  const both=await Promise.all([call('open_map'),call('open_map')]);
  assert.equal(both.filter(x=>x.replayed).length,1);
  await Promise.all([call('open_saved_place'),call('open_map')]);
  const current=(await db.doc(base).get()).data(),a=(await db.doc(acctView).get()).data();
  assert.equal(current.balances.points,before.balances.points+10);
  assert.equal(current.balances.xp,before.balances.xp+40);
  assert.equal(current.balances.coins,before.balances.coins+20);
  assert.equal(current.balances.earnedDiamonds,before.balances.earnedDiamonds);
  assert.equal(a.league[0].weeklyXp,40);assert.equal(a.league[0].completedTasks,2);
  const ranking='deda_weekly_direct_weeks/'+a.league[0].weekId;
  const proof=(await getDocFromServer(doc(client(),ranking))).data();
  const score=(await getDocFromServer(doc(client(),ranking+'/scores/'+original))).data();
  assert.equal(proof.accountRevision,a.revision);assert.equal(proof.rows.length,1);
  assert.equal(score.weeklyXp,40);assert.equal(score.completedTasks,2);
  assert.deepEqual(score.claimedKeys,a.league[0].claimedKeys);
  await assertFails(setDoc(doc(client(),ranking+'/scores/'+original),{...score,weeklyXp:400}));
  assert.equal((await db.collection(base+'/events').get()).size,2);
  const one=await getDocFromServer(doc(client(),acctView)),two=await getDocFromServer(doc(client(),acctView));
  assert.deepEqual(one.data(),two.data());
  assert.deepEqual(a.profile,accountFixture().profile);assert.deepEqual(a.friends,accountFixture().friends);
});
test('04/06 login replay does not pay twice; new Baghdad day has its own key and preserves balance',async()=>{
  const at=await dailyFixture(),before=(await db.doc(base).get()).data();
  const call=nowMs=>claimDailyTaskCandidate({store,uid,nowMs});
  const results=await Promise.all([call(at),call(at)]);
  assert.equal(results.filter(x=>x.replayed).length,1);
  const next=Date.UTC(2026,10,27,21);await call(next);await call(at);
  const after=(await db.doc(base).get()).data();
  assert.equal(after.balances.points,before.balances.points+20);
  assert.equal(after.balances.xp,before.balances.xp);
  const day='2026-11-27',path=base+'/dailyLogin/'+day;
  await assertSucceeds(getDocFromServer(doc(client(),path)));
  for(const c of [client(),client('foreign'),client(uid,'anonymous')]){
    await assertFails(setDoc(doc(c,path),{uid,dayId:day}));
    await assertFails(deleteDoc(doc(c,path)));
  }
  await assertFails(getDocFromServer(doc(client('foreign'),path)));
});
test('04/06 missing completion, wrong owner, old day and partial receipt are rejected without payout',async()=>{
  const at=await dailyFixture(),before=(await db.doc(base).get()).data();
  for(const args of [{uid:'foreign',taskId:'open_map',nowMs:at},
    {uid,taskId:'long_trip',nowMs:at},{uid,taskId:'open_map',nowMs:at+86400000},
    {uid,taskId:'open_map',nowMs:at-2000}]){
    await assert.rejects(claimDailyTaskCandidate({store,...args}));
  }
  const core=require('./reconcile-core.cjs');
  const receipt=core.parseReceipt({format:1,accountKey:uid,source:'task-claim-v1',sourceId:'task|2026-11-27|open_map',
    kind:'award',delta:{points:5,coins:10,xp:20,earnedDiamonds:0}},uid,'lab-uid');
  await db.doc(base+'/receipts/'+core.eventKey(receipt)).set(receipt);
  await assert.rejects(claimDailyTaskCandidate({store,uid,taskId:'open_map',nowMs:at}),{code:'daily-task-partial-claim'});
  assert.deepEqual((await db.doc(base).get()).data(),before);
});
test('04/06 frozen league still keeps task points and XP, without increasing frozen score',async()=>{
  const at=await dailyFixture(Date.UTC(2026,10,27,22));
  const before=(await db.doc(base).get()).data();
  const result=await claimDailyTaskCandidate({store,uid,taskId:'open_map',nowMs:at});
  assert.deepEqual(result.view.league,[]);
  const ranking='deda_weekly_direct_weeks/2026-11-21';
  assert.equal((await db.doc(ranking+'/scores/'+original).get()).exists,false);
  assert.equal((await db.doc(ranking).get()).data().accountRevision,result.view.revision);
  assert.equal(result.state.balances.points,before.balances.points+5);
  assert.equal(result.state.balances.xp,before.balances.xp+20);
});
test('01 score corruption aborts the whole award; existing synthetic peer is retained',async()=>{
  const at=await dailyFixture(),ranking='deda_weekly_direct_weeks/2026-11-21';
  const call=taskId=>claimDailyTaskCandidate({store,uid,taskId,nowMs:at});
  await call('open_map');
  const proof=(await db.doc(ranking).get()).data(),score=(await db.doc(ranking+'/scores/'+original).get()).data();
  const peerKey='2026-11-26|long_trip',peerMs=at-86400000;
  const peer={publicId:peerId,ownerUid:other,activeId:peerId,displayName:'Synthetic peer',claimedKeys:[peerKey],reachedMs:peerMs};
  await db.doc(ranking).set({...proof,rows:[...proof.rows,peer]});
  const peerScore={...score,publicId:peerId,displayName:peer.displayName,claimedKeys:[peerKey],lastClaimKey:peerKey,updatedAt:Timestamp.fromMillis(peerMs)};
  await db.doc(ranking+'/scores/'+peerId).set(peerScore);
  await db.doc(ranking+'/scores/'+original).set({...score,weeklyXp:999});
  const before=(await db.doc(base).get()).data(),accountBefore=(await db.doc(acctView).get()).data();
  await assert.rejects(call('open_saved_place'),{code:'task-league-score-conflict'});
  assert.deepEqual((await db.doc(base).get()).data(),before);
  assert.deepEqual((await db.doc(acctView).get()).data(),accountBefore);
  assert.equal((await db.collection(base+'/events').get()).size,1);
  await db.doc(ranking+'/scores/'+original).set(score);
  await call('open_saved_place');
  assert.deepEqual((await db.doc(ranking+'/scores/'+peerId).get()).data(),peerScore);
  const after=(await db.doc(ranking).get()).data();
  assert.deepEqual(after.rows.find(row=>row.publicId===peerId),peer);
  assert.equal((await db.doc(ranking+'/scores/'+original).get()).data().weeklyXp,40);
});
test('04/06 all eight original tasks share one ledger and a new day retains past receipts',async()=>{
  const at=await dailyFixture(),a=(await db.doc(acctView).get()).data();
  const ids=['share_personal_location','open_map','share_registered_place','open_saved_place',
    'open_received_place','review_added_place','traffic_skills','long_trip'];
  a.revision++;a.tasks=ids.map(taskId=>({claimKey:'2026-11-27|'+taskId,dayId:'2026-11-27',
    taskId,completedMs:at-1000,claimedMs:null}));
  await accountSeed(a);await accountApply();
  const before=(await db.doc(base).get()).data();
  for(const taskId of ids)await claimDailyTaskCandidate({store,uid,taskId,nowMs:at});
  const after=(await db.doc(base).get()).data();
  assert.equal(after.balances.points,before.balances.points+40);
  assert.equal(after.balances.coins,before.balances.coins+80);
  assert.equal(after.balances.xp,before.balances.xp+160);
  assert.equal((await db.doc(acctView).get()).data().league[0].completedTasks,8);
  const next=(await db.doc(acctView).get()).data();next.revision++;
  next.tasks.push({claimKey:'2026-11-28|open_map',dayId:'2026-11-28',taskId:'open_map',
    completedMs:at+86400000-1000,claimedMs:null});
  await accountSeed(next);await accountApply();
  const call=()=>claimDailyTaskCandidate({store,uid,taskId:'open_map',nowMs:at+86400000});
  const r=await Promise.all([call(),call()]);assert.equal(r.filter(x=>x.replayed).length,1);
  assert.equal((await db.doc(base).get()).data().balances.points,after.balances.points+5);
  assert.equal((await db.collection(base+'/events').get()).size,9);
});

const {dailyCommandId,executeDailyTaskCommandCandidate,publishLabDailyTasks}=require('./uid-ownership-projection.cjs');
const trafficCatalog=JSON.parse(readFileSync('traffic-reward-catalog.json','utf8'));
async function commandFixture(){
  const {build}=require('./uid-trusted-fixture.cjs');
  for(const [path,data] of Object.entries(build()))await db.doc(path).set(data);
  const a=accountFixture();a.tasks=[];a.league=[];await accountSeed(a);await accountApply();
}
async function submitCommand(clientDb,action,target,{choice=null,selection=null,dayId}={}){
  dayId??=new Date(Date.now()+3*3600000).toISOString().slice(0,10);
  const id=dailyCommandId(dayId,action,target),ref=doc(clientDb,base+'/taskCommands/'+id);
  const existed=await runTransaction(clientDb,async tx=>{
    const old=await tx.get(ref);if(old.exists())return true;
    tx.set(ref,{format:1,uid,dayId,action,target,choice,selection,createdAt:serverTimestamp()});return false;
  });
  return {id,existed};
}
const processCommand=id=>executeDailyTaskCommandCandidate({store,uid,commandId:id,nowMs:Date.now(),catalog:trafficCatalog});
test('04/12 audited admin task publication and native claim share the original task and award once',async()=>{
  await commandFixture();
  const {iraqDayId,midnightUtcForIraqDay}=require('./deda_daily_task_publisher.js');
  const at=Date.now(), dayId=iraqDayId(at), start=midnightUtcForIraqDay(dayId).getTime();
  const slotId='open_map', sourceId='preview_'+slotId, phone='9647700000000';
  const titleAr='افتح خارطة ديدا';
  const changes={action:slotId,titleAr,titleEn:titleAr,targetCount:1,rewardUnit:'points',rewardAmount:5,url:''};
  const stamp=Timestamp.fromMillis(start-1000);
  await db.doc('admins/'+uid).set({uid,email:'deda-qa-test@example.com',
    role:'general_manager',active:true,status:'active',accountKey:phone});
  const gateway=db.doc('admin_entry_access/'+phone);
  const proof={adminUid:uid,accountKey:phone,active:true,status:'active',
    accessType:'general_manager_gateway',allowedRole:'general_manager'};
  await gateway.set({...proof,active:false});
  await db.doc('admin_daily_schedule_previews/'+sourceId).set({...changes,slotId,
    status:'pending',createdByUid:uid,updatedByUid:uid,revision:1,
    effectiveAt:Timestamp.fromMillis(start),updatedAt:stamp});
  const publish=async()=> (await publishLabDailyTasks({store,uid,nowMs:start})).find(r=>r.slotId===slotId).outcome;
  const audit=db.doc('admin_audit/task_admin_daily_schedule_previews_'+sourceId+'_1');
  const receipt={action:'daily_schedule_preview_prepared',adminUid:uid,adminRole:'general_manager',
    revision:1,slotId,sourceId,sourceCollection:'admin_daily_schedule_previews',createdAt:stamp,after:changes};
  await audit.set(receipt);
  assert.equal(await publish(),'preview-not-authorized');
  await gateway.set(proof);
  await audit.delete();
  assert.equal(await publish(),'preview-not-authorized');
  await audit.set(receipt);
  const publications=await Promise.all([publish(),publish()]);
  assert.deepEqual(publications.sort(),['already-published','published-config-only']);
  const path='deda_daily_published_task_slots/'+slotId;
  const owner=client(), second=client();
  const published=(await assertSucceeds(getDocFromServer(doc(second,path)))).data();
  assert.equal(published.titleAr,titleAr);
  assert.equal(published.effectiveDay,dayId);
  await assertFails(getDocFromServer(doc(client('foreign'),path)));
  await assertFails(setDoc(doc(owner,path),{...published,rewardAmount:100}));

  const before=(await db.doc(base).get()).data();
  const eventCount=(await db.collection(base+'/events').get()).size;
  const complete=await submitCommand(owner,'complete',slotId,{dayId});
  assert.equal((await processCommand(complete.id)).awarded,false);
  const claim=await submitCommand(second,'claim',slotId,{dayId});
  await Promise.all([processCommand(claim.id),processCommand(claim.id)]);
  const after=(await db.doc(base).get()).data();
  assert.deepEqual(after.balances,{...before.balances,points:before.balances.points+5,
    coins:before.balances.coins+10,xp:before.balances.xp+20});
  assert.equal((await db.collection(base+'/events').get()).size,eventCount+1);
});
test('04/06 native request contract records completion, claims coins/XP/points once and reads same response on two devices',async()=>{
  await commandFixture();const a=client(),b=client(),before=(await db.doc(base).get()).data();
  for(const task of ['open_map','open_saved_place']){
    const complete=await submitCommand(a,'complete',task);const done=await processCommand(complete.id);
    assert.equal(done.completedNow,true);assert.equal(done.awarded,false);
    const both=await Promise.all([submitCommand(a,'claim',task),submitCommand(b,'claim',task)]);
    assert.equal(both.filter(x=>!x.existed).length,1);
    await Promise.all(both.map(x=>processCommand(x.id)));
    const one=await getDocFromServer(doc(a,base+'/taskResponses/'+both[0].id));
    const two=await getDocFromServer(doc(b,base+'/taskResponses/'+both[1].id));
    assert.deepEqual(one.data(),two.data());assert.equal(one.data().accepted,true);
  }
  const after=(await db.doc(base).get()).data();
  assert.deepEqual(after.balances,{...before.balances,points:before.balances.points+10,
    coins:before.balances.coins+20,xp:before.balances.xp+40});
  const login=await submitCommand(a,'login','login');await processCommand(login.id);await processCommand(login.id);
  assert.equal((await db.doc(base).get()).data().balances.points,after.balances.points+10);
});
test('04/06 original 100-question catalog locks five topics, persists wrong answers, and caps answer credit at 25 daily',async()=>{
  await commandFixture();const a=client(),b=client(),before=(await db.doc(base).get()).data();
  const ids=Object.keys(trafficCatalog.answers).filter(q=>!/_v[2-5]$/.test(q)).slice(0,5);
  const open=await submitCommand(a,'quiz_open','quiz',{selection:ids});await processCommand(open.id);
  // Another device cannot replace the first daily selection.
  const other=await submitCommand(b,'quiz_open','quiz',{selection:ids.map(q=>q+'_v2')});
  const locked=await processCommand(other.id);assert.deepEqual(locked.questionIds,ids);
  for(const id of ids){
    const answer=await submitCommand(a,'answer',id,{choice:trafficCatalog.answers[id]});
    const responses=await Promise.all([processCommand(answer.id),processCommand(answer.id)]);
    assert.equal(responses.every(r=>r.awarded===true),true);
  }
  const after=(await db.doc(base).get()).data();assert.equal(after.balances.points,before.balances.points+25);
  assert.equal(after.balances.xp,before.balances.xp);assert.equal(after.balances.coins,before.balances.coins);
  const q=(await db.doc(base+'/dailyQuiz/'+locked.dayId).get()).data();assert.equal(Object.keys(q.answers).length,5);
  const complete=await submitCommand(a,'complete','traffic_skills');await processCommand(complete.id);
  const claim=await submitCommand(a,'claim','traffic_skills');await processCommand(claim.id);
  assert.equal((await db.doc(base).get()).data().balances.points,before.balances.points+30);
  const {ORIGIN,WEEK_MS}=require('./deda_weekly_direct_prize_plan.js');
  const t=Date.now(),start=ORIGIN+Math.floor((t-ORIGIN)/WEEK_MS)*WEEK_MS;
  const week=new Date(start+3*3600000).toISOString().slice(0,10);
  const ranking='deda_weekly_direct_weeks/'+week;
  const current=(await db.doc(acctView).get()).data();
  const score=(await db.doc(ranking+'/scores/'+original).get()).data();
  if(t<start+WEEK_MS-6*3600000){
    assert.equal(score.weeklyXp,20);assert.equal(score.completedTasks,1);
    assert.deepEqual(score.claimedKeys,[locked.dayId+'|traffic_skills']);
  }else assert.equal(score,undefined);
  assert.equal((await db.doc(ranking).get()).data().accountRevision,current.revision);
  await assertFails(setDoc(doc(b,base+'/dailyQuiz/'+locked.dayId),{...q,answers:{}}));
  await assertFails(setDoc(doc(b,base+'/taskCommands/'+open.id),{}));
});
test('04/06 wrong answer is final and incomplete quiz cannot forge a completion event',async()=>{
  await commandFixture();const a=client(),before=(await db.doc(base).get()).data();
  const ids=Object.keys(trafficCatalog.answers).filter(q=>!/_v[2-5]$/.test(q)).slice(0,5);
  const open=await submitCommand(a,'quiz_open','quiz',{selection:ids});await processCommand(open.id);
  const wrong=await submitCommand(a,'answer',ids[0],{choice:(trafficCatalog.answers[ids[0]]+1)%4});
  const result=await processCommand(wrong.id);assert.equal(result.awarded,false);
  await assertFails(setDoc(doc(a,base+'/taskCommands/'+wrong.id),{choice:trafficCatalog.answers[ids[0]]}));
  const completion=await submitCommand(a,'complete','traffic_skills');
  await assert.rejects(processCommand(completion.id),{code:'quiz-five-answers-required'});
  assert.deepEqual((await db.doc(base).get()).data(),before);
  const extra=await submitCommand(a,'answer',Object.keys(trafficCatalog.answers).find(q=>!ids.includes(q)),{choice:0});
  await assert.rejects(processCommand(extra.id),{code:'quiz-answer-invalid'});
});
async function trustedAdProof(command){
  const row=(await db.doc(base+'/taskCommands/'+command.id).get()).data();
  await db.doc(base+'/adProofs/'+command.id).set({format:1,uid,dayId:row.dayId,commandId:command.id,
    action:row.action,target:row.target,verified:true,verifiedMs:Date.now(),consumedBy:null,transactionId:'synthetic_'+command.id});
}
test('04/06 ad callbacks alone cannot pay; trusted same-UID proof credits task bonus once and at most five 3-diamond views',async()=>{
  await commandFixture();const a=client(),before=(await db.doc(base).get()).data();
  const completed=await submitCommand(a,'complete','open_map');await processCommand(completed.id);
  const claimed=await submitCommand(a,'claim','open_map');await processCommand(claimed.id);
  const bonus=await submitCommand(a,'ad_task','open_map');
  await assert.rejects(processCommand(bonus.id),{code:'trusted-ad-proof-required'});
  await assertFails(setDoc(doc(a,base+'/adProofs/'+bonus.id),{uid,verified:true}));
  await trustedAdProof(bonus);await Promise.all([processCommand(bonus.id),processCommand(bonus.id)]);
  for(let slot=1;slot<=5;slot++){
    const ad=await submitCommand(a,'ad_diamonds','diamond_'+slot);
    await trustedAdProof(ad);await processCommand(ad.id);await processCommand(ad.id);
  }
  const after=(await db.doc(base).get()).data();
  assert.equal(after.balances.points,before.balances.points+10);
  assert.equal(after.balances.earnedDiamonds,before.balances.earnedDiamonds+15);
  const sixth=await submitCommand(a,'ad_diamonds','diamond_6');
  await trustedAdProof(sixth);
  await assert.rejects(processCommand(sixth.id),{code:'diamond-daily-limit'});
  assert.deepEqual((await db.doc(base).get()).data(),after);
});
test('04/06 foreign, anonymous, forged amounts, response writes and stale-day requests cannot issue rewards',async()=>{
  await commandFixture();const a=client(),dayId=new Date(Date.now()+3*3600000).toISOString().slice(0,10);
  for(const c of [client('foreign'),client(uid,'anonymous'),env.unauthenticatedContext().firestore()]){
    await assertFails(submitCommand(c,'login','login',{dayId}));
  }
  const id=dailyCommandId(dayId,'login','login');
  await assertFails(setDoc(doc(a,base+'/taskCommands/'+id),{format:1,uid,dayId,action:'login',target:'login',
    choice:null,selection:null,createdAt:serverTimestamp(),amount:1000000}));
  await assertFails(setDoc(doc(a,base+'/taskResponses/'+id),{uid,accepted:true,awarded:true}));
  const old=await submitCommand(a,'login','login',{dayId:'2026-11-01'});
  await assert.rejects(processCommand(old.id),{code:'task-command-owner-day'});
});

test('04/06 lost response after committed award retries the same command without restoring an old balance',async()=>{
  await commandFixture();const a=client();
  const complete=await submitCommand(a,'complete','open_map');await processCommand(complete.id);
  const claim=await submitCommand(a,'claim','open_map');let lost=true;
  const wrapped={db:store.db,runTransaction:action=>store.runTransaction(tx=>action({...tx,set:(path,data)=>{
    if(path.includes('/taskResponses/')&&lost){lost=false;throw Error('synthetic-lost-response');}tx.set(path,data);
  }}))};
  const before=(await db.doc(base).get()).data();
  await assert.rejects(executeDailyTaskCommandCandidate({store:wrapped,uid,commandId:claim.id,nowMs:Date.now(),catalog:trafficCatalog}));
  const committed=(await db.doc(base).get()).data();assert.equal(committed.balances.points,before.balances.points+5);
  const response=await processCommand(claim.id);assert.equal(response.awarded,true);
  assert.deepEqual((await db.doc(base).get()).data(),committed);
  assert.equal((await db.collection(base+'/events').get()).size,Object.keys(require('./uid-trusted-fixture.cjs').build()).filter(p=>p.includes('/events/')).length+1);
});

test('04/06 two devices with different verified ad events both count, but one provider transaction cannot pay a second command',async()=>{
  await commandFixture();const a=client(),b=client(),before=(await db.doc(base).get()).data();
  const commands=await Promise.all([submitCommand(a,'ad_diamonds','diamond_devicea'),submitCommand(b,'ad_diamonds','diamond_deviceb')]);
  for(const command of commands)await trustedAdProof(command);
  await Promise.all(commands.map(c=>processCommand(c.id)));
  assert.equal((await db.doc(base).get()).data().balances.earnedDiamonds,before.balances.earnedDiamonds+6);
  const duplicate=await submitCommand(a,'ad_diamonds','diamond_duplicate');await trustedAdProof(duplicate);
  const source=(await db.doc(base+'/adProofs/'+commands[0].id).get()).data();
  await db.doc(base+'/adProofs/'+duplicate.id).update({transactionId:source.transactionId});
  await assert.rejects(processCommand(duplicate.id),{code:'ad-provider-transaction-reused'});
  assert.equal((await db.doc(base).get()).data().balances.earnedDiamonds,before.balances.earnedDiamonds+6);
});

test('04/06 missing daily projection cannot reset the ad limit or erase an already applied award',async()=>{
  await commandFixture();const a=client();
  const first=await submitCommand(a,'ad_diamonds','diamond_first');await trustedAdProof(first);await processCommand(first.id);
  const before=(await db.doc(base).get()).data();
  const dayId=(await db.doc(base+'/taskCommands/'+first.id).get()).data().dayId;
  await db.doc(base+'/dailyAwards/'+dayId).delete();
  const second=await submitCommand(a,'ad_diamonds','diamond_second');await trustedAdProof(second);
  await assert.rejects(processCommand(second.id),{code:'task-award-history-conflict'});
  assert.deepEqual((await db.doc(base).get()).data(),before);
});

test('02 original weekly payout and atomic protected Hadaya claim across two sessions',async()=>{
  await seedFriendActionFixture();
  const inv=fixture();inv.diamondGifts=[admin()];await seed(inv);await apply();
  const docs=await buildLeagueCandidate({store,uid,weekId});
  const batch=db.batch();for(const [p,v] of Object.entries(docs))batch.set(db.doc(p),v);
  batch.set(db.doc('deda_weekly_direct_prize_plans/'+weekId),{weekId,amounts:[250,200,150,100,100,100,100,100,100,100]});
  batch.set(db.doc('deda_weekly_direct_control/active'),{weekId,paused:false});await batch.commit();
  await settleLeagueCandidate({store,uid,weekId,atMs:ms+100});
  const id='deda-weekly-'+weekId+'-'+original.slice(1),g='deda_diamond_gifts/'+id,b='deda_diamond_gift_balances/'+original;
  const a=client(),second=client(),pending=await read(),now=Timestamp.now();
  const row=pending.diamondGifts.find(x=>x.sourceType==='weekly_league');
  assert.equal(row.status,'pending');
  assert.equal((await getDocFromServer(doc(a,g))).data().status,'pending');
  assert.equal((await getDocFromServer(doc(second,b))).exists(),false);
  const next={...pending,revision:pending.revision+1,diamondGifts:[...pending.diamondGifts.filter(x=>x.giftId!==row.giftId),{...row,status:'received',receivedMs:now.toMillis()}]};
  const claim=(actor,amount=250,omit=false)=>{
    const batch=writeBatch(actor);
    batch.update(doc(actor,g),{status:'received',claimedAt:now.toDate()});
    batch.set(doc(actor,b),{publicId:original,balance:amount,lastClaimGiftId:id,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    if(!omit)for(const p of [view,source,base+'/inventoryHistory/'+next.revision])batch.set(doc(actor,p),next);
    return batch.commit();
  };
  await assertFails(claim(a,251));await assertFails(claim(a,250,true));await assertFails(claim(client('foreign')));
  const results=await Promise.allSettled([claim(a),claim(second)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  for(const actor of [a,second]){
    const data=(await getDocFromServer(doc(actor,view))).data();
    assert.equal(data.diamondGifts.filter(x=>x.sourceType==='weekly_league'&&x.status==='pending').length,0);
    assert.equal((await getDocFromServer(doc(actor,b))).data().balance,250);
    assert.equal((await getDocFromServer(doc(actor,g))).data().status,'received');
  }
  await assertFails(claim(a));assert.equal((await db.doc(b).get()).data().balance,250);
  assert.equal((await db.collection(base+'/inventoryHistory').get()).size,3);
  assert.deepEqual((await read()).frames,pending.frames);
});

test('03 existing catalog grant -> Hadaya pending -> receipt -> active profile, atomic and exactly once',async()=>{
  await seedFriendActionFixture();
  const inv=fixture();inv.idGifts=[];await seed(inv);await apply();
  const {build}=require('./uid-trusted-fixture.cjs');
  await db.doc(base).set(build()[base]);
  const phone='9647700000000',adminPath='admins/'+uid,gatewayPath='admin_entry_access/'+phone;
  const adminProof={uid,email:'deda-qa-test@example.com',accountKey:phone,displayName:'Synthetic manager',
    active:true,status:'active',role:'general_manager'};
  const gateway={adminUid:uid,accountKey:phone,active:true,status:'active',allowedRole:'general_manager',
    accessType:'general_manager_gateway'};
  await db.doc(adminPath).set(adminProof);await db.doc(gatewayPath).set(gateway);
  const catalog='deda_stage71_admin_catalog/'+identifier,registry='deda_stage71_granted_registry/'+identifier,
    receipt='deda_stage74_id_gift_receipts/'+identifier;
  const originalCatalog={identifier,group:'001',sequence:1,baseColor:'gold',status:'available'};
  await db.doc(catalog).set(originalCatalog);
  const active='deda_stage71_active_identifier/'+original,pub='deda_public_active_aliases/'+original;
  await db.doc(active).set({originalId:original,activeId:original,updatedAt:Timestamp.fromMillis(ms)});
  await db.doc(pub).set({originalId:original,activeId:original,baseColor:null,updatedAt:Timestamp.fromMillis(ms)});
  const operate=(operation,opts={})=>syncHadayaReceiptCandidate({store,uid,kind:'identifier',
    id:identifier,operation,nowMs:ms+1000,color:'royal',recipientOriginalId:original,...opts});
  const use=(revision)=>activateOwnedId({store,uid,identifier,expectedRevision:revision});
  await assert.rejects(operate('receive'),{code:'hadaya-identifier-not-granted'});
  await assert.rejects(operate('grant',{recipientOriginalId:peerId}),{code:'hadaya-identifier-recipient-color'});
  await db.doc(gatewayPath).update({active:false});
  await assert.rejects(operate('grant'),{code:'hadaya-identifier-manager'});
  await db.doc(gatewayPath).set(gateway);
  await db.doc('deda_share_ids/'+identifier).set({publicId:identifier,ownerUid:other});
  await assert.rejects(operate('grant'),{code:'hadaya-identifier-collision'});
  await db.doc('deda_share_ids/'+identifier).delete();
  assert.equal((await db.doc(registry).get()).exists,false);
  assert.equal((await read()).revision,1);
  const issue=await Promise.all([operate('grant'),operate('grant')]);
  assert.equal(issue.filter(x=>x.replayed).length,1);
  const pending=await read();
  assert.equal(pending.idGifts.length,1);assert.equal(pending.idGifts[0].acceptance,null);
  assert.equal(pending.idGifts[0].grant.baseColor,'royal');
  assert.equal((await db.doc(catalog).get()).data().status,'gifted');
  assert.equal((await db.doc(registry).get()).data().baseColor,'royal');
  await assert.rejects(operate('grant',{color:'gold'}),{code:'hadaya-identifier-locked'});
  await assert.rejects(use(1),{code:'active-id-ownership-unproven'});
  const acceptance=await Promise.all([operate('receive',{nowMs:ms+2000}),operate('receive',{nowMs:ms+2000})]);
  assert.equal(acceptance.filter(x=>x.replayed).length,1);
  for(const actor of [client(),client()]){
    const snapshot=(await getDocFromServer(doc(actor,view))).data();
    assert.equal(snapshot.idGifts[0].acceptance.receivedMs,ms+2000);
    assert.equal(snapshot.idGifts[0].grant.baseColor,'royal');
  }
  await assertFails(getDocFromServer(doc(client('foreign'),view)));
  await assertFails(setDoc(doc(client(),receipt),{identifier,originalId:original,group:'001',receivedAt:serverTimestamp()}));
  const before=(await db.doc(base).get()).data(),selected=await use(1);
  assert.equal(selected.view.profile.activeId,identifier);
  assert.equal(selected.view.profile.fixedColor,'royal');
  assert.equal((await db.doc(pub).get()).data().activeId,identifier);
  assert.equal((await db.doc(base+'/inventoryHistory/3').get()).exists,true);
  assert.deepEqual((await db.doc(base).get()).data(),before);
  assert.deepEqual((await read()).frames,inv.frames);
});

test('03 existing native grant, receipt and profile-selection transactions obey combined lab rules',async()=>{
  await seedFriendActionFixture();
  const inv=fixture();inv.idGifts=[];await seed(inv);await apply();
  const phone='9647700000000',adminPath='admins/'+uid,gatewayPath='admin_entry_access/'+phone;
  await db.doc(adminPath).set({uid,email:'deda-qa-test@example.com',accountKey:phone,
    displayName:'Synthetic manager',active:true,status:'active',role:'general_manager'});
  const gateway={adminUid:uid,accountKey:phone,active:true,status:'active',allowedRole:'general_manager',
    accessType:'general_manager_gateway'};
  await db.doc(gatewayPath).set(gateway);
  const cp='deda_stage71_admin_catalog/'+identifier,gp='deda_stage71_granted_registry/'+identifier,
    rp='deda_stage74_id_gift_receipts/'+identifier;
  const cat={identifier,group:'001',sequence:1,baseColor:'gold',status:'available'};
  await db.doc(cp).set(cat);
  const a=client(),second=client();
  assert.equal((await getDocs(query(collection(a,'deda_stage71_admin_catalog'),where('group','==','001'),limit(101)))).size,1);
  await assertFails(getDocFromServer(doc(client('foreign'),cp)));
  const now=new Date(),grant={identifier,recipientOriginalId:original,group:'001',baseColor:'royal',
    kind:'gifted',grantedByUid:uid,grantedAt:now};
  const old=await read(),row={identifier,grant:{uid,identifier,group:'001',baseColor:'royal',
    kind:'gifted',grantedMs:now.getTime()},acceptance:null};
  const pending={...old,revision:old.revision+1,idGifts:[row]};
  const issue=(actor,omit=false)=>{
    const batch=writeBatch(actor);
    batch.update(doc(actor,cp),{status:'gifted',baseColor:'royal',recipientOriginalId:original,grantedAt:now});
    batch.set(doc(actor,gp),grant);
    if(!omit)for(const p of [view,source,base+'/inventoryHistory/'+pending.revision])batch.set(doc(actor,p),pending);
    return batch.commit();
  };
  await assertFails(issue(a,true));await db.doc(gatewayPath).update({active:false});
  await assertFails(issue(a));await db.doc(gatewayPath).set(gateway);
  await assertSucceeds(issue(a));await assertFails(issue(second));
  assert.equal((await getDocFromServer(doc(second,view))).data().idGifts[0].acceptance,null);
  const acceptedAt=new Date(),received={...row,acceptance:{uid,identifier,group:'001',receivedMs:acceptedAt.getTime()}};
  const next={...pending,revision:pending.revision+1,idGifts:[received]};
  const receive=(actor,omit=false)=>{
    const batch=writeBatch(actor);
    batch.set(doc(actor,rp),{identifier,originalId:original,group:'001',receivedAt:acceptedAt});
    if(!omit)for(const p of [view,source,base+'/inventoryHistory/'+next.revision])batch.set(doc(actor,p),next);
    return batch.commit();
  };
  await assertFails(receive(second,true));await assertSucceeds(receive(second));await assertFails(receive(a));
  const active='deda_stage71_active_identifier/'+original,pub='deda_public_active_aliases/'+original;
  const aliasPath='deda_public_alias_routes/'+identifier;
  await db.doc(active).set({originalId:original,activeId:original,updatedAt:Timestamp.fromMillis(ms)});
  await db.doc(pub).set({originalId:original,activeId:original,baseColor:null,updatedAt:Timestamp.fromMillis(ms)});
  const acct=(await db.doc(acctView).get()).data();
  const use=(actor,color='royal',omit=false)=>{
    const next={...acct,revision:acct.revision+1,profile:{...acct.profile,activeId:identifier,fixedColor:color}};
    const batch=writeBatch(actor);
    for(const p of [acctView,acctSource,base+'/accountHistory/'+next.revision])batch.set(doc(actor,p),next);
    batch.set(doc(actor,active),{originalId:original,activeId:identifier,updatedAt:serverTimestamp()});
    batch.set(doc(actor,pub),{originalId:original,activeId:identifier,baseColor:color,updatedAt:serverTimestamp()});
    if(!omit)batch.set(doc(actor,aliasPath),{originalId:original,aliasId:identifier,baseColor:color,updatedAt:serverTimestamp()});
    return batch.commit();
  };
  await assertFails(use(a,'gold'));await assertFails(use(a,'royal',true));
  await assertSucceeds(use(a));assert.equal((await getDocFromServer(doc(second,acctView))).data().profile.activeId,identifier);
  assert.deepEqual((await read()).frames,inv.frames);
  assert.equal((await db.doc(pub).get()).data().baseColor,'royal');
});

test('04 inter-section purchase after actual weekly gift receipt refreshes the existing wallet and debits once',async()=>{
  const originalRules=readFileSync('firestore.rules','utf8');
  const rules=generateStoreDirectCandidateRules({store,uid,originalRules});
  const install=async value=>{await env.cleanup();env=await initializeTestEnvironment({projectId,firestore:{rules:value}});};
  try{
    await install(rules);
    // Seed each protected revision once. The independent store fixture also
    // seeds account/current and inventory/current; combining both fixtures
    // would attempt to replace revision 1 without its matching history.
    await seedFriendActionFixture();
    const {build}=require('./uid-trusted-fixture.cjs');
    await db.doc(base).set(build()[base]);
    const inv=fixture();inv.diamondGifts=[admin()];await seed(inv);await apply();
    const owned=inv.frames[0],createdAt=Timestamp.fromMillis(owned.receipt.createdMs);
    await db.doc('deda_lab_frame_receipts/'+original+'/frames/'+owned.frameId).set(
      {publicId:original,frameId:owned.frameId,kind:'lab_frame',cost:1000,createdAt});
    await db.doc('deda_lab_owned_frames/'+original+'/frames/'+owned.frameId).set(
      {publicId:original,frameId:owned.frameId,receiptId:original+'_'+owned.frameId,createdAt});
    await db.doc(nativeStorePath).set({originalId:original,ownedFrames:[owned.frameId],pendingFrames:[]});
    await db.doc(walletGiftPath).set({publicId:original,balance:700});
    await refreshWallet({store,uid});
    const walletPath=base+'/wallet/current',stale=(await db.doc(walletPath).get()).data();
    const docs=await buildLeagueCandidate({store,uid,weekId});
    const setup=db.batch();for(const [p,v] of Object.entries(docs))setup.set(db.doc(p),v);
    setup.set(db.doc('deda_weekly_direct_prize_plans/'+weekId),{weekId,amounts:[250,200,150,100,100,100,100,100,100,100]});
    setup.set(db.doc('deda_weekly_direct_control/active'),{weekId,paused:false});await setup.commit();
    await settleLeagueCandidate({store,uid,weekId,atMs:ms+100});
    const id='deda-weekly-'+weekId+'-'+original.slice(1),giftPath='deda_diamond_gifts/'+id;
    const a=client(),second=client(),pending=await read(),now=new Date();
    const gift=pending.diamondGifts.find(x=>x.sourceType==='weekly_league');
    const received={...pending,revision:pending.revision+1,diamondGifts:[...pending.diamondGifts.filter(x=>x.giftId!==gift.giftId),
      {...gift,status:'received',receivedMs:now.getTime()}]};
    const claim=writeBatch(a);
    claim.update(doc(a,giftPath),{status:'received',claimedAt:now});
    claim.update(doc(a,walletGiftPath),{balance:950,lastClaimGiftId:id,updatedAt:serverTimestamp()});
    for(const p of [view,source,base+'/inventoryHistory/'+received.revision])claim.set(doc(a,p),received);
    await assertSucceeds(claim.commit());
    assert.deepEqual((await db.doc(walletPath).get()).data(),stale);
    const fresh=await readWallet();
    assert.equal(fresh.giftResidual,950);
    const moneyBefore=(await db.doc(base).get()).data();
    await assertFails(setDoc(doc(a,walletPath),{...fresh,giftResidual:99999}));
    await assertFails(setDoc(doc(a,walletPath),{...fresh,hasManagerPersonal:true,managerPersonal:1000000}));
    await assertFails(setDoc(doc(a,walletPath),stale));
    await assertFails(setDoc(doc(client('foreign'),walletPath),fresh));
    await assertSucceeds(setDoc(doc(second,walletPath),fresh));
    assert.deepEqual((await db.doc(base).get()).data(),moneyBefore);
    assert.deepEqual(await read(),received);
    // Preserve exact stored ordering, not just the sorted parser projection.
    assert.equal(received.diamondGifts.at(-1).giftId,gift.giftId);
    assert.deepEqual((await db.doc(source).get()).data(),received);
    const hp=base+'/inventoryHistory/'+received.revision;
    assert.deepEqual((await db.doc(hp).get()).data(),received);
    await db.doc(hp).set({...received,diamondGifts:[...received.diamondGifts].reverse()});
    await assert.rejects(prepareStoreFrameCandidate({store,uid,frameId:'FRAME_05'}),{code:'store-inventory-history-conflict'});
    await db.doc(hp).set(received);
    const plan=await prepareStoreFrameCandidate({store,uid,frameId:'FRAME_05'}),rows=plan.rows;
    const buy=(actor,entries)=>{const batch=writeBatch(actor);for(const row of entries)batch.set(doc(actor,row.p),storeExactClientValue(row.after));return batch.commit();};
    for(const entry of rows)await assertFails(buy(a,rows.filter(r=>r.p!==entry.p)));
    await assertSucceeds(buy(a,rows));await assertFails(buy(second,rows));
    const final=(await getDocFromServer(doc(second,view))).data();
    assert.deepEqual(final.frames.map(r=>r.frameId),['FRAME_03','FRAME_05']);
    assert.deepEqual(final.diamondGifts,received.diamondGifts);
    assert.deepEqual(final.idGifts,received.idGifts);
    assert.equal((await db.doc(walletGiftPath).get()).data().balance,150);
    assert.equal((await db.doc(base).get()).data().balances.earnedDiamonds,0);
    assert.deepEqual((await db.doc(walletPath).get()).data(),await readWallet());
    assert.equal((await purchaseStore('FRAME_05')).replayed,true);
  }finally{await install(originalRules);}
});

test('05 league card peer uses the existing friend transaction and standings survive unrelated account revisions',async()=>{
  const initial=await seedFriendActionFixture();
  await db.doc('deda_social_profiles/'+peerId).update({avatarStyle:1,frameStyle:0,backgroundStyle:0,level:1,badges:[]});
  const peerTasks=[{claimKey:'2026-11-01|long_trip',dayId:'2026-11-01',
    taskId:'long_trip',completedMs:claimMs-10,claimedMs:claimMs-9}];
  const docs=await buildLeagueCandidate({store,uid,weekId,peerTasks});
  const ranking='deda_weekly_direct_weeks/'+weekId;
  const seed=db.batch();for(const [p,v] of Object.entries(docs))seed.set(db.doc(p),v);await seed.commit();
  const originalRules=readFileSync('firestore.rules','utf8');
  const rules=generateLeagueCandidateRules(generateFriendCandidateRules(originalRules));
  const local=await initializeTestEnvironment({projectId,firestore:{rules}});
  try{
    const c=(id=uid)=>local.authenticatedContext(id,{firebase:{sign_in_provider:'password'}}).firestore();
    const owner=c(),second=c();
    const proof=(await getDocFromServer(doc(owner,ranking))).data();
    const score=(await getDocFromServer(doc(owner,ranking+'/scores/'+peerId))).data();
    const peer=(await getDocFromServer(doc(owner,'deda_social_profiles/'+peerId))).data();
    assert.equal(proof.rows.find(r=>r.publicId===peerId).ownerUid,peer.ownerUid);
    assert.equal(score.displayName,peer.displayName);
    const commit=(actor,next,omit='')=>{
      const batch=writeBatch(actor);
      for(const p of [acctView,acctSource,base+'/accountHistory/'+next.revision])
        if(p!==omit)batch.set(doc(actor,p),next);
      if(next.friends.length)batch.set(doc(actor,friendGraphPath),next.friends[0]);
      else batch.delete(doc(actor,friendGraphPath));
      return batch.commit();
    };
    const removed={...initial,revision:2,friends:[]};
    await assertSucceeds(commit(owner,removed));
    const pending={...removed,revision:3,friends:[{pairKey:[uid,other].sort().join('__'),
      members:[uid,other],requesterUid:uid,recipientUid:other,requesterPublicId:original,
      recipientPublicId:peerId,requesterName:initial.profile.displayName,recipientName:peer.displayName,
      status:'pending',requestRevision:3}]};
    await assertFails(commit(owner,pending,acctSource));
    await assertFails(commit(c(other),pending));
    await assertFails(commit(owner,{...pending,league:[]}));
    await assertSucceeds(commit(owner,pending));await assertFails(commit(second,pending));
    assert.deepEqual((await getDocFromServer(doc(second,acctView))).data(),pending);
    assert.deepEqual((await getDocFromServer(doc(second,friendGraphPath))).data(),pending.friends[0]);
    assert.deepEqual((await getDocFromServer(doc(second,ranking))).data(),proof);
    assert.deepEqual((await getDocFromServer(doc(second,ranking+'/scores/'+peerId))).data(),score);
    assert.equal((await db.doc('users/'+other).get()).exists,false);
    assert.deepEqual(pending.tasks,initial.tasks);assert.deepEqual(pending.league,initial.league);
  }finally{await local.cleanup();}
});
