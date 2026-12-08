// Local QA command boundary for the original DEDA section controls.
// No production export. The optional callable adapter requires explicit isolated lab configuration.
import checkout from './uid-ownership-projection.cjs';
import {changeOrdinaryFriendship} from './ordinary-google-friendship.mjs';
import authority from './ordinary-google-authority.cjs';

const DEMO='demo-deda-same-home';
const loopback = host => /^127\.0\.0\.1:[0-9]+$/.test(host??'');
const fail = code => { throw Object.assign(new Error(code),{code}); };
const fields = (value, names) => !!value && !Array.isArray(value) &&
  typeof value === 'object' && Object.keys(value).length===names.length &&
  names.every(name=>Object.hasOwn(value,name));

export function bindOrdinaryGoogleCommands({authSdk,store,clockTimestamp}){
  if(process.env.GCLOUD_PROJECT!==DEMO || authSdk?.app?.options?.projectId!==DEMO ||
      store?.db?.projectId!==DEMO || store?.projectId!==DEMO ||
      !loopback(process.env.FIRESTORE_EMULATOR_HOST) ||
      !loopback(process.env.FIREBASE_AUTH_EMULATOR_HOST) || typeof clockTimestamp!=='function'){
    fail('commands-demo-only');
  }
  return async function dispatch({idToken,command}){
    if(typeof idToken!=='string'||idToken.length===0||idToken.length>8192)fail('commands-sign-in-required');
    let verified;
    try { verified=await authSdk.verifyIdToken(idToken,true); }
    catch (_) { fail('commands-sign-in-required'); }
    if(verified.aud!==DEMO || verified.firebase?.sign_in_provider!=='google.com'){
      fail('commands-google-required');
    }
    const auth={uid:verified.uid,token:{firebase:verified.firebase}};
    return runCommand({store,auth,clockTimestamp},command);
  };
}

// Connect only to an App-Check-enforced callable wrapper. Nothing in the
// application's existing Functions index imports or deploys this candidate.
export function bindCandidateSignedLabCommands({store,clockTimestamp,approvedUids}){
  if(typeof clockTimestamp!=='function' || !Array.isArray(approvedUids) ||
      approvedUids.length<2 || approvedUids.length>4 ||
      new Set(approvedUids).size!==approvedUids.length ||
      approvedUids.some(uid=>typeof uid!=='string'||!/^[-_a-zA-Z0-9]{6,128}$/.test(uid)||
        uid.includes('__')||uid==='PLmG06Uhhheef1hDE2MLfX6DEpg2')){
    fail('signed-lab-membership-required');
  }
  const members=new Set(approvedUids);
  const guarded=authority.wrapSignedLabStore(store);
  return async (request)=>{
    const proof=request?.auth?.token, uid=request?.auth?.uid;
    if(!authority.liveLabEnabled() || request?.app?.appId!==authority.SIGNED_ANDROID_APP_ID ||
        !members.has(uid) || proof?.sub!==uid || proof.aud!==authority.LAB ||
        proof.iss!=='https://securetoken.google.com/'+authority.LAB ||
        proof.firebase?.sign_in_provider!=='google.com'){
      fail('signed-lab-google-required');
    }
    const command=request.data;
    if(fields(command,['type'])&&command.type==='capabilities'){
      return {format:1,projectId:authority.LAB,mode:'ordinary-google-protected',
        commands:['friend','wallet-balance','buy-frame','claim-gift']};
    }
    if(command?.type==='friend'&&!members.has(command.peerUid))fail('signed-lab-peer-held');
    return runCommand({store:guarded,auth:{uid,token:proof},clockTimestamp},command);
  };
}

async function runCommand({store,auth,clockTimestamp},command){
  // No actor UID, original ID, credit, amount, authority or timestamp is accepted
  // from the app. The trusted transaction validates the target and canonical data.
  switch(command?.type){
    case 'friend':
      if(!fields(command,['type','action','peerUid','peerPublicId','requestRevision'])||
         !(command.requestRevision===null||(Number.isSafeInteger(command.requestRevision)&&command.requestRevision>0))){
        fail('commands-invalid');
      }
      return {relation:await changeOrdinaryFriendship({store,auth,action:command.action,
        peerUid:command.peerUid,peerPublicId:command.peerPublicId,
        requestRevision:command.requestRevision??undefined})};
    case 'wallet-balance':
      if(!fields(command,['type']))fail('commands-invalid');
      return {balance:await checkout.readOrdinaryGoogleWalletBalance({store,auth})};
    case 'buy-frame': {
      if(!fields(command,['type','frameId'])||typeof command.frameId!=='string')fail('commands-invalid');
      const result=await checkout.purchaseOrdinaryGoogleFrame({store,auth,frameId:command.frameId,
        now:clockTimestamp()});
      return {frameId:command.frameId,replayed:result.replayed};
    }
    case 'claim-gift': {
      if(!fields(command,['type','giftId','weekId'])||typeof command.giftId!=='string'||
         (command.weekId!==null&&(typeof command.weekId!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(command.weekId)))){
        fail('commands-invalid');
      }
      const result=await checkout.claimOrdinaryGoogleDiamondGift({store,auth,giftId:command.giftId,
        weekId:command.weekId,now:clockTimestamp()});
      return {giftId:command.giftId,balance:result.balance,replayed:result.replayed,amount:result.amount,status:'received'};
    }
    default: fail('commands-invalid');
  }
}
