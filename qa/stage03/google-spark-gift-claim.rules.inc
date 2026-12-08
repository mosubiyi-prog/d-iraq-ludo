    // Spark candidate: claim only an already-issued and protected gift.
    // Composed with google-existing-home-read; no function, issuer or grant.
    function sparkGiftPath(id) {
      return /databases/$(database)/documents/deda_diamond_gifts/$(id);
    }
    function sparkBalancePath(publicId) {
      return /databases/$(database)/documents/deda_diamond_gift_balances/$(publicId);
    }
    function sparkInventoryPath(uid, bucket, id) {
      return /databases/$(database)/documents/deda_lab_uid_authority/$(uid)/$(bucket)/$(id);
    }
    function sparkGiftOriginal(uid) {
      return get(/databases/$(database)/documents/deda_google_original_ids/$(uid)).data.publicId;
    }
    function sparkGiftRow(uid, gift, week, received) {
      return {
        'giftId': week == null ? gift.giftId : 'deda-weekly-' + week + '-' + uid,
        'uid': uid, 'sourceType': gift.sourceType, 'weekId': week,
        'amount': gift.amount, 'status': gift.status,
        'createdMs': gift.createdAt.toMillis(), 'receivedMs': received
      };
    }
    function sparkGiftIdentity(gift, id, publicId, week) {
      return gift.giftId == id && gift.targetPublicId == publicId
        && gift.createdAt is timestamp && gift.amount is int
        && gift.amount > 0 && gift.amount <= 1000000
        && ((gift.sourceType == 'admin' && week == null && gift.adminUid is string
            && gift.adminUid != request.auth.uid && id.matches('^[A-Za-z0-9]{20}$'))
          || (gift.sourceType == 'weekly_league' && week is string
            && week.matches('^20[0-9]{2}-[0-9]{2}-[0-9]{2}$')
            && gift.adminUid == 'deda-weekly-league-system'
            && id == 'deda-weekly-' + week + '-' + publicId.split('@')[1]));
    }
    function sparkGiftBalance(uid, publicId, id, amount, next) {
      let w = sparkBalancePath(publicId);
      let old = get(w).data;
      return next.publicId == publicId && next.ownerUid == uid &&
        next.lastClaimGiftId == id && next.updatedAt == request.time &&
        next.balance is int && next.balance >= amount && next.balance <= 9007199254740990 &&
        (!exists(w)
          ? next.balance == amount && next.createdAt == request.time &&
            next.keys().hasOnly(['publicId','ownerUid','balance','lastClaimGiftId','updatedAt','createdAt'])
          : old.publicId == publicId && old.ownerUid == uid &&
            old.balance is int && old.balance >= 0 && next.balance == old.balance + amount &&
            next.diff(old).affectedKeys().hasOnly(['balance','lastClaimGiftId','updatedAt']));
    }
    function sparkGiftInventory(uid, before, after, oldRow, nextRow) {
      return before.uid == uid && before.format == 1 && before.complete == true &&
        after.diff(before).affectedKeys().hasOnly(['revision','diamondGifts']) &&
        after.revision == before.revision + 1 &&
        before.diamondGifts is list && after.diamondGifts is list &&
        after.diamondGifts.size() == before.diamondGifts.size() &&
        after.diamondGifts.size() <= 200 &&
        after.diamondGifts.toSet().size() == after.diamondGifts.size() &&
        before.diamondGifts.hasAll([oldRow]) &&
        after.diamondGifts.hasAll(before.diamondGifts.removeAll([oldRow])) &&
        after.diamondGifts.hasAll([nextRow]);
    }
    function sparkGiftClaimCommit(uid) {
      let publicId = sparkGiftOriginal(uid);
      let wallet = sparkBalancePath(publicId);
      let nw = getAfter(wallet).data;
      let gift = sparkGiftPath(nw.lastClaimGiftId);
      let g = get(gift).data;
      let n = getAfter(gift).data;
      let p = sparkInventoryPath(uid,'inventory','current');
      let b = get(p).data;
      let a = getAfter(p).data;
      return sparkGiftClaimProof(uid,publicId,g,n,b,a,nw);
    }
    function sparkGiftClaimProof(uid,publicId,g,n,b,a,nw) {
      let id = nw.lastClaimGiftId;
      let row = a.diamondGifts[a.diamondGifts.size()-1];
      let s = sparkInventoryPath(uid,'inventorySources','current');
      let h = sparkInventoryPath(uid,'inventoryHistory',string(a.revision));
      return admittedOrdinaryGoogleHome(uid) &&
        sparkGiftIdentity(g,id,publicId,row.weekId) &&
        g.status == 'pending' && n.status == 'received' &&
        n.diff(g).affectedKeys().hasOnly(['status','claimedAt']) &&
        n.claimedAt is timestamp && n.claimedAt >= g.createdAt &&
        n.claimedAt <= request.time && n.claimedAt >= request.time-duration.value(2,'m') &&
        row == sparkGiftRow(uid,n,row.weekId,n.claimedAt.toMillis()) &&
        sparkGiftInventory(uid,b,a,sparkGiftRow(uid,g,row.weekId,null),row) &&
        sparkGiftBalance(uid,publicId,id,g.amount,nw) &&
        get(s).data == b && getAfter(s).data == a && !exists(h) && getAfter(h).data == a;
    }
    match /deda_diamond_gifts/{id} {
      allow update: if request.auth != null
        && id == getAfter(sparkBalancePath(sparkGiftOriginal(request.auth.uid))).data.lastClaimGiftId
        && sparkGiftClaimCommit(request.auth.uid);
    }
    match /deda_diamond_gift_balances/{id} {
      allow get: if request.auth != null && admittedOrdinaryGoogleHome(request.auth.uid)
        && id == sparkGiftOriginal(request.auth.uid)
        && (!exists(sparkBalancePath(id))
          || resource.data.publicId == id && resource.data.ownerUid == request.auth.uid);
      allow create, update: if request.auth != null && id == sparkGiftOriginal(request.auth.uid)
        && sparkGiftClaimCommit(request.auth.uid);
    }
    match /deda_lab_uid_authority/{uid} {
      match /inventory/current {
        allow update: if request.auth != null && request.auth.uid == uid && sparkGiftClaimCommit(uid);
      }
      match /inventorySources/current {
        allow get: if admittedOrdinaryGoogleHome(uid);
        allow update: if request.auth != null && request.auth.uid == uid && sparkGiftClaimCommit(uid);
      }
      match /inventoryHistory/{id} {
        allow create: if request.auth != null && request.auth.uid == uid
          && id == string(getAfter(sparkInventoryPath(uid,'inventory','current')).data.revision)
          && sparkGiftClaimCommit(uid);
      }
    }
