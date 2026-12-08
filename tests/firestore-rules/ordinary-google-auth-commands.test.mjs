// Real Auth emulator token verification, no Google service/account needed.
// Run with both emulators and Firebase Admin installed in this test workspace.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {serveOrdinaryGoogleCommands} from '../../qa/stage03/ordinary-google-loopback.mjs';
import {bindOrdinaryGoogleCommands} from '../../qa/stage03/ordinary-google-commands.mjs';

const admin = createRequire(process.env.DEDA_TEST_ADMIN_PACKAGE || import.meta.url);
const {initializeApp,deleteApp}=admin('firebase-admin/app');
const {getAuth}=admin('firebase-admin/auth');
const projectId='demo-deda-same-home';
const authEndpoint=()=>'http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST;
async function localAuth(path, body){
  const response=await fetch(authEndpoint()+'/identitytoolkit.googleapis.com/v1/'+path+'?key=demo',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
  });
  const json=await response.json();
  assert.equal(response.status,200,JSON.stringify(json.error??{}));
  return json;
}
test('section command actor comes only from verified Google Auth emulator session',async()=>{
  assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  const app=initializeApp({projectId},'ordinary-demo-command-auth');
  const authSdk=getAuth(app);
  try {
    const asGoogle=await localAuth('accounts:signInWithIdp',{
      requestUri:'http://127.0.0.1',returnSecureToken:true,
      postBody:new URLSearchParams({
        providerId:'google.com',id_token:JSON.stringify({sub:'synthetic-google-demo-id',
          email:'ordinary-gateway@example.test',email_verified:true,name:'Test user'}),
      }).toString(),
    });
    const asPassword=await localAuth('accounts:signUp',{
      email:'ordinary-password@example.test',password:'Synthetic_Not_Real_2026',returnSecureToken:true,
    });
    const observed=[];
    const store={projectId,db:{projectId},runTransaction:async action=>{
      return action({get:async path=>{observed.push(path);return null;}});
    }};
    const clockTimestamp=()=>({toMillis:()=>Date.UTC(2026,11,8,12)});
    assert.throws(()=>bindOrdinaryGoogleCommands({authSdk,store:{...store,projectId:'production'},clockTimestamp}),
      /commands-demo-only/);
    const dispatch=bindOrdinaryGoogleCommands({authSdk,store,clockTimestamp});
    const command={type:'buy-frame',frameId:'FRAME_03'};
    await assert.rejects(dispatch({idToken:'not-a-token',command}),/commands-sign-in-required/);
    await assert.rejects(dispatch({idToken:asPassword.idToken,command}),/commands-google-required/);
    await assert.rejects(dispatch({idToken:asGoogle.idToken,command:{...command,uid:'someone-else'}}),/commands-invalid/);
    await assert.rejects(dispatch({idToken:asGoogle.idToken,command:{...command,amount:0}}),/commands-invalid/);
    assert.deepEqual(observed,[]);
    // The valid token reaches the real purchase transaction as its own UID.
    // There is no inventory in this focused test and no simulated success.
    await assert.rejects(dispatch({idToken:asGoogle.idToken,command}),/invalid-state/);
    assert.deepEqual(observed,['deda_lab_uid_authority/'+asGoogle.localId]);
    await authSdk.updateUser(asGoogle.localId,{disabled:true});
    await assert.rejects(dispatch({idToken:asGoogle.idToken,command}),/commands-sign-in-required/);
    assert.equal(observed.length,1);
  } finally { await deleteApp(app); }
});

