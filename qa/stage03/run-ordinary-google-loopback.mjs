// Start only with local Auth and Firestore emulators already running.
// Set DEDA_TEST_ADMIN_PACKAGE to the test workspace package.json if needed.
import {createRequire} from 'node:module';
import {serveOrdinaryGoogleCommands} from './ordinary-google-loopback.mjs';
const projectId='demo-deda-same-home';
const loopback=host=>/^127\.0\.0\.1:[0-9]+$/.test(host??'');
if(process.env.GCLOUD_PROJECT!==projectId || !loopback(process.env.FIREBASE_AUTH_EMULATOR_HOST) ||
   !loopback(process.env.FIRESTORE_EMULATOR_HOST)) throw Error('commands-demo-only');
const admin=createRequire(process.env.DEDA_TEST_ADMIN_PACKAGE || import.meta.url);
const {initializeApp,deleteApp}=admin('firebase-admin/app');
const {getAuth}=admin('firebase-admin/auth');
const {getFirestore,Timestamp}=admin('firebase-admin/firestore');
const app=initializeApp({projectId});
const db=getFirestore(app);
const store={projectId,db:{projectId},runTransaction:action=>db.runTransaction(tx=>action({
  get:async path=>(await tx.get(db.doc(path))).data()??null,
  set:(path,value)=>tx.set(db.doc(path),value),
  delete:path=>tx.delete(db.doc(path)),
}))};
try {
  const server=await serveOrdinaryGoogleCommands({authSdk:getAuth(app),store,
    clockTimestamp:()=>Timestamp.now()});
  console.log('DEDA debug section worker listening on loopback');
  const stop=()=>server.close(async()=>{await db.terminate();await deleteApp(app);});
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
} catch(error){
  await db.terminate();
  await deleteApp(app);
  throw error;
}
