import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import {collection, doc, getDocFromServer, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch} from 'firebase/firestore';

// Diagnostic checks of actual paths or existing UI guards, not UI acceptance.
// Expected denial is a safety/test success, never a function-completion PASS.
export async function probeOrdinarySections({db, other, fixtureDb, uid, fixture, publicId}) {
  const base = `deda_lab_uid_authority/${uid}`;
  const get = (path, context = db) => getDocFromServer(doc(context, path));
  const data = (await get(`${base}/account/current`)).data();
  const inventory = (await get(`${base}/inventory/current`)).data();

  async function journal(client, owner, version, char, value) {
    const id = char.repeat(48);
    const root = doc(client, 'deda_lab_uid_private', owner);
    const update = {
      format: 1, uid: owner, version, mutationId: id,
      payload: JSON.stringify(value), updatedAt: serverTimestamp(),
    };
    const batch = writeBatch(client);
    batch.set(root, update);
    batch.set(doc(root, 'versions', id), update);
    await batch.commit();
  }
  function ticket(client, owner, id, phone) {
    return setDoc(doc(client, 'support_requests', id), {
      ownerUid: owner, accountKey: owner, type: 'problem', name: 'QA member',
      phone, message: 'Synthetic support record for admission check',
      imageUrls: [], imageMimeTypes: [], imageUrl: null, imageBase64: null,
      imageMimeType: null, status: 'new', createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const probes = [
    ['01-profile', 'own projection readable; edit not certified', async () => {
      assert.equal(data.profile.originalId, publicId);
      await assertFails(get(`${base}/account/current`, other));
    }],
    ['02-friends', 'own projection readable; relationship path denied', async () => {
      assert.deepEqual(data.friends, []);
      await assertFails(get('deda_friendships/synthetic-a__synthetic-b'));
    }],
    ['03-league', 'own weekly projection readable; prize claim not certified', async () => {
      assert.deepEqual(data.league, []);
    }],
    ['04-store', 'own inventory readable; spend wallet path denied', async () => {
      assert.deepEqual(inventory.frames, []);
      await assertFails(get(`${base}/wallet/current`));
    }],
    ['05-gifts', 'own inbox projection readable; gift balance path denied', async () => {
      assert.deepEqual(inventory.idGifts, []);
      assert.deepEqual(inventory.diamondGifts, []);
      await assertFails(get(`deda_diamond_gift_balances/${publicId}`));
    }],
    ['06-tasks', 'own summary and daily state readable; reward writes denied', async () => {
      assert.deepEqual(data.tasks, []);
      await assertSucceeds(get(`deda_lab_uid_authority/${fixture}/dailyLogin/2026-12-08`, fixtureDb));
      await assertSucceeds(get(`${base}/dailyLogin/2026-12-08`));
      await assertFails(get(`${base}/dailyLogin/2026-12-08`, other));
      await assertFails(setDoc(doc(db, `${base}/dailyAwards/2026-12-08`), {points:25}));
    }],
    ['07-map', 'own draft saves on the existing UID journal', async () => {
      assert.equal((await get(`deda_lab_uid_private/${uid}`)).data().uid, uid);
      await assertSucceeds(journal(fixtureDb, fixture, 1, 'f', {favorites: ['place-qa']}));
      const prior = JSON.parse((await get(`deda_lab_uid_private/${uid}`)).data().payload);
      await assertSucceeds(journal(db, uid, 3, 'd', {...prior, favorites: ['place-qa']}));
      const fresh = JSON.parse((await get(`deda_lab_uid_private/${uid}`)).data().payload);
      assert.deepEqual(fresh.favorites, ['place-qa']);
      await assertFails(get(`deda_lab_uid_private/${uid}/versions/${'d'.repeat(48)}`, other));
      await assertFails(journal(other, uid, 4, 'f', {...prior, favorites: ['foreign']}));
    }],
    ['08-quiz', 'own daily quiz readable; cross-account read denied', async () => {
      await assertSucceeds(get(`deda_lab_uid_authority/${fixture}/dailyQuiz/2026-12-08`, fixtureDb));
      await assertSucceeds(get(`${base}/dailyQuiz/2026-12-08`));
      await assertFails(get(`${base}/dailyQuiz/2026-12-08`, other));
    }],
    ['09-settings', 'own settings save preserves map draft and rejects stale revision', async () => {
      const value = {deda_language_v1: 'en'};
      await assertSucceeds(journal(fixtureDb, fixture, 2, 'b', value));
      const prev = (await get(`deda_lab_uid_private/${uid}`)).data();
      const payload = {...JSON.parse(prev.payload), ...value};
      await assertSucceeds(journal(db, uid, 4, 'c', payload));
      await assertFails(journal(db, uid, 4, 'e', {...payload, deda_language_v1: 'ar'}));
      const saved = (await get(`deda_lab_uid_private/${uid}`)).data();
      assert.equal(saved.version, 4);
      assert.deepEqual(JSON.parse(saved.payload), {deda_language_v1:'en', favorites:['place-qa']});
    }],
    ['10-assistant', 'source lease present; ordinary UI interaction held', async () => {
      const binder = readFileSync('tools/app_stability/app_package/bind_stage04_assistant_2026_11_29.py', 'utf8');
      const home = readFileSync('tools/app_stability/app_package/stage02_lab_bind_entry_2026_11_25.py', 'utf8');
      assert.match(binder, /assistantPrincipal!\.matches\(live\)/);
      assert.match(home, /ExcludeSemantics\(child: ExcludeFocus\(child: IgnorePointer\(/);
    }],
    ['11-support', 'own support ticket saved without phone; foreign read and admin reply denied', async () => {
      await assertSucceeds(ticket(fixtureDb, fixture, 'fixture-section-matrix', 'QA fixture'));
      await assertSucceeds(ticket(db, uid, 'ordinary-section-matrix', ''));
      await assertFails(ticket(db, uid, 'ordinary-phone-not-authorized','synthetic-phone'));
      assert.equal((await get('support_requests/ordinary-section-matrix')).data().ownerUid, uid);
      const tickets = await assertSucceeds(getDocs(query(
        collection(db, 'support_requests'), where('ownerUid', '==', uid),
      )));
      assert.equal(tickets.size, 1);
      await assertFails(getDocs(collection(db, 'support_requests')));

      await assertFails(get('support_requests/ordinary-section-matrix', other));
      await assertFails(updateDoc(doc(db, 'support_requests/ordinary-section-matrix'), {status:'replied'}));
    }],
    ['12-admin', 'ordinary correctly denied role access and writes', async () => {
      await assertFails(get(`admins/${uid}`));
      await assertFails(setDoc(doc(db, 'admins', uid), {uid}));
    }],
  ];
  assert.equal(new Set(probes.map(([key]) => key)).size, 12);
  for (const [section, result, run] of probes) {
    await run();
    console.log(`SECTION_ADMISSION ${section}: ${result}`);
  }
}
