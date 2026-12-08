import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {assertFails, initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc, getDocFromServer, runTransaction, serverTimestamp} from 'firebase/firestore';

test('first Google entry commits once and both installations restore the same session', async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST);
  const env = await initializeTestEnvironment({
    projectId: 'demo-deda-live-handoff',
    firestore: {rules: readFileSync(process.env.DEDA_HANDOFF_RULES, 'utf8')},
  });
  let uid = 'google-first-entry-single-member';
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
    async function allocate(db, candidate, displayName) {
      const original = doc(db, 'deda_google_original_ids', uid);
      return runTransaction(db, async tx => {
        const profile = doc(db, 'users', uid);
        const route = doc(db, 'deda_share_ids', candidate);
        const existing = await tx.get(original);
        if (existing.exists()) return existing.data().publicId;
        assert.equal((await tx.get(profile)).exists(), false);
        if ((await tx.get(route)).exists()) return null;
        const now = serverTimestamp();
        tx.set(original, {publicId: candidate});
        tx.set(profile, {accountKey: 'google:'+uid, accountType: 'user', name: displayName,
          sharePersonalId: candidate, authMethod: 'google.com', createdAt: now, updatedAt: now});
        tx.set(route, {publicId: candidate, kind: 'personal', displayName,
          ownerUid: uid, active: true, createdAt: now, updatedAt: now});
        return candidate;
      }).catch(async error => {
        if (error.code !== 'permission-denied') throw error;
        const saved = await getDocFromServer(original);
        const id = saved.data()?.publicId;
        if (typeof id !== 'string' || !/^@DEDA-[A-HJ-NP-Z2-9]{6}$/.test(id)) throw error;
        return id;
      });
    }
    const single = installation();
    assert.equal(await enter(single), 'google:' + uid);
    assert.equal(
      await allocate(single, '@DEDA-J3T5P8', 'سالم').catch(error => {
        throw new Error('Single-installation Google ID allocation failed: ' + error.message, {cause: error});
      }),
      '@DEDA-J3T5P8',
    );

    assert.equal((await getDocFromServer(doc(single,'users',uid))).data().name, 'سالم');

    uid = 'google-first-entry-member';
    const first = installation(), second = installation();
    assert.deepEqual(await Promise.all([enter(first), enter(second)]), Array(2).fill('google:' + uid));
    const ids = await Promise.all([allocate(first,'@DEDA-K7M4Q9','الاسم الأول'), allocate(second,'@DEDA-R4B6H2','الاسم الثاني')]);
    assert.equal(ids[0], ids[1]);
    assert.equal(await allocate(installation(),'@DEDA-W8Z3N5','لا يستبدل الاسم'), ids[0]);
    const savedName = (await getDocFromServer(doc(first,'users',uid))).data().name;
    assert.ok(['الاسم الأول','الاسم الثاني'].includes(savedName));
    assert.equal((await getDocFromServer(doc(first,'users',uid))).data().sharePersonalId, ids[0]);
    assert.equal((await getDocFromServer(doc(first,'deda_share_ids',ids[0]))).data().ownerUid, uid);
    const ref = doc(first, 'deda_sessions', uid);
    const before = (await getDocFromServer(ref)).data();
    await enter(installation());
    assert.deepEqual((await getDocFromServer(ref)).data(), before);

    const originalUid = uid;
    uid = 'google-first-entry-independent-member';
    const other = installation();
    await assertFails(getDocFromServer(doc(other,'deda_google_original_ids',originalUid)));
    await enter(other);
    assert.equal(await allocate(other,'@DEDA-W8Z3N5','اسم مستقل'), '@DEDA-W8Z3N5');
    assert.equal((await getDocFromServer(doc(other,'users',uid))).data().name, 'اسم مستقل');
    assert.equal((await getDocFromServer(doc(first,'users',originalUid))).data().name, savedName);
  } finally {
    await env.cleanup();
  }
});
