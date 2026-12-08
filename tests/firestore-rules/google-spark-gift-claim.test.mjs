import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {assertFails,assertSucceeds,initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {Timestamp,doc,getDocFromServer,serverTimestamp,setDoc,writeBatch} from 'firebase/firestore';

test('ordinary account collects an existing admin gift and a weekly prize using Spark rules alone',async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  const file=name=>readFileSync('qa/stage03/'+name,'utf8');
  const marker='match /databases/{database}/documents {';
  const rules=file('firestore.lab-candidate.rules').replace(marker,()=>marker+'\n'+
    file('google-existing-home-read.rules.inc')+'\n'+file('google-spark-gift-claim.rules.inc'));
  const env=await initializeTestEnvironment({projectId:'demo-deda-same-home',firestore:{rules}});
  const owner='spark-ordinary-owner-example',other='spark-ordinary-other-example';
  const publicId='@DEDA-G4Z7K3',week='2026-10-31';
  const adminId='SyntheticGiftUID0101', weeklyId='deda-weekly-'+week+'-'+publicId.slice(1);
  const base='deda_lab_uid_authority/'+owner;
  const paths={wallet:'deda_diamond_gift_balances/'+publicId,view:base+'/inventory/current',
    source:base+'/inventorySources/current'};
  const receipt=id=>'deda_diamond_gifts/'+id;
  const gift=(id,amount,sourceType)=>({giftId:id,targetPublicId:publicId,sourceType,amount,
    status:'pending',createdAt:Timestamp.fromMillis(Date.now()-60000),
    adminUid:sourceType==='admin'?'synthetic-general-manager':'deda-weekly-league-system'});
  const g1=gift(adminId,75,'admin'),g2=gift(weeklyId,250,'weekly_league');
  const row=(g,claimed=null)=>({giftId:g.sourceType==='admin'?g.giftId:'deda-weekly-'+week+'-'+owner,
    uid:owner,sourceType:g.sourceType,weekId:g.sourceType==='admin'?null:week,amount:g.amount,
    status:claimed===null?'pending':'received',createdMs:g.createdAt.toMillis(),
    receivedMs:claimed?.toMillis()??null});
  const clean={format:1,uid:owner,revision:1,complete:true,frames:[],idGifts:[],
    diamondGifts:[row(g1),row(g2)]};
  const client=(uid,provider='google.com')=>env.authenticatedContext(uid,{
    firebase:{sign_in_provider:provider},
  }).firestore();
  const db=client(owner);
  async function claim(client,g,before,old,alter=()=>{},skip=null) {
    const time=Timestamp.fromMillis(Date.now()-1000);
    const r=row(g);
    const next={...before,revision:before.revision+1,diamondGifts:
      [...before.diamondGifts.filter(x=>x.giftId!==r.giftId),row(g,time)]};
    const wallet={...(old??{publicId,ownerUid:owner,createdAt:serverTimestamp()}),
      balance:(old?.balance??0)+g.amount,lastClaimGiftId:g.giftId,updatedAt:serverTimestamp()};
    const writes={
      [receipt(g.giftId)]:{...g,status:'received',claimedAt:time},
      [paths.view]:next,[paths.source]:{...next},[base+'/inventoryHistory/'+next.revision]:{...next},
      [paths.wallet]:wallet,
    };
    alter(writes);
    const batch=writeBatch(client);
    for(const [path,data] of Object.entries(writes))if(path!==skip)batch.set(doc(client,path),data);
    await batch.commit();
  }
  async function read(path,who=db){return (await getDocFromServer(doc(who,path))).data();}
  try {
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      for(const [path,data] of [
        ['deda_sessions/'+owner,{uid:owner,accountKey:'google:'+owner}],
        ['deda_sessions/'+other,{uid:other,accountKey:'google:'+other}],
        ['deda_google_original_ids/'+owner,{publicId}],
        ['deda_google_original_ids/'+other,{publicId:'@DEDA-V8M3Q5'}],
        [receipt(adminId),g1],[receipt(weeklyId),g2],
        [paths.view,clean],[paths.source,clean],[base+'/inventoryHistory/1',clean],
      ])await setDoc(doc(db,path),data);
    });
    await assertFails(claim(client(other),g1,clean,null));
    await assertFails(claim(client(owner,'password'),g1,clean,null));
    await assertFails(claim(db,g1,clean,null,()=>{},paths.source));
    await assertFails(claim(db,g1,clean,null,()=>{},base+'/inventoryHistory/2'));
    await assertFails(claim(db,g1,clean,null,w=>{w[paths.wallet].balance=750;}));
    await assertFails(claim(db,g1,clean,null,w=>{w[paths.view].frames=[{frameId:'FRAME_03'}];}));
    await assertSucceeds(claim(db,g1,clean,null));
    assert.equal((await read(paths.wallet)).balance,75);
    await assertFails(claim(db,g1,clean,null));
    const first=await read(paths.view),wallet=await read(paths.wallet);
    assert.equal(first.revision,2);
    await assertSucceeds(claim(db,g2,first,wallet));
    assert.equal((await read(paths.wallet)).balance,325);
    assert.ok((await read(paths.view)).diamondGifts.every(g=>g.status==='received'));
    await assertFails(read(paths.wallet,client(other)));
  } finally {await env.cleanup();}
});
