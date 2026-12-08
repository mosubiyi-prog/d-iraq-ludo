import assert from 'node:assert/strict';
import {test} from 'node:test';
import {makeCandidateSignedLabCallable} from '../../qa/stage03/ordinary-google-signed-callable-candidate.mjs';
import authority from '../../qa/stage03/ordinary-google-authority.cjs';

test('signed candidate holds by default, excludes production and accepts only the signed lab principal',async()=>{
  const envKeys=['GCLOUD_PROJECT','GOOGLE_CLOUD_PROJECT','DEDA_SIGNED_LAB_COMMANDS_AUTHORIZED',
    'FIREBASE_AUTH_EMULATOR_HOST','FIRESTORE_EMULATOR_HOST'];
  const previous=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
  try {
    for(const key of envKeys)delete process.env[key];
    const projectId=authority.LAB, uid='ordinary-google-a',peer='ordinary-google-b';
    const proof={uid,sub:uid,aud:projectId,iss:'https://securetoken.google.com/'+projectId,
      firebase:{sign_in_provider:'google.com'}};
    let options, transactions=0;
    const deps={
      onCall:(config,handler)=>{options=config;return handler;},
      HttpsError:Error,
      authSdk:{app:{options:{projectId}},verifyIdToken:async (token,checkRevoked)=>{
        assert.equal(checkRevoked,true);
        if(token!=='valid')throw Error('auth');
        return proof;
      }},
      store:{projectId,db:{projectId},runTransaction:async ()=>{
        transactions++;
        throw Error('no live transaction in this test');
      }},
      clockTimestamp:()=>({toMillis:()=>Date.UTC(2026,11,8)}),approvedUids:[uid,peer],
    };
    assert.throws(()=>makeCandidateSignedLabCallable(deps),/store-held/);
    process.env.DEDA_SIGNED_LAB_COMMANDS_AUTHORIZED='isolated-android-qa';
    process.env.GCLOUD_PROJECT='deda-25b88';
    assert.throws(()=>makeCandidateSignedLabCallable(deps),/store-held/);
    process.env.GCLOUD_PROJECT=projectId;
    const handle=makeCandidateSignedLabCallable(deps);
    assert.equal(options.enforceAppCheck,true);
    const request={auth:{uid},app:{appId:authority.SIGNED_ANDROID_APP_ID},
      rawRequest:{get:()=> 'Bearer valid'},data:{type:'capabilities'}};
    await assert.rejects(handle({...request,app:undefined}),/unauthenticated/);
    await assert.rejects(handle({...request,app:{appId:'wrong-app'}}),/failed-precondition/);
    await assert.rejects(handle({...request,auth:{uid:peer}}),/unauthenticated/);
    await assert.rejects(handle({...request,rawRequest:{get:()=> 'Bearer disabled'}}),/unauthenticated/);
    assert.deepEqual(await handle(request),{format:1,projectId,mode:'ordinary-google-protected',
      commands:['friend','wallet-balance','buy-frame','claim-gift']});
    await assert.rejects(handle({...request,data:{type:'buy-frame',frameId:'FRAME_03',uid:peer}}),/failed-precondition/);
    await assert.rejects(handle({...request,data:{type:'friend',peerUid:'outside-lab',peerPublicId:'@DEDA-J3T5P8',
      action:'send',requestRevision:null}}),/failed-precondition/);
    assert.equal(transactions,0);
    await assert.rejects(handle({...request,data:{type:'buy-frame',frameId:'FRAME_03'}}),/failed-precondition/);
    assert.equal(transactions,1);
    process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8080';
    await assert.rejects(handle(request),/failed-precondition/);
  } finally {
    for(const key of envKeys) {
      if(previous[key]===undefined)delete process.env[key];
      else process.env[key]=previous[key];
    }
  }
});