test('one live local Google session drives original friendship, store and gift ledgers',async()=>{
  assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
  const {getFirestore,Timestamp}=admin('firebase-admin/firestore');
  const app=initializeApp({projectId},'ordinary-demo-command-integration');
  const db=getFirestore(app);
  const stamp=Timestamp.fromMillis(Date.UTC(2026,11,8,12));
  let service;
  try {
    const sign = label => localAuth('accounts:signInWithIdp',{
      requestUri:'http://127.0.0.1',returnSecureToken:true,
      postBody:new URLSearchParams({providerId:'google.com',
        id_token:JSON.stringify({sub:'local-google-'+label,email:label+'@example.test',
          email_verified:true,name:label}),
      }).toString(),
    });
    const [a,b]=await Promise.all([sign('demo-member-one'),sign('demo-member-two')]);
    const pa='@DEDA-G4Z7K3',pb='@DEDA-V8M3Q5',giftId='SyntheticGiftUID0020';
    const root=uid=>'deda_lab_uid_authority/'+uid;
    const doc=p=>db.doc(p);
    const put=(p,value)=>doc(p).set(value);
    const get=async p=>(await doc(p).get()).data();
    for(const [user,id,earned] of [[a,pa,950],[b,pb,0]]){
      const uid=user.localId,accountKey='google:'+uid,name=user.displayName;
      await put('deda_sessions/'+uid,{uid,accountKey});
      await put('users/'+uid,{accountKey,name,sharePersonalId:id,accountType:'user',authMethod:'google.com'});
      await put('deda_google_original_ids/'+uid,{publicId:id});
      await put('deda_share_ids/'+id,{ownerUid:uid,publicId:id,kind:'personal',active:true});
      await put(root(uid),{format:1,accountKey:uid,version:1,initializedBy:'a'.repeat(64),
        balances:{points:0,coins:0,xp:0,earnedDiamonds:earned}});
      await put(root(uid)+'/account/current',{format:1,uid,revision:1,complete:true,
        profile:{originalId:id,activeId:id,fixedColor:null,displayName:name},friends:[],tasks:[],league:[]});
      const inv={format:1,uid,revision:1,complete:true,frames:[],idGifts:[],
        diamondGifts:uid===a.localId?[{giftId,uid,sourceType:'admin',weekId:null,amount:150,
          status:'pending',createdMs:stamp.toMillis(),receivedMs:null}]:[]};
      for(const path of ['/inventory/current','/inventorySources/current','/inventoryHistory/1']){
        await put(root(uid)+path,inv);
      }
      await put('deda_native_account_cosmetics/'+id,{originalId:id,ownedFrames:[],pendingFrames:[]});
    }
    const manager='local-demo-manager';
    await put('deda_diamond_gifts/'+giftId,{giftId,sourceType:'admin',adminUid:manager,
      targetPublicId:pa,amount:150,status:'pending',createdAt:stamp});
    await put('admin_audit/'+giftId,{action:'diamond_gift_created',sourceCollection:'deda_diamond_gifts',
      sourceId:giftId,adminUid:manager,adminRole:'general_manager',amount:150,createdAt:stamp});
    const store={projectId,db:{projectId},runTransaction:action=>db.runTransaction(tx=>action({
      get:async p=>(await tx.get(doc(p))).data()??null,
      set:(p,v)=>tx.set(doc(p),v),delete:p=>tx.delete(doc(p)),
    }))};
    service=await serveOrdinaryGoogleCommands({authSdk:getAuth(app),store,clockTimestamp:()=>stamp},{port:0});
    assert.equal(service.address().address,'127.0.0.1');
    const press=async (user,command)=>{
      const response=await fetch('http://127.0.0.1:'+service.address().port+'/section-command',{
        method:'POST',headers:{authorization:'Bearer '+user.idToken,'content-type':'application/json'},
        body:JSON.stringify(command),
      });
      const data=await response.json();
      if(!response.ok)throw Error(data.error);
      return data;
    };
    const friend={type:'friend',action:'send',peerUid:b.localId,peerPublicId:pb,requestRevision:null};
    const requested=await press(a,friend);
    await press(b,{...friend,action:'accept',peerUid:a.localId,peerPublicId:pa,
      requestRevision:requested.relation.requestRevision});
    assert.equal((await get(root(a.localId)+'/account/current')).friends[0].status,'accepted');
    const gift={type:'claim-gift',giftId,weekId:null};
    await assert.rejects(press(b,gift),/command-held/);
    await assert.rejects(press({idToken:'not-a-token'},gift),/sign-in-required/);
    assert.equal((await press(a,gift)).balance,150);
    assert.equal((await press(a,gift)).replayed,true);
    assert.equal((await press(a,{type:'wallet-balance'})).balance,1100);
    const frame={type:'buy-frame',frameId:'FRAME_03'};
    assert.equal((await press(a,frame)).replayed,false);
    assert.equal((await press(a,frame)).replayed,true);
    assert.equal((await press(a,{type:'wallet-balance'})).balance,100);
    assert.equal((await get('deda_diamond_gift_balances/'+pa)).balance,100);
    assert.equal((await get(root(a.localId)+'/inventory/current')).frames.length,1);
    assert.deepEqual((await get(root(b.localId)+'/inventory/current')).frames,[]);
  } finally {
    if(service)await new Promise(resolve=>service.close(resolve));
    await db.terminate();
    await deleteApp(app);
  }
});
