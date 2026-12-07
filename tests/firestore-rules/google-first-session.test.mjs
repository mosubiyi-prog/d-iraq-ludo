import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc, getDocFromServer, runTransaction, serverTimestamp} from 'firebase/firestore';

test('first Google entry commits once and both installations restore the same session', async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST);
  const env = await initializeTestEnvironment({
    projectId: 'demo-deda-live-handoff',
    firestore: {rules: readFileSync(process.env.DEDA_HANDOFF_RULES, 'utf8')},
  });
  const uid = 'google-first-entry-member';
  function installation() {
    return env.authenticatedContext(uid, {firebase: {sign_in_provider: 'google.com'}}).firestore();
  }
  async function enter(db) {
    const ref = doc(db, 'deda_sessions', uid);
    return runTransaction(db, async tx => {
      const existing = await tx.get(ref);
      if (existing.exists()) return existing.data().accountKey;
      const key = 'google:' + uid;
      tx.set(ref, {uid, accountKey: key, signedInAt: serverTimestamp(), lastSeenAt: serverTimestamp()});
      return key;
    });
  }
  try {
    const first = installation(), second = installation();
    assert.deepEqual(await Promise.all([enter(first), enter(second)]), Array(2).fill('google:' + uid));
    const ref = doc(first, 'deda_sessions', uid);
    const before = (await getDocFromServer(ref)).data();
    await enter(installation());
    assert.deepEqual((await getDocFromServer(ref)).data(), before);
  } finally {
    await env.cleanup();
  }
});
