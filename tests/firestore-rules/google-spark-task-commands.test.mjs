import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {assertFails,initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc,getDocFromServer,serverTimestamp,writeBatch,setDoc,updateDoc}
  from 'firebase/firestore';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import worker from '../../qa/stage03/uid-ownership-projection.cjs';
const projectId='demo-deda-same-home';
const read=(name)=>readFileSync('qa/stage03/'+name,'utf8');
const catalog=JSON.parse(read('traffic-reward-catalog.json'));

test('ordinary Google owner submits existing daily login and quiz commands; only the trusted worker writes rewards',async()=>{
  assert.equal(process.env.GCLOUD_PROJECT,projectId);
  for(const name of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST'])
    assert.match(process.env[name]??'',/^127\.0\.0\.1:\d+$/);
  const marker='match /databases/{database}/documents {';
  const enroll=read('google-first-session.rules.inc')
    .replace("request.auth.uid == googleUid", "request.auth.uid == googleUid && ordinaryGoogleLabPrincipal(googleUid)")
    .replace("return request.auth != null && request.auth.uid == uid", "return ordinaryGoogleLabPrincipal(uid)");
  const rules=read('firestore.lab-candidate.rules').replace(marker,()=>[marker,
    read('google-existing-home-read.rules.inc'),enroll,read('google-spark-task-commands.rules.inc')].join('\n'));
  const env=await initializeTestEnvironment({projectId,firestore:{rules}});
  const app=initializeApp({projectId},'deda-spark-ordinary-task-command-test');
  const db=getFirestore(app),auth=getAuth(app);
  const path=(uid)=>'deda_lab_uid_authority/'+uid;
  async function sign(label){
    const body={requestUri:'http://127.0.0.1',returnSecureToken:true,
      postBody:new URLSearchParams({providerId:'google.com',id_token:JSON.stringify({
        sub:'task-spark-'+label,email:label+'@example.test',email_verified:true,name:label
      })}).toString()};
    const response=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo',
      {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(response.status,200);
    const idToken=(await response.json()).idToken;
    const verified=await auth.verifyIdToken(idToken,true);
    return {uid:verified.uid,token:verified};
  }
  async function enrollFresh(client,uid,originalId,name){
    const owner='google:'+uid,n=serverTimestamp();
    await setDoc(doc(client,'deda_sessions/'+uid),{uid,accountKey:owner,signedInAt:n,lastSeenAt:n});
    const b=writeBatch(client);
    b.set(doc(client,'deda_google_original_ids/'+uid),{publicId:originalId});
    b.set(doc(client,'users/'+uid),{accountKey:owner,accountType:'user',name,sharePersonalId:originalId,
      authMethod:'google.com',createdAt:n,updatedAt:n});
    b.set(doc(client,'deda_share_ids/'+originalId),{publicId:originalId,ownerUid:uid,kind:'personal',
      displayName:name,active:true,createdAt:n,updatedAt:n});
    b.set(doc(client,path(uid)),{format:1,accountKey:uid,version:1,
      initializedBy:'7883987d19faf24a2b35f3c162b4efcc98ab4da068b1ecb23a12659d5c9ab42e',
      balances:{points:0,coins:0,xp:0,earnedDiamonds:0}});
    b.set(doc(client,path(uid)+'/inventory/current'),{format:1,uid,revision:1,complete:true,
      idGifts:[],diamondGifts:[],frames:[]});
    b.set(doc(client,path(uid)+'/account/current'),{format:1,uid,revision:1,complete:true,
      friends:[],league:[],tasks:[],profile:{displayName:name,originalId,activeId:originalId,fixedColor:null}});
    await b.commit();
  }
  try{
    const [a,b]=await Promise.all([sign('task-smoke-a'),sign('task-smoke-b')]);
    const client=(uid,provider='google.com')=>env.authenticatedContext(uid,{firebase:{sign_in_provider:provider}}).firestore();
    const ca=client(a.uid),cb=client(b.uid),readOwn=async (client,p)=>(await getDocFromServer(doc(client,p))).data();
    const ua=path(a.uid),ub=path(b.uid);
    await Promise.all([enrollFresh(ca,a.uid,'@DEDA-DJ5W2V','Ordinary A'),enrollFresh(cb,b.uid,'@DEDA-DK6X3W','Ordinary B')]);
    const now=()=>Date.now();
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Baghdad',year:'numeric',
      month:'2-digit',day:'2-digit'}).format(now());
    const cmd=(action,target,choice=null,selection=null)=>({format:1,uid:a.uid,
      dayId:day,action,target,choice,selection,createdAt:serverTimestamp()});
    const id=(action,target)=>worker.dailyCommandId(day,action,target);
    const act=(proof,commandId)=>worker.executeOrdinaryGoogleTaskCommand({store,auth:proof,commandId,nowMs:now(),catalog});
    const store={projectId,db:{projectId},runTransaction:f=>db.runTransaction(tx=>f({
      get:async p=>(await tx.get(db.doc(p))).data()??null,
      set:(p,v)=>tx.set(db.doc(p),v),
    }))};
    const request=(action,target)=>ua+'/taskCommands/'+id(action,target);
    const login=request('login','login');
    await assertFails(setDoc(doc(cb,login),cmd('login','login')));
    await assertFails(setDoc(doc(client(a.uid,'password'),login),cmd('login','login')));
    await assertFails(setDoc(doc(ca,login),{...cmd('login','login'),points:999}));
    await assertFails(setDoc(doc(ca,request('claim','login')),cmd('claim','login')));
    await assertFails(updateDoc(doc(ca,ua),{'balances.points':999}));
    await setDoc(doc(ca,login),cmd('login','login'));
    await assertFails(updateDoc(doc(ca,login),{target:'else'}));
    const lon=id('login','login');
    const response=ua+'/taskResponses/'+lon;
    await assertFails(setDoc(doc(ca,response),{accepted:true,pointsDelta:999}));
    await assert.rejects(act(b,lon),/task-command-missing/);
    await assert.rejects(act({...a,token:{firebase:{sign_in_provider:'password'}}},lon),/ordinary-google-provider/);
    const [first,duplicate]=await Promise.all([act(a,lon),act(a,lon)]);
    assert.deepEqual(first,duplicate);
    assert.equal(first.pointsDelta,10);
    assert.equal((await readOwn(ca,ua)).balances.points,10);
    assert.deepEqual(await readOwn(ca,response),first);
    await assertFails(readOwn(cb,response));
    const questions=Object.keys(catalog.answers).filter(q=>!/_v[2-5]$/.test(q)).slice(0,5);
    await setDoc(doc(ca,request('quiz_open','quiz')),cmd('quiz_open','quiz',null,questions));
    const quiz=await act(a,id('quiz_open','quiz'));
    assert.deepEqual(quiz.questionIds,questions);
    const [correct,incorrect]=questions;
    await setDoc(doc(ca,request('answer',correct)),cmd('answer',correct,catalog.answers[correct]));
    const credit=await act(a,id('answer',correct));
    assert.equal(credit.pointsDelta,5);
    assert.deepEqual(await act(a,id('answer',correct)),credit);
    await setDoc(doc(ca,request('answer',incorrect)),cmd('answer',incorrect,(catalog.answers[incorrect]+1)%4));
    assert.equal((await act(a,id('answer',incorrect))).pointsDelta,0);
    await assertFails(updateDoc(doc(ca,request('answer',incorrect)),{choice:catalog.answers[incorrect]}));
    for(const target of questions.slice(2)){
      await setDoc(doc(ca,request('answer',target)),cmd('answer',target,catalog.answers[target]));
      assert.equal((await act(a,id('answer',target))).pointsDelta,5);
    }
    const full=await readOwn(ca,ua+'/dailyQuiz/'+day);
    assert.equal(Object.keys(full.answers).length,5);
    assert.equal(full.correctIds.length,4);
    assert.equal((await readOwn(client(a.uid),ua)).balances.points,30);
    assert.equal((await readOwn(cb,ub)).balances.points,0);
    await assertFails(readOwn(cb,ua+'/dailyQuiz/'+day));
    assert.equal((await readOwn(ca,ua+'/account/current')).profile.originalId,'@DEDA-DJ5W2V');
    const mirror=await db.doc(ua+'/accountSources/current').get();
    assert.equal(mirror.exists,false);
    assert.equal((await db.collection(ua+'/events').get()).size,5);
  }finally{
    await env.cleanup();
    await db.terminate();
    await deleteApp(app);
  }
});
