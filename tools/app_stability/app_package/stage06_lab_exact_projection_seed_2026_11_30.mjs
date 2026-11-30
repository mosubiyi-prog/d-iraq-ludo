// Point 06: fixed synthetic projections, never production or real balance writes.
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase/app';
import {initializeAuth,inMemoryPersistence,signInWithEmailAndPassword,getIdTokenResult} from 'firebase/auth';
import {initializeFirestore,memoryLocalCache,doc,getDocFromServer,runTransaction,Timestamp,setLogLevel} from 'firebase/firestore';
const projectId='deda-qa-uid-lab-20261108',uid='PLmG06Uhhheef1hDE2MLfX6DEpg2',email='deda-qa-test@example.com';
const branch='refs/heads/deda-100451-owner-admin-session-safe-repair-2026-11-20';
const original='@DEDA-QA1234',peer='@DEDA-QA5678',other='synthetic-peer-001',pair=uid+'__'+other;
const key='2026-11-01|open_map',week='2026-10-31',completed=Date.UTC(2026,10,1,10),reached=completed+1;
const base='deda_lab_uid_authority/'+uid,ranking='deda_weekly_direct_weeks/'+week;
const relation={pairKey:pair,members:[uid,other],requesterUid:uid,recipientUid:other,requesterPublicId:original,recipientPublicId:peer,requesterName:'Synthetic QA',recipientName:'Synthetic peer',status:'accepted'};
const account={format:1,uid,revision:1,complete:true,profile:{displayName:'Synthetic QA',originalId:original,activeId:original,fixedColor:null},friends:[relation],tasks:[{claimKey:key,dayId:'2026-11-01',taskId:'open_map',completedMs:completed,claimedMs:reached}],league:[{weekId:week,claimedKeys:[key],completedTasks:1,weeklyXp:20}]};
const docs={
 ['deda_share_ids/'+peer]:{ownerUid:other,publicId:peer,kind:'personal',active:true},
 ['deda_social_profiles/'+peer]:{ownerUid:other,publicId:peer,displayName:'Synthetic peer',avatarStyle:1,frameStyle:0,backgroundStyle:0,level:1,badges:[]},
 ['deda_friendships/'+pair]:relation,
 [ranking]:{format:1,synthetic:true,complete:true,ownerUid:uid,weekId:week,accountRevision:1,rows:[{publicId:original,ownerUid:uid,activeId:original,displayName:'Synthetic QA',claimedKeys:[key],reachedMs:reached}]},
 [ranking+'/scores/'+original]:{weekId:week,weekStart:Timestamp.fromMillis(Date.UTC(2026,9,31,3)),publicId:original,displayName:'Synthetic QA',claimedKeys:[key],lastClaimKey:key,completedTasks:1,weeklyXp:20,updatedAt:Timestamp.fromMillis(reached)},
 ['deda_native_account_cosmetics/'+original]:{originalId:original,ownedFrames:['FRAME_03'],pendingFrames:[]},
};
const apps=[];let stage='guard';
function check(v){if(!v)throw Error('guard-or-shape');}
function normalize(v){if(v instanceof Timestamp)return {seconds:v.seconds,nanoseconds:v.nanoseconds};return Array.isArray(v)?v.map(normalize):v!==null&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,normalize(v[k])])):v;}
const same=(a,b)=>JSON.stringify(normalize(a))===JSON.stringify(normalize(b));
async function main(){
 check(process.env.GITHUB_REPOSITORY==='mosubiyi-prog/d-iraq-ludo'&&process.env.GITHUB_REF===branch&&process.env.GITHUB_EVENT_NAME==='push'&&!process.env.FIRESTORE_EMULATOR_HOST&&!process.env.FIREBASE_AUTH_EMULATOR_HOST&&!process.env.FIREBASE_EMULATOR_HUB);
 const cfg=JSON.parse(process.env.LAB_CONFIG||'');
 check(createHash('sha256').update(JSON.stringify(normalize(cfg))).digest('hex')==='705e70c89ef87374a56ed7cf1f31fc408050935b04a9b4120b8b11685872a323');
 const info=cfg.project_info,c=cfg.client[0],apiKey=c.api_key[0].current_key;
 check(info.project_id===projectId&&info.project_number==='180856267046'&&cfg.client.length===1&&c.client_info.mobilesdk_app_id==='1:180856267046:android:4c5670efc62169738121e7'&&c.client_info.android_client_info.package_name==='com.deda.qa.uiddevice'&&/^AIza[\w-]{35}$/.test(apiKey));
 const password=process.env.LAB_PASSWORD||'';check(password.length>=16);setLogLevel('silent');
 function make(name){const app=initializeApp({apiKey,projectId,authDomain:projectId+'.firebaseapp.com'},name);apps.push(app);return {auth:initializeAuth(app,{persistence:inMemoryPersistence}),db:initializeFirestore(app,{localCache:memoryLocalCache()})};}
 async function login(c){const {user}=await signInWithEmailAndPassword(c.auth,email,password);const t=await getIdTokenResult(user,true);check(user.uid===uid&&user.email===email&&!user.isAnonymous&&t.claims.aud===projectId&&t.claims.iss==='https://securetoken.google.com/'+projectId&&t.claims.sub===uid&&t.signInProvider==='password');}
 const a=make('point06-owner'),b=make('point06-independent'),u=make('point06-unsigned');await login(a);await login(b);
 async function read(c,p){const s=await getDocFromServer(doc(c.db,p));check(!s.metadata.fromCache&&!s.metadata.hasPendingWrites);return s.exists()?s.data():null;}
 stage='verify-protected-source';
 for(const c of [a,b]){check(same(await read(c,base+'/account/current'),account));const inv=await read(c,base+'/inventory/current');check(inv?.uid===uid&&inv.complete===true&&inv.revision===1&&inv.frames.length===1&&inv.frames[0].frameId==='FRAME_03'&&inv.frames[0].receipt.uid===uid&&inv.frames[0].receipt.cost===1000&&inv.frames[0].ownership.uid===uid&&inv.frames[0].ownership.receiptId===uid+'_FRAME_03');}
 const paths=Object.keys(docs);
 stage='exact-atomic-create-or-replay';
 const result=await runTransaction(a.db,async tx=>{
   const protectedAccount=await tx.get(doc(a.db,base+'/account/current'));check(protectedAccount.exists()&&same(protectedAccount.data(),account));
   const snapshots=[];for(const p of paths)snapshots.push(await tx.get(doc(a.db,p)));
   if(snapshots.every(s=>s.exists())){check(snapshots.every((s,i)=>same(s.data(),docs[paths[i]])));return 'already-exact';}
   check(snapshots.every(s=>!s.exists()));
   for(const p of paths)tx.set(doc(a.db,p),docs[p]);
   return 'created-six';
 });
 console.log('POINT06_FIXED_PROJECTION_RESULT',result);
 stage='readback-two-clients-and-unsigned-denial';
 for(const p of paths){for(const c of [a,b])check(same(await read(c,p),docs[p]));let denied=false;try{await read(u,p);}catch(e){denied=e.code==='permission-denied';}check(denied);}
 console.log('PASS_POINT06_EXACT_SIX_PROJECTIONS_TWO_CLIENTS_NO_REAL_AWARDS');
 console.log('POINT06_APP_RUNTIME_AND_MUTATION_AUTHORITY_NOT_PROVEN');
}
try{await main();}catch(e){console.log('BLOCK_POINT06_FIXED_PROJECTION',stage,typeof e.code==='string'&&/^[a-z0-9/-]{1,60}$/.test(e.code)?e.code:'guard-or-shape');process.exitCode=1;}finally{await Promise.allSettled(apps.map(deleteApp));}
