import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {assertFails,assertSucceeds,initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {collection,doc,getDocFromServer,getDocs,query,setDoc,updateDoc,where} from 'firebase/firestore';

test('Spark preserves canonical Google friendships without any peer-private access',async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  const file=name=>readFileSync('qa/stage03/'+name,'utf8');
  const marker='match /databases/{database}/documents {';
  const rules=file('firestore.lab-candidate.rules').replace(marker,()=>marker+'\n'+
    file('google-existing-home-read.rules.inc')+'\n'+file('google-spark-friendship.rules.inc'));
  const env=await initializeTestEnvironment({projectId:'demo-deda-same-home',firestore:{rules}});
  const a='spark-friend-a',b='spark-friend-b',c='spark-friend-c';
  const ids={[a]:'@DEDA-H5Q7J2',[b]:'@DEDA-N5M8T3',[c]:'@DEDA-R3N9A8'};
  const client=(uid,provider='google.com')=>env.authenticatedContext(uid,{
    firebase:{sign_in_provider:provider},
  }).firestore();
  const ida=a+'__'+b,path='deda_friendships/'+ida;
  const pending={pairKey:ida,members:[a,b],requesterUid:a,recipientUid:b,
    requesterPublicId:ids[a],recipientPublicId:ids[b],requesterName:a,recipientName:b,
    status:'pending',requestRevision:1};
  try {
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      for(const uid of [a,b,c]){
        const publicId=ids[uid];
        await setDoc(doc(db,'deda_sessions',uid),{uid,accountKey:'google:'+uid});
        await setDoc(doc(db,'deda_google_original_ids',uid),{publicId});
        await setDoc(doc(db,'deda_share_ids',publicId),{publicId,ownerUid:uid,
          kind:'personal',active:true,displayName:uid});
        await setDoc(doc(db,'deda_lab_uid_authority',uid,'account','current'),{uid,private:true});
      }
    });
    const aa=client(a),bb=client(b),cc=client(c);
    assert.equal((await assertSucceeds(getDocFromServer(doc(aa,path)))).exists(),false);
    await assertFails(getDocFromServer(doc(cc,path)));
    await assertFails(setDoc(doc(bb,path),pending));
    await assertFails(setDoc(doc(aa,path),{...pending,recipientPublicId:ids[c]}));
    await assertFails(setDoc(doc(aa,'deda_friendships',b+'__'+a),{...pending,pairKey:b+'__'+a}));
    await assertFails(setDoc(doc(client(a,'password'),path),pending));
    await assertSucceeds(setDoc(doc(aa,path),pending));
    await assertFails(getDocFromServer(doc(cc,path)));
    await assertFails(getDocFromServer(doc(aa,'deda_lab_uid_authority',b,'account','current')));
    await assertFails(getDocs(collection(aa,'deda_friendships')));
    const participant=await assertSucceeds(getDocs(query(collection(bb,'deda_friendships'),
      where('members','array-contains',b))));
    assert.equal(participant.docs[0].id,ida);
    await assertFails(updateDoc(doc(aa,path),{status:'accepted'}));
    await assertFails(updateDoc(doc(bb,path),{status:'accepted',requestRevision:2}));
    await assertSucceeds(updateDoc(doc(bb,path),{status:'accepted'}));
    await assertFails(updateDoc(doc(cc,path),{status:'removed'}));
    await assertSucceeds(updateDoc(doc(aa,path),{status:'removed'}));
    await assertFails(setDoc(doc(aa,path),pending));
    await assertSucceeds(setDoc(doc(aa,path),{...pending,requestRevision:2}));
    assert.equal((await getDocFromServer(doc(bb,path))).data().status,'pending');
    await assertSucceeds(updateDoc(doc(bb,path),{status:'rejected'}));
    assert.equal((await getDocFromServer(doc(aa,path))).data().requestRevision,2);
  } finally {await env.cleanup();}
});
