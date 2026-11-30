import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {before, after, test} from 'node:test';
import {initializeTestEnvironment, assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import {collection, doc, getDocFromServer, getDocsFromServer, query, where, setDoc, updateDoc, deleteDoc} from 'firebase/firestore';

const projectId='demo-deda-live-handoff';
const path='deda_daily_published_task_slots';
let env, member, stranger, signedOut;
before(async()=>{
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.DEDA_HANDOFF_RULES) throw Error('EMULATOR_ONLY');
  env=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync(process.env.DEDA_HANDOFF_RULES,'utf8')}});
  await env.withSecurityRulesDisabled(async ctx=>{
    await setDoc(doc(ctx.firestore(),path,'open_map'),{effectiveDay:'2026-12-01',rewardsEnabled:false,titleAr:'افتح الخريطة'});
  });
  member=env.authenticatedContext('synthetic-member',{firebase:{sign_in_provider:'password'}}).firestore();
  stranger=env.authenticatedContext('synthetic-other',{firebase:{sign_in_provider:'password'}}).firestore();
  signedOut=env.unauthenticatedContext().firestore();
});
after(async()=>{if(env) await env.cleanup();});
test('existing authenticated users can read public config and the day query',async()=>{
  for(const db of [member,stranger]){
    const row=await assertSucceeds(getDocFromServer(doc(db,path,'open_map')));
    assert.equal(row.data().rewardsEnabled,false);
    const rows=await assertSucceeds(getDocsFromServer(query(collection(db,path),where('effectiveDay','==','2026-12-01'))));
    assert.equal(rows.size,1);
  }
});
test('signed-out clients cannot read or list config',async()=>{
  await assertFails(getDocFromServer(doc(signedOut,path,'open_map')));
  await assertFails(getDocsFromServer(collection(signedOut,path)));
});
test('no ordinary client can create edit delete or enable rewards',async()=>{
  for(const db of [member,stranger,signedOut]){
    await assertFails(setDoc(doc(db,path,'forged'),{rewardsEnabled:true}));
    await assertFails(updateDoc(doc(db,path,'open_map'),{rewardsEnabled:true}));
    await assertFails(deleteDoc(doc(db,path,'open_map')));
  }
});
