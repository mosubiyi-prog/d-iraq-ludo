import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {assertFails, initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {collection, doc, getDocFromServer, getDocs, Timestamp, runTransaction, serverTimestamp, setDoc, updateDoc} from 'firebase/firestore';
import checkout from '../../qa/stage03/uid-ownership-projection.cjs';
import {changeOrdinaryFriendship, pairKey} from '../../qa/stage03/ordinary-google-friendship.mjs';
import {probeOrdinarySections} from './google-section-admission-matrix.mjs';

test('ordinary Google re-entry, friendship, purchases and already-issued gift claims', async () => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? '', /^127\.0\.0\.1:\d+$/);
  const base = readFileSync('qa/stage03/firestore.lab-candidate.rules', 'utf8');
  const overlay = readFileSync('qa/stage03/google-existing-home-read.rules.inc', 'utf8');
  const marker = 'match /databases/{database}/documents {';
  assert.equal(base.split(marker).length, 2);
  const onboarding = readFileSync('qa/stage03/google-first-session.rules.inc', 'utf8')
    .replace("request.auth.uid == googleUid", "request.auth.uid == googleUid && ordinaryGoogleLabPrincipal(googleUid)")
    .replace("return request.auth != null && request.auth.uid == uid", "return ordinaryGoogleLabPrincipal(uid)");
  const rules = base.replace(marker, () => marker + '\n' + overlay + '\n' + onboarding);
  const source = readFileSync('lib/deda_stage02_lab_single_uid_2026_11_25.dart', 'utf8');
  const fixture = /static const approvedUid = '([^']+)'/.exec(source)?.[1];
  assert.ok(fixture);
  const a = 'ordinary-google-fixture-a';
  const b = 'ordinary-google-fixture-b';
  const unverified = 'ordinary-google-unverified';
  const historic = 'ordinary-google-existing-record';
  const invalid = 'ordinary-google-invalid-bootstrap';
  const env = await initializeTestEnvironment({
    projectId: 'demo-deda-same-home', firestore: {rules},
  });
  const client = (uid, sign_in_provider = 'google.com') => env.authenticatedContext(uid, {
    firebase: {sign_in_provider},
  }).firestore();
  const protectedPaths = uid => [
    `deda_lab_uid_authority/${uid}`,
    `deda_lab_uid_authority/${uid}/inventory/current`,
    `deda_lab_uid_authority/${uid}/account/current`,
  ];
  const original = uid => `deda_google_original_ids/${uid}`;
  try {
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      for (const [uid, publicId] of [[a, '@DEDA-J3T5P8'], [b, '@DEDA-K7M4Q9'], [fixture, '@DEDA-T3X6Y8'], [unverified, '@DEDA-W8Z3N5']]) {
        if (uid === fixture || uid === unverified) {
          await setDoc(doc(db, original(uid)), {publicId});
          if (uid === fixture) {
            await setDoc(doc(db, `deda_sessions/${uid}`), {uid, accountKey: 'google:' + uid});
          }
        }
        if (uid === a || uid === b) continue;
        const [progress, inventory, account] = protectedPaths(uid);
        await setDoc(doc(db, progress), {
          format: 1, accountKey: uid, version: 1, initializedBy: 'a'.repeat(64),
          balances: {points: uid === a ? 42 : 0, coins: 0, xp: 0, earnedDiamonds: 0},
        });
        await setDoc(doc(db, inventory), {
          format: 1, uid, revision: 1, complete: true, frames: [], idGifts: [], diamondGifts: [],
        });
        await setDoc(doc(db, account), {
          format: 1, uid, revision: 1, complete: true, friends: [], league: [], tasks: [],
          profile: {displayName: uid, originalId: publicId, activeId: publicId, fixedColor: null},
        });
      }
      await setDoc(doc(db, protectedPaths(historic)[0]), {
        format: 1, accountKey: historic, version: 5, initializedBy: 'b'.repeat(64),
        balances: {points: 77, coins: 0, xp: 0, earnedDiamonds: 0},
      });
      await setDoc(doc(db, `deda_lab_uid_private/${a}`), {
        format: 1, uid: a, version: 2, mutationId: 'a'.repeat(48),
        payload: JSON.stringify({deda_language_v1: 'ar'}), updatedAt: serverTimestamp(),
      });
    });

    async function enrollWithName(db, uid, name, candidate, {points=0, omitInventory=false}={}) {
      const session = doc(db, `deda_sessions/${uid}`);
      const id = doc(db, original(uid));
      const profile = doc(db, `users/${uid}`);
      await runTransaction(db, async tx => {
        if ((await tx.get(session)).exists()) return;
        tx.set(session, {uid, accountKey: 'google:' + uid,
          signedInAt: serverTimestamp(), lastSeenAt: serverTimestamp()});
      });
      return runTransaction(db, async tx => {
        const existing = await tx.get(id);
        if (existing.exists()) return existing.data().publicId;
        const route = doc(db, `deda_share_ids/${candidate}`);
        assert.equal((await tx.get(profile)).exists(), false);
        assert.equal((await tx.get(route)).exists(), false);
        const now = serverTimestamp();
        tx.set(id, {publicId: candidate});
        tx.set(profile, {accountKey: 'google:' + uid, accountType: 'user', name,
          sharePersonalId: candidate, authMethod: 'google.com', createdAt: now, updatedAt: now});
        tx.set(route, {publicId: candidate, ownerUid: uid, kind: 'personal',
          displayName: name, active: true, createdAt: now, updatedAt: now});
        const [progress, inventory, account] = protectedPaths(uid);
        tx.set(doc(db, progress), {
          format: 1, accountKey: uid, version: 1, initializedBy: '7883987d19faf24a2b35f3c162b4efcc98ab4da068b1ecb23a12659d5c9ab42e',
          balances: {points, coins: 0, xp: 0, earnedDiamonds: 0},
        });
        if (!omitInventory) {
          tx.set(doc(db, inventory), {
            format: 1, uid, revision: 1, complete: true, frames: [], idGifts: [], diamondGifts: [],
          });
        }
        tx.set(doc(db, account), {
          format: 1, uid, revision: 1, complete: true, friends: [], league: [], tasks: [],
          profile: {displayName: name, originalId: candidate, activeId: candidate, fixedColor: null},
        });
        return candidate;
      });
    }

    async function readHome(db, uid) {
      return runTransaction(db, async tx => {
        const [registry, progress, inventory, account] = await Promise.all(
          [original(uid), ...protectedPaths(uid)].map(path => tx.get(doc(db, path))),
        );
        assert.equal(registry.data().publicId, account.data().profile.originalId);
        assert.equal(progress.data().accountKey, uid);
        assert.equal(inventory.data().uid, uid);
        assert.equal(account.data().uid, uid);
        return [progress.data().balances.points, registry.data().publicId];
      });
    }

    const first = client(a);
    await assertFails(readHome(first, a));
    assert.equal(await enrollWithName(first, a, a, '@DEDA-J3T5P8'), '@DEDA-J3T5P8');
    assert.equal(await enrollWithName(client(a), a, 'do not replace name', '@DEDA-K9Y8J5'), '@DEDA-J3T5P8');
    assert.equal((await getDocFromServer(doc(first, `users/${a}`))).data().name, a);
    assert.equal(await enrollWithName(client(b), b, b, '@DEDA-K7M4Q9'), '@DEDA-K7M4Q9');
    assert.deepEqual(await readHome(first, a), [0, '@DEDA-J3T5P8']);
    // Model activity credited by the trusted backend, never the client.
    await env.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(), protectedPaths(a)[0]),
        {'balances.points': 42, version: 2});
    });
    assert.equal(await enrollWithName(client(a), a, 'لا يستبدل الاسم', '@DEDA-J8X4S7'), '@DEDA-J3T5P8');
    assert.deepEqual(await readHome(client(a), a), [42, '@DEDA-J3T5P8']);
    await assertFails(enrollWithName(client(invalid), invalid, 'Invalid', '@DEDA-J8X4S7', {points:5}));
    await assertFails(enrollWithName(client(invalid), invalid, 'Invalid', '@DEDA-J8X4S7', {omitInventory:true}));
    assert.equal((await getDocFromServer(doc(client(invalid), original(invalid)))).exists(), false);
    await assertFails(enrollWithName(client(historic), historic, 'Historic', '@DEDA-J8X4S7'));
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      assert.equal((await getDocFromServer(doc(db, protectedPaths(historic)[0]))).data().balances.points, 77);
      assert.equal((await getDocFromServer(doc(db, original(historic)))).exists(), false);
    });
    assert.deepEqual(await readHome(client(b), b), [0, '@DEDA-K7M4Q9']);
    const settings = uid => `deda_lab_uid_private/${uid}`;
    assert.equal(JSON.parse((await getDocFromServer(doc(first, settings(a)))).data().payload).deda_language_v1, 'ar');
    assert.equal((await getDocFromServer(doc(client(b), settings(b)))).exists(), false);
    await assertFails(getDocFromServer(doc(client(b), settings(a))));
    await assertFails(updateDoc(doc(first, settings(a)), {version: 3}));

    for (const path of [original(b), ...protectedPaths(b), ...protectedPaths(fixture)]) {
      await assertFails(getDocFromServer(doc(first, path)));
    }
    for (const path of protectedPaths(a)) {
      await assertFails(updateDoc(doc(first, path), {role: 'general_manager'}));
      await assertFails(getDocFromServer(doc(client(a, 'password'), path)));
    }
    await assertFails(getDocFromServer(doc(client(unverified), protectedPaths(unverified)[0])));
    await assertFails(getDocFromServer(doc(client(fixture), protectedPaths(fixture)[0])));
    assert.equal((await getDocFromServer(doc(client(fixture, 'password'), protectedPaths(fixture)[0]))).data().accountKey, fixture);
    await probeOrdinarySections({db: first, other: client(b),
      fixtureDb: client(fixture, 'password'), uid: a, fixture, publicId: '@DEDA-J3T5P8'});

    // The trusted demo transaction uses the same relationship graph and
    // protected account projections. No client writes to either are added.
    const ids = {[a]:'@DEDA-J3T5P8', [b]:'@DEDA-K7M4Q9'};
    const auth = uid => ({uid,token:{firebase:{sign_in_provider:'google.com'}}});
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      const store = {projectId: db.app.options.projectId, db: {projectId: db.app.options.projectId}, runTransaction: run => runTransaction(db, tx => run({
        get: async path => (await tx.get(doc(db,path))).data() ?? null,
        set: (path, data) => tx.set(doc(db,path),data),
        delete: path => tx.delete(doc(db,path)),
      }))};
      const command = (actor,peer,action,requestRevision,peerPublicId=ids[peer]) =>
        changeOrdinaryFriendship({store,auth:auth(actor),action,peerUid:peer,peerPublicId,requestRevision});
      const pair = pairKey(a,b);
      const graph = doc(db,'deda_friendships',pair);
      const view = uid => getDocFromServer(doc(client(uid), protectedPaths(uid)[2]));
      await assert.rejects(command(a,b,'send',undefined,ids[a]), /friendship-peer-mismatch/);
      await assert.rejects(changeOrdinaryFriendship({store,auth:{uid:a,
        token:{firebase:{sign_in_provider:'password'}}},action:'send',peerUid:b,peerPublicId:ids[b]}),
        /friendship-identity/);
      const sent = await command(a,b,'send');
      assert.equal(sent.status,'pending');
      assert.equal(sent.requestRevision,2);
      assert.deepEqual((await view(a)).data().friends,[sent]);
      assert.deepEqual((await view(b)).data().friends,[sent]);
      await assertFails(getDocFromServer(doc(client(unverified), protectedPaths(b)[2])));
      await assertFails(updateDoc(doc(client(b),graph.path),{status:'accepted'}));
      await assert.rejects(command(a,b,'accept',2), /friendship-recipient-required/);
      await assert.rejects(command(b,a,'accept',1), /friendship-request-stale/);
      const rejected = await command(b,a,'reject',2);
      assert.equal(rejected.status,'rejected');
      const requestedAgain = await command(a,b,'send',2);
      assert.notEqual(requestedAgain.requestRevision,2);
      await assert.rejects(command(b,a,'accept',2), /friendship-request-stale/);
      const accepted = await command(b,a,'accept',requestedAgain.requestRevision);
      assert.equal(accepted.status,'accepted');
      assert.deepEqual((await view(a)).data().friends,[accepted]);
      assert.deepEqual((await view(b)).data().friends,[accepted]);
      assert.deepEqual((await getDocFromServer(graph)).data(),accepted);
      await command(a,b,'remove',requestedAgain.requestRevision);
      assert.equal((await getDocFromServer(graph)).exists(),false);
      for (const uid of [a,b]) {
        const account = (await view(uid)).data();
        assert.deepEqual(account.friends,[]);
        assert.equal(account.profile.originalId,ids[uid]);
        assert.deepEqual((await getDocFromServer(doc(db, `deda_lab_uid_authority/${uid}/accountHistory/${account.revision}`))).data(),account);
      }
      assert.deepEqual(await readHome(first,a),[42,ids[a]]);
      const crossed = await Promise.allSettled([command(a,b,'send'),command(b,a,'send')]);
      assert.equal(crossed.filter(x=>x.status==='fulfilled').length,1);
      assert.deepEqual((await view(a)).data().friends,(await view(b)).data().friends);
      // Only the trusted test backend seeds existing canonical source records.
      // Initial Google enrollment does not grant currency or frame ownership.
      const buy = (uid, frameId, principal=auth(uid)) =>
        checkout.purchaseOrdinaryGoogleFrame({store,auth:principal,frameId,now:Timestamp.now()});
      const root = uid => protectedPaths(uid)[0];
      const inventory = uid => protectedPaths(uid)[1];
      const gifted = uid => 'deda_diamond_gift_balances/'+ids[uid];
      await assert.rejects(buy(a,'FRAME_03'), /wallet-gift-source-unproven/);
      for (const uid of [a,b]) {
        const before = (await getDocFromServer(doc(db,inventory(uid)))).data();
        await setDoc(doc(db,root(uid)+'/inventorySources/current'),before);
        await setDoc(doc(db,root(uid)+'/inventoryHistory/1'),before);
        await setDoc(doc(db,'deda_native_account_cosmetics/'+ids[uid]),
          {originalId:ids[uid],ownedFrames:[],pendingFrames:[]});
        await setDoc(doc(db,gifted(uid)), {publicId:ids[uid],ownerUid:uid,balance:uid===a?500:10});
      }
      await updateDoc(doc(db,root(a)),{'balances.earnedDiamonds':800,version:3});
      await assert.rejects(buy(b,'FRAME_03'), /store-insufficient-diamonds/);
      await assert.rejects(buy(a,'FRAME_01'), /store-frame-invalid/);
      await assert.rejects(buy(a,'FRAME_03',{uid:a,token:{firebase:{sign_in_provider:'password'}}}),
        /ordinary-google-provider/);
      await assertFails(updateDoc(doc(first,root(a)),{'balances.earnedDiamonds':10000}));
      await assertFails(setDoc(doc(first,root(a)+'/framePurchases/FRAME_03'),{cost:0}));
      const purchases = await Promise.all([buy(a,'FRAME_03'),buy(a,'FRAME_03')]);
      assert.equal(purchases.filter(x=>!x.replayed).length,1);
      const paid = purchases.find(x=>!x.replayed);
      assert.deepEqual(paid.payment,{earnedDiamonds:800,giftedDiamonds:200,managerDiamonds:0});
      assert.equal((await getDocFromServer(doc(db,gifted(a)))).data().balance,300);
      assert.equal((await getDocFromServer(doc(db,gifted(b)))).data().balance,10);
      const owned = (await getDocFromServer(doc(first,inventory(a)))).data();
      assert.equal(owned.frames.length,1);
      assert.equal(owned.frames[0].ownership.uid,a);
      assert.equal(owned.frames[0].receipt.cost,1000);
      assert.deepEqual((await getDocFromServer(doc(client(b),inventory(b)))).data().frames,[]);
      await assertFails(getDocFromServer(doc(client(b),inventory(a))));
      assert.deepEqual(await readHome(first,a),[42,ids[a]]);
      await assert.rejects(buy(a,'FRAME_05'), /store-insufficient-diamonds/);
      await updateDoc(doc(db,root(a)),{'balances.earnedDiamonds':1500,version:5});
      const next = await buy(a,'FRAME_05');
      assert.deepEqual(next.payment,{earnedDiamonds:1000,giftedDiamonds:0,managerDiamonds:0});
      assert.equal(next.state.balances.earnedDiamonds,500);
      assert.deepEqual(next.view.frames.map(f=>f.frameId),['FRAME_03','FRAME_05']);
      // Settlement/issuance is a separate operation, modelled here by the
      // trusted demo issuer. Claims consume the existing pending pair only.
      const adminId='SyntheticGiftUID0001';
      const weekId='2026-10-31', weeklyId='deda-weekly-'+weekId+'-'+ids[a].slice(1);
      const createdAt=Timestamp.fromMillis(Date.UTC(2026,10,7,4));
      const claim = (uid,giftId,weekId=null,now=Timestamp.now()) =>
        checkout.claimOrdinaryGoogleDiamondGift({store,auth:auth(uid),giftId,weekId,now});
      const adminPath='deda_diamond_gifts/'+adminId;
      const pendingAdmin={giftId:adminId,sourceType:'admin',adminUid:fixture,
        targetPublicId:ids[a],amount:75,status:'pending',createdAt};
      const pendingWeekly={giftId:weeklyId,sourceType:'weekly_league',
        adminUid:'deda-weekly-league-system',targetPublicId:ids[a],amount:250,status:'pending',createdAt};
      await setDoc(doc(db,adminPath),pendingAdmin);
      await assert.rejects(claim(a,adminId), /hadaya-claim-issued-receipt/);
      const pending = {...next.view,revision:next.view.revision+1,
        diamondGifts:[{giftId:adminId,uid:a,sourceType:'admin',weekId:null,amount:75,
          status:'pending',createdMs:createdAt.toMillis(),receivedMs:null},
        {giftId:'deda-weekly-'+weekId+'-'+a,uid:a,sourceType:'weekly_league',weekId,amount:250,
          status:'pending',createdMs:createdAt.toMillis(),receivedMs:null}]};
      await setDoc(doc(db,'deda_diamond_gifts/'+weeklyId),pendingWeekly);
      for(const path of [inventory(a),root(a)+'/inventorySources/current',
          root(a)+'/inventoryHistory/'+pending.revision]) {
        await setDoc(doc(db,path),pending);
      }
      await assert.rejects(claim(a,adminId), /hadaya-claim-admin-proof/);
      await setDoc(doc(db,'admin_audit/'+adminId),{action:'diamond_gift_created',
        sourceCollection:'deda_diamond_gifts',sourceId:adminId,adminUid:fixture,
        adminRole:'general_manager',amount:75,createdAt});
      await assert.rejects(claim(b,adminId), /hadaya-claim-issued-receipt/);
      await assert.rejects(claim(b,weeklyId,weekId), /hadaya-claim-id/);
      await assert.rejects(claim(a,weeklyId,weekId,Timestamp.fromMillis(createdAt.toMillis()-1)),
        /hadaya-claim-issued-receipt/);
      assert.equal((await getDocFromServer(doc(first,adminPath))).data().amount,75);
      assert.equal((await getDocFromServer(doc(first,'deda_diamond_gifts/'+weeklyId))).data().amount,250);
      await assertFails(getDocFromServer(doc(client(b),adminPath)));
      await assertFails(getDocs(collection(first,'deda_diamond_gifts')));
      await assertFails(updateDoc(doc(first,adminPath),{status:'received'}));
      const claims = await Promise.allSettled([claim(a,adminId),claim(a,adminId)]);
      const applied=claims.filter(x=>x.status==='fulfilled'&&!x.value.replayed);
      assert.equal(applied.length,1);
      assert.equal(applied[0].value.balance,375);
      for(const race of claims.filter(x=>x.status==='rejected')){
        assert.match(race.reason.message,/hadaya-claim-(inventory|issued-receipt)/);
      }
      // The web emulator transaction wrapper can observe a concurrent newer
      // proof and fail closed. Reopening after the conflict must replay only.
      assert.deepEqual(await claim(a,adminId),{replayed:true,balance:375,amount:75});
      assert.equal((await claim(a,weeklyId,weekId)).balance,625);
      assert.equal((await claim(a,weeklyId,weekId)).replayed,true);
      assert.equal((await getDocFromServer(doc(db,gifted(b)))).data().balance,10);
      assert.equal((await getDocFromServer(doc(db,root(a)))).data().balances.earnedDiamonds,500);
      const postGift = await buy(a,'FRAME_06');
      assert.deepEqual(postGift.payment,{earnedDiamonds:500,giftedDiamonds:500,managerDiamonds:0});
      assert.equal((await getDocFromServer(doc(db,gifted(a)))).data().balance,125);
      assert.equal(postGift.view.diamondGifts.filter(g=>g.status==='received').length,2);


    });

  } finally {
    await env.cleanup();
  }
});
