// Offline packaging only. Never deploys or reads credentials. Keep this
// separate from the project's existing functions package and production.
import {mkdir,copyFile,writeFile,realpath} from 'node:fs/promises';
import {resolve,dirname,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
const base=dirname(fileURLToPath(import.meta.url));
const repo=resolve(base,'../..');
const target=process.argv[2];
if(!target)throw Error('fresh destination required');
const path=resolve(target);
const parent=await realpath(dirname(path));
const final=join(parent,path.split('/').at(-1));
const rel=relative(repo,final);
if(!rel || (!rel.startsWith('../') && rel!=='..'))throw Error('outside-repository destination required');
await mkdir(final,{recursive:false,mode:0o700});
for(const [source,dest] of [
  ...['ordinary-google-authority.cjs','ordinary-google-friendship.mjs','ordinary-google-commands.mjs',
    'ordinary-google-signed-callable-candidate.mjs','uid-ownership-projection.cjs'].map(n=>[join(base,n),n]),
  ...['reconcile-core.cjs','purchase-frames.cjs'].map(n=>[join(repo,'tools/app_stability/progress_archive',n),n]),
  [join(repo,'functions/deda_weekly_direct_prize_plan.js'),'deda_weekly_direct_prize_plan.js'],
])await copyFile(source,join(final,dest));
await writeFile(join(final,'package.json'),JSON.stringify({name:'deda-signed-isolated-qa-candidate',
  private:true,main:'index.mjs',engines:{node:'22'},
  dependencies:{'firebase-admin':'13.0.0','firebase-functions':'6.1.0'}},null,2)+'\n');
await writeFile(join(final,'index.mjs'),`import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import authority from './ordinary-google-authority.cjs';
import {makeCandidateSignedLabCallable} from './ordinary-google-signed-callable-candidate.mjs';

// Fails before the SDK or any reads/writes if environment is not exactly approved.
if(!authority.liveLabEnabled()) throw Error('isolated signed lab authorization required');
const projectId=authority.LAB;
const approvedUids=JSON.parse(process.env.DEDA_SIGNED_LAB_TEST_UIDS ?? '[]');
const app=initializeApp({projectId});
const db=getFirestore(app);
const store={projectId,db:{projectId},runTransaction:action=>db.runTransaction(tx=>action({
  get:async p=>(await tx.get(db.doc(p))).data()??null,
  set:(p,value)=>tx.set(db.doc(p),value),
  delete:p=>tx.delete(db.doc(p)),
}))};
export const dedaOrdinarySectionCommandV1=makeCandidateSignedLabCallable({
  onCall,HttpsError,authSdk:getAuth(app),store,clockTimestamp:()=>Timestamp.now(),approvedUids,
});
`);
console.log('Prepared isolated candidate source only; no deploy.');
