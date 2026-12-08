// Candidate factory only. Not imported by functions/index.js, and no deploy
// workflow or live credential is supplied. Reuses the same canonical ledger.
import {bindCandidateSignedLabCommands} from './ordinary-google-commands.mjs';
import authority from './ordinary-google-authority.cjs';

export function makeCandidateSignedLabCallable({onCall,HttpsError,authSdk,store,clockTimestamp,approvedUids}){
  if(authSdk?.app?.options?.projectId!==authority.LAB ||
     typeof onCall!=='function' || typeof HttpsError!=='function'){
    throw Error('signed-lab-callable-held');
  }
  const dispatch=bindCandidateSignedLabCommands({store,clockTimestamp,approvedUids});
  return onCall({region:'us-central1',enforceAppCheck:true,timeoutSeconds:25},async request=>{
    const token=/^Bearer ([^ ]+)$/.exec(request.rawRequest?.get('Authorization')??'')?.[1];
    if(!token || !request.auth || !request.app)throw new HttpsError('unauthenticated','Google sign-in required.');
    let proof;
    try { proof=await authSdk.verifyIdToken(token,true); }
    catch (_) { throw new HttpsError('unauthenticated','Google sign-in required.'); }
    if(proof.uid!==request.auth.uid)throw new HttpsError('unauthenticated','Google sign-in required.');
    try {
      return await dispatch({app:request.app,auth:{uid:proof.uid,token:proof},data:request.data});
    } catch (_) {
      throw new HttpsError('failed-precondition','The isolated QA operation was not admitted.');
    }
  });
}
