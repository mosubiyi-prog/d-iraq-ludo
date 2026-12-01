'use strict';
// DEDA instruction 01 — lab only, no automatic execution, no Firestore,
// no user creation/deletion, no credentials stored. Transfer is not atomic.
// Source Google and alternate sign-in AND target password must all be
// freshly proven. Never supply ID tokens in chat, command arguments or logs.
// Requires existing authorized Firebase Admin ADC and functions dependencies.
// DEDA_VERIFIED_SOURCE_UID must come from the exact Firebase record; never infer missing characters.
// Default: read-only preflight. --apply: explicit operator consent plus proofs.
// A successful transfer is NOT proof that Google can access Firestore or
// that the signed APK is ready. Existing provider-specific rules remain intact.
// Mock checks run before commit: no-write preflight, missing alternate,
// exact transfer, rollback, wrong-UID proof. Live checks not executed.
async function transfer(auth, opts={}) {
  const SOURCE=opts.sourceUid, TARGET='PLmG06Uhhheef1hDE2MLfX6DEpg2';
  const fail=(code)=>{throw new Error(code);};
  if (typeof SOURCE !== 'string' || !/^b1pPwji[A-Za-z0-9]{15,40}$/.test(SOURCE) || SOURCE === TARGET) fail('BLOCK_EXACT_SOURCE_UID_REQUIRED');
  const getGoogle=u=>u.providerData.filter(p=>p.providerId==='google.com');
  const read=async()=>{
    const [s,t]=await Promise.all([auth.getUser(SOURCE),auth.getUser(TARGET)]);
    if(s.uid!==SOURCE||t.uid!==TARGET||s.disabled||t.disabled||t.email!=='deda-qa-test@example.com')fail('BLOCK_ACCOUNT_MISMATCH');
    if(!t.providerData.some(p=>p.providerId==='password'))fail('BLOCK_TARGET_PASSWORD_MISSING');
    const sg=getGoogle(s),tg=getGoogle(t);
    if(sg.length===0&&tg.length===1) return {s,t,already:true};
    if(sg.length!==1||tg.length!==0||!sg[0].uid)fail('BLOCK_UNEXPECTED_PROVIDER_STATE');
    const owner=await auth.getUserByProviderUid('google.com',sg[0].uid);
    if(owner.uid!==SOURCE)fail('BLOCK_GOOGLE_OWNER_MISMATCH');
    return {s,t,google:sg[0],already:false};
  };
  const initial=await read();
  if(initial.already) return {status:'TARGET_HAS_GOOGLE_SOURCE_DOES_NOT',verifiedTransfer:false};
  const alternatives=initial.s.providerData.filter(p=>p.providerId!=='google.com');
  if(!opts.apply)return {status:'PREFLIGHT_ONLY',sourceHasAlternateProvider:alternatives.length>0,targetHasPassword:true};
  if(!alternatives.length)fail('BLOCK_SOURCE_HAS_NO_ALTERNATE_PROVIDER');
  const prove=async(token,uid,allowed)=>{
    if(typeof token!=='string'||!token)fail('BLOCK_FRESH_OWNER_PROOF_REQUIRED');
    const c=await auth.verifyIdToken(token,true);
    const age=Math.floor(Date.now()/1000)-c.auth_time;
    if(c.uid!==uid||!Number.isFinite(age)||age< -60||age>300||!allowed.includes(c.firebase?.sign_in_provider))fail('BLOCK_WRONG_OR_STALE_OWNER_PROOF');
    return c;
  };
  const googleProof=await prove(opts.sourceGoogleToken,SOURCE,['google.com']);
  if(!googleProof.firebase?.identities?.['google.com']?.includes(initial.google.uid))fail('BLOCK_GOOGLE_SUBJECT_MISMATCH');
  await prove(opts.sourceBackupToken,SOURCE,alternatives.map(p=>p.providerId));
  await prove(opts.targetToken,TARGET,['password']);
  const current=await read();
  if(current.already||current.google.uid!==initial.google.uid||current.t.email!==initial.t.email||!current.s.providerData.some(p=>alternatives.some(a=>a.providerId===p.providerId&&a.uid===p.uid)))fail('BLOCK_STATE_CHANGED');
  const provider={providerId:'google.com',uid:current.google.uid};
  for(const k of ['email','displayName','photoURL'])if(typeof current.google[k]==='string'&&current.google[k])provider[k]=current.google[k];
  const locate=async()=>{
    try{return (await auth.getUserByProviderUid('google.com',provider.uid)).uid;}
    catch(e){if(e.code==='auth/user-not-found')return null;throw e;}
  };
  try{
    await auth.updateUser(SOURCE,{providersToUnlink:['google.com']});
    if(await locate()!==null)fail('BLOCK_UNLINK_NOT_CONFIRMED');
    await auth.updateUser(TARGET,{providerToLink:provider});
    if(await locate()!==TARGET)fail('BLOCK_TARGET_LINK_NOT_CONFIRMED');
  }catch(e){
    let owner;
    try{
      owner=await locate();
      if(owner===null){
        await auth.updateUser(SOURCE,{providerToLink:provider});
        if(await locate()!==SOURCE)fail('ROLLBACK_NOT_CONFIRMED');
        fail('TRANSFER_FAILED_SOURCE_LINK_RESTORED');
      }
      if(owner===SOURCE)fail('TRANSFER_FAILED_SOURCE_LINK_INTACT');
      if(owner!==TARGET)fail('TRANSFER_STOPPED_UNEXPECTED_OWNER');
    }catch(recovery){
      if(['TRANSFER_FAILED_SOURCE_LINK_RESTORED','TRANSFER_FAILED_SOURCE_LINK_INTACT','TRANSFER_STOPPED_UNEXPECTED_OWNER'].includes(recovery.message))throw recovery;
      fail('CRITICAL_MANUAL_PROVIDER_RECONCILIATION_REQUIRED');
    }
  }
  const [s,t]=await Promise.all([auth.getUser(SOURCE),auth.getUser(TARGET)]);
  if(getGoogle(s).length!==0||getGoogle(t).length!==1||getGoogle(t)[0].uid!==provider.uid||t.email!==current.t.email||!t.providerData.some(p=>p.providerId==='password')||!s.providerData.some(p=>alternatives.some(a=>a.providerId===p.providerId&&a.uid===p.uid)))fail('CRITICAL_POSTCHECK_REQUIRED');
  return {status:'TRANSFER_CONFIRMED',verifiedTransfer:true};
}

