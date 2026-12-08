'use strict';
// No production mode. The signed scope may be created only by the verified
// callable adapter, and separately enabled in the isolated QA project.
const DEMO='demo-deda-same-home';
const LAB='deda-qa-uid-lab-20261108';
const SIGNED_ANDROID_APP_ID='1:180856267046:android:058b127011467cd48121e7';
const signedStores=new WeakSet();
const loopback=host=>/^127\.0\.0\.1:[0-9]+$/.test(host??'');
const liveLabEnabled=()=>{
  const project=process.env.GCLOUD_PROJECT;
  return project===LAB &&
    (!process.env.GOOGLE_CLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT===LAB) &&
    process.env.DEDA_SIGNED_LAB_COMMANDS_AUTHORIZED==='isolated-android-qa' &&
    !process.env.FIREBASE_AUTH_EMULATOR_HOST && !process.env.FIRESTORE_EMULATOR_HOST;
};
function wrapSignedLabStore(store){
  if(!liveLabEnabled()||store?.projectId!==LAB||store?.db?.projectId!==LAB||
      typeof store.runTransaction!=='function')throw Error('signed-lab-store-held');
  // Keep branding private and always re-check environment before mutations.
  const guarded=Object.freeze({projectId:LAB,db:Object.freeze({projectId:LAB}),
    runTransaction:run=>store.runTransaction(run)});
  signedStores.add(guarded);
  return guarded;
}
function isOrdinaryCommandStore(store){
  return (process.env.GCLOUD_PROJECT===DEMO &&
    store?.db?.projectId===DEMO && loopback(process.env.FIRESTORE_EMULATOR_HOST)) ||
    (liveLabEnabled() && signedStores.has(store));
}
module.exports={LAB,SIGNED_ANDROID_APP_ID,liveLabEnabled,wrapSignedLabStore,isOrdinaryCommandStore};
