import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {assertFails,assertSucceeds,initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {Timestamp,doc,getDocFromServer,setDoc,writeBatch,serverTimestamp} from 'firebase/firestore';
import checkout from '../../qa/stage03/uid-ownership-projection.cjs';

test('Spark rules enforce the original atomic 1000-diamond frame debit for ordinary Google',async()=>{
  assert.equal(process.env.GCLOUD_PROJECT,'demo-deda-same-home');
  assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  const projectId='demo-deda-same-home',uid='spark-checkout-owner-example',other='spark-checkout-other-example';
  const original='@DEDA-J7P9X2',base='deda_lab_uid_authority/'+uid;
  const store={projectId,db:{projectId}};
  const file=name=>readFileSync('qa/stage03/'+name,'utf8');
  const marker='match /databases/{database}/documents {';
  const enrollment=file('google-first-session.rules.inc')
    .replace("request.auth.uid == googleUid","request.auth.uid == googleUid && ordinaryGoogleLabPrincipal(googleUid)")
    .replace("return request.auth != null && request.auth.uid == uid","return ordinaryGoogleLabPrincipal(uid)");
  const originalRules=file('firestore.lab-candidate.rules').replace(marker,()=>marker+'\n'+
    file('google-existing-home-read.rules.inc')+'\n'+file('google-spark-gift-claim.rules.inc')+
    '\n'+file('google-spark-friendship.rules.inc')+'\n'+file('google-spark-store-bootstrap.rules.inc')+'\n'+enrollment);
  const rules=checkout.generateOrdinarySparkStoreRules({uid,original,originalRules,store});
  const env=await initializeTestEnvironment({projectId,firestore:{rules}});
  const client=(id,provider='google.com')=>env.authenticatedContext(id,{
    firebase:{sign_in_provider:provider},
  }).firestore();
  const inv={format:1,uid,revision:1,complete:true,frames:[],idGifts:[],diamondGifts:[]};
  const balance='deda_diamond_gift_balances/'+original;
  const wallet=base+'/wallet/current';
  const baseline={format:1,uid,complete:true,sourceKind:'synthetic-lab-wallet-v1',
    originalId:original,accountRevision:1,inventoryRevision:1,progressVersion:1,
    giftResidual:300,managerPersonal:0,hasManagerPersonal:false};
  const auth={uid,token:{firebase:{sign_in_provider:'google.com'}}};
  const now=Timestamp.fromMillis(Date.now()-1000);
  let staged;
  const purchase='FRAME_03';
  const db=client(uid);
  try {
    await env.withSecurityRulesDisabled(async ctx=>{
      const root=ctx.firestore();
      for(const [path,data] of [
        ['deda_sessions/'+uid,{uid,accountKey:'google:'+uid}],
        ['users/'+uid,{accountKey:'google:'+uid,authMethod:'google.com',accountType:'user',sharePersonalId:original}],
        ['deda_google_original_ids/'+uid,{publicId:original}],
        ['deda_share_ids/'+original,{publicId:original,ownerUid:uid,kind:'personal',active:true}],
        [base,{format:1,accountKey:uid,version:1,initializedBy:'a'.repeat(64),
          balances:{points:42,coins:0,xp:0,earnedDiamonds:800}}],
        [base+'/account/current',{format:1,uid,revision:1,complete:true,
          profile:{originalId:original,activeId:original,fixedColor:null,displayName:'Spark buyer'},
          friends:[],tasks:[],league:[]}],
        [base+'/inventory/current',inv],[base+'/inventorySources/current',inv],
        [base+'/inventoryHistory/1',inv],[balance,{publicId:original,ownerUid:uid,balance:300}],
        ['deda_native_account_cosmetics/'+original,{originalId:original,ownedFrames:[],pendingFrames:[]}],
      ])await setDoc(doc(root,path),data);
      staged=async()=>{
        const writes=new Map();
        const fake={...store,runTransaction:fn=>fn({
          get:async path=>(await getDocFromServer(doc(root,path))).data()??null,
          set:(path,data)=>writes.set(path,data),
        })};
        const result=await checkout.purchaseOrdinaryGoogleFrame({store:fake,auth,frameId:purchase,now});
        assert.equal(result.replayed,false);
        assert.deepEqual(result.payment,{earnedDiamonds:800,giftedDiamonds:200,managerDiamonds:0});
        return writes;
      };
      // Make the existing derived wallet using normal Spark client security,
      // then capture the original transaction plan; capture does not commit it.
      await assertFails(setDoc(doc(db,wallet),{...baseline,giftResidual:3000}));
      await assertSucceeds(setDoc(doc(db,wallet),baseline));
      let plan;
      if(process.env.DEDA_SPARK_DART_QA){
        const read=async path=>(await getDocFromServer(doc(root,path))).data();
        const payload={frameId:purchase,createdMs:now.toMillis(),progress:await read(base),
          inventory:await read(base+'/inventory/current'),account:await read(base+'/account/current'),
          wallet:await read(wallet),gift:await read(balance),native:await read('deda_native_account_cosmetics/'+original)};
        const output=execFileSync('python3',['qa/stage03/emit-ordinary-spark-dart-plan.py'],
          {input:JSON.stringify(payload)+'\n',encoding:'utf8',timeout:30000});
        plan=new Map(Object.entries(JSON.parse(output,(_key,value)=>
          value && typeof value==='object' && '__timestampMs' in value
            ? Timestamp.fromMillis(value.__timestampMs) : value)));
        assert.deepEqual(Object.fromEntries(plan),Object.fromEntries(await staged()));
        console.log('PASS_REAL_DART_STORE_PLAN_EQUALS_CANONICAL_RECEIPT_BATCH');
      }else{
        plan=await staged();
      }
      const apply=async (client,changes=()=>{},omit=null)=>{
        const writes=new Map([...plan].map(([path,data])=>[path,{...data}]));
        changes(writes);
        const batch=writeBatch(client);
        for(const [path,data] of writes)if(path!==omit)batch.set(doc(client,path),data);
        await batch.commit();
      };
      await assertFails(apply(client(other)));
      await assertFails(apply(client(uid,'password')));
      await assertFails(apply(db,()=>{},balance));
      await assertFails(apply(db,w=>{w.get(base+'/framePurchases/'+purchase).cost=1;}));
      await assertSucceeds(apply(db));
      await assertFails(apply(db));
      assert.equal((await getDocFromServer(doc(root,balance))).data().balance,100);
      const state=(await getDocFromServer(doc(root,base))).data();
      assert.deepEqual(state.balances,{points:42,coins:0,xp:0,earnedDiamonds:0});
      const owned=(await getDocFromServer(doc(db,base+'/inventory/current'))).data();
      assert.equal(owned.frames.length,1);
      assert.equal(owned.frames[0].frameId,purchase);
    });
    const fresh='spark-store-fresh-synthetic', freshId='@DEDA-H2R3T4';
    const freshDb=client(fresh), freshRoot='deda_lab_uid_authority/'+fresh;
    await setDoc(doc(freshDb,'deda_sessions',fresh),{
      uid:fresh,accountKey:'google:'+fresh,signedInAt:serverTimestamp(),lastSeenAt:serverTimestamp(),
    });
    const enroll=async balanceAmount=>{
      const now=serverTimestamp();
      const b=writeBatch(freshDb);
      const empty={...inv,uid:fresh};
      const rows={
        ['deda_google_original_ids/'+fresh]:{publicId:freshId},
        ['users/'+fresh]:{accountKey:'google:'+fresh,accountType:'user',name:'Spark first',
          sharePersonalId:freshId,authMethod:'google.com',createdAt:now,updatedAt:now},
        ['deda_share_ids/'+freshId]:{publicId:freshId,kind:'personal',displayName:'Spark first',
          ownerUid:fresh,active:true,createdAt:now,updatedAt:now},
        [freshRoot]:{format:1,accountKey:fresh,version:1,
          initializedBy:'7883987d19faf24a2b35f3c162b4efcc98ab4da068b1ecb23a12659d5c9ab42e',
          balances:{points:0,coins:0,xp:0,earnedDiamonds:0}},
        [freshRoot+'/account/current']:{format:1,uid:fresh,revision:1,complete:true,
          profile:{displayName:'Spark first',originalId:freshId,activeId:freshId,fixedColor:null},
          friends:[],tasks:[],league:[]},
        [freshRoot+'/inventory/current']:empty,[freshRoot+'/inventorySources/current']:empty,
        [freshRoot+'/inventoryHistory/1']:empty,
        ['deda_native_account_cosmetics/'+freshId]:{originalId:freshId,ownedFrames:[],pendingFrames:[]},
        ['deda_diamond_gift_balances/'+freshId]:{publicId:freshId,ownerUid:fresh,
          balance:balanceAmount,createdAt:now,updatedAt:now},
      };
      for(const [path,data] of Object.entries(rows))b.set(doc(freshDb,path),data);
      await b.commit();
    };
    await assertFails(enroll(1000));
    await assertSucceeds(enroll(0));
    await assertFails(enroll(0));
    assert.equal((await getDocFromServer(doc(freshDb,'deda_diamond_gift_balances',freshId))).data().balance,0);
    assert.deepEqual((await getDocFromServer(doc(freshDb,freshRoot+'/inventory/current'))).data().frames,[]);
  } finally {await env.cleanup();}
});