module.exports = { transfer };
if (require.main === module) {
  (async () => {
    const { createRequire } = require('node:module');
    const path = require('node:path');
    const load = createRequire(path.resolve(__dirname, '../../../functions/package.json'));
    const { initializeApp, applicationDefault } = load('firebase-admin/app');
    const { getAuth } = load('firebase-admin/auth');
    const projectId = 'deda-qa-uid-lab-20261108';
    if (process.argv.slice(2).some(x => x !== '--apply')) throw Error('BLOCK_UNKNOWN_ARGUMENT');
    const app = initializeApp({ projectId, credential: applicationDefault() });
    const result = await transfer(getAuth(app), {
      apply: process.argv.includes('--apply'),
      sourceUid: process.env.DEDA_VERIFIED_SOURCE_UID,
      sourceGoogleToken: process.env.DEDA_SOURCE_GOOGLE_ID_TOKEN,
      sourceBackupToken: process.env.DEDA_SOURCE_BACKUP_ID_TOKEN,
      targetToken: process.env.DEDA_TARGET_PASSWORD_ID_TOKEN,
    });
    console.log(JSON.stringify(result));
  })().catch(e => {
    const safe = /^[A-Z_]+$/.test(e.message || '') ? e.message : 'BLOCK_ADMIN_PERMISSION_OR_NETWORK_OR_SDK_ERROR';
    console.error(safe);
    process.exitCode = 1;
  });
}
