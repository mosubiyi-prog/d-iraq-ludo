// Trusted Firestore transaction behind the local demo or isolated signed lab gate.
// Caller must supply the verified auth principal (never fields from UI data).
import {isDeepStrictEqual as equal} from 'node:util';
import authority from './ordinary-google-authority.cjs';

const requireThat = (ok, code) => { if (!ok) throw new Error(code); };
const uidOk = uid => typeof uid === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(uid) && !uid.includes('__');
const publicIdOk = id => typeof id === 'string' && /^@DEDA-[A-HJ-NP-Z2-9]{6}$/.test(id);
const base = uid => `deda_lab_uid_authority/${uid}`;
export const pairKey = (a, b) => [a, b].sort().join('__');

export async function changeOrdinaryFriendship({store, auth, action, peerUid, peerPublicId, requestRevision}) {
  requireThat(authority.isOrdinaryCommandStore(store),'friendship-command-store-held');
  const uid = auth?.uid;
  requireThat(auth?.token?.firebase?.sign_in_provider === 'google.com' && uidOk(uid)
    && uidOk(peerUid) && uid !== peerUid && publicIdOk(peerPublicId), 'friendship-identity');
  requireThat(['send','accept','reject','remove'].includes(action), 'friendship-action');
  const id = pairKey(uid, peerUid);
  const graph = `deda_friendships/${id}`;
  return store.runTransaction(async tx => {
    async function verified(uid) {
      const [s, registration, user, account, source] = await Promise.all([
        `deda_sessions/${uid}`, `deda_google_original_ids/${uid}`, `users/${uid}`,
        `${base(uid)}/account/current`, `${base(uid)}/accountSources/current`,
      ].map(p => tx.get(p)));
      const id = registration?.publicId;
      requireThat(publicIdOk(id) && s?.uid === uid && s.accountKey === 'google:' + uid
        && user?.accountKey === s.accountKey && user.sharePersonalId === id
        && user.accountType === 'user' && user.authMethod === 'google.com'
        && account?.uid === uid && account.format === 1 && account.complete === true
        && account.profile?.originalId === id && account.profile.displayName === user.name
        && typeof user.name === 'string' && user.name.length > 0 && user.name.length <= 96
        && user.name.trim() === user.name && !/[<>\x00-\x1f]/.test(user.name)
        && Number.isSafeInteger(account.revision) && account.revision >= 1
        && account.revision < Number.MAX_SAFE_INTEGER - 1
        && Array.isArray(account.friends), 'friendship-account-unverified');
      const [route, before, after] = await Promise.all([
        `deda_share_ids/${id}`, `${base(uid)}/accountHistory/${account.revision}`,
        `${base(uid)}/accountHistory/${account.revision + 1}`,
      ].map(p => tx.get(p)));
      requireThat(route?.ownerUid === uid && route.publicId === id && route.active === true
        && route.kind === 'personal' && after === null
        && ((account.revision === 1 && account.friends.length === 0 && source === null && before === null)
          || (equal(source, account) && equal(before, account))), 'friendship-source-changed');
      return {account,id,before};
    }
    const [actor, peer, old] = await Promise.all([verified(uid), verified(peerUid), tx.get(graph)]);
    requireThat(peer.id === peerPublicId && actor.id !== peer.id
      && actor.account.profile.activeId !== peer.id
      && peer.account.profile.activeId !== actor.id, 'friendship-peer-mismatch');
    for (const {account} of [actor, peer]) {
      const rows = account.friends.filter(row => row.pairKey === id);
      requireThat(equal(rows, old === null ? [] : [old]), 'friendship-projection-mismatch');
    }
    if (old !== null) {
      requireThat(old.pairKey === id && ((old.requesterUid === uid && old.recipientUid === peerUid
        && old.requesterPublicId === actor.id && old.recipientPublicId === peer.id)
        || (old.requesterUid === peerUid && old.recipientUid === uid
        && old.requesterPublicId === peer.id && old.recipientPublicId === actor.id))
        && equal(old.members, [old.requesterUid, old.recipientUid]), 'friendship-graph-mismatch');
    }
    let next;
    if (action === 'send') {
      requireThat(old === null || (old.status === 'rejected' && old.requestRevision === requestRevision),
        'friendship-request-already-present');
      requireThat(old !== null || requestRevision === undefined, 'friendship-request-stale');
      next = {pairKey:id,members:[uid,peerUid],requesterUid:uid,recipientUid:peerUid,
        requesterPublicId:actor.id,recipientPublicId:peer.id,requesterName:actor.account.profile.displayName,
        recipientName:peer.account.profile.displayName,status:'pending',
        requestRevision:Math.min(actor.account.revision,peer.account.revision)+1};
    } else {
      requireThat(old !== null && Number.isSafeInteger(requestRevision) && old.requestRevision === requestRevision,
        'friendship-request-stale');
      if (action === 'remove') {
        requireThat(old.status === 'accepted', 'friendship-not-accepted');
        next = null;
      } else {
        requireThat(old.status === 'pending' && old.recipientUid === uid, 'friendship-recipient-required');
        next = {...old, status:action === 'accept' ? 'accepted' : 'rejected'};
      }
    }
    for (const {account,before} of [actor,peer]) {
      const b = base(account.uid);
      const friends = account.friends.filter(row => row.pairKey !== id);
      if (next !== null) friends.push(next);
      requireThat(friends.length <= 200,'friendship-limit');
      const updated = {...account, revision:account.revision+1, friends};
      if (before === null) tx.set(`${b}/accountHistory/${account.revision}`,account);
      tx.set(`${b}/account/current`,updated);
      tx.set(`${b}/accountSources/current`,updated);
      tx.set(`${b}/accountHistory/${updated.revision}`,updated);
    }
    if (next === null) tx.delete(graph);
    else tx.set(graph,next);
    return next;
  });
}
