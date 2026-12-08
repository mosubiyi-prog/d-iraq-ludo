    // Original symmetric relationship graph. No client reads/writes the other
    // member's private account projection, wallet, or receipt history.
    function sparkFriendActor() {
      return request.auth != null && admittedOrdinaryGoogleHome(request.auth.uid);
    }
    function sparkFriendPublic(uid, publicId, name) {
      let owner = get(/databases/$(database)/documents/deda_google_original_ids/$(uid)).data;
      let route = get(/databases/$(database)/documents/deda_share_ids/$(publicId)).data;
      return uid is string && uid.matches('^[A-Za-z0-9_-]{6,128}$') &&
        !uid.matches('.*__.*') && publicId is string && publicId.matches('^@DEDA-[A-HJ-NP-Z2-9]{6}$') &&
        owner.publicId == publicId && route.ownerUid == uid && route.publicId == publicId &&
        route.kind == 'personal' && route.active == true && route.displayName == name &&
        name is string && name.size() >= 2 && name.size() <= 60;
    }
    function sparkFriendPair(id,a,b) {
      return a is string && b is string && a != b &&
        (a < b ? id == a + '__' + b : id == b + '__' + a);
    }
    function sparkFriendNew(id,row) {
      return row.keys().hasOnly(['pairKey','members','requesterUid','recipientUid',
        'requesterPublicId','recipientPublicId','requesterName','recipientName','status','requestRevision']) &&
        row.pairKey == id && sparkFriendPair(id,row.requesterUid,row.recipientUid) &&
        row.requesterUid == request.auth.uid && row.members == [row.requesterUid,row.recipientUid] &&
        row.requesterPublicId != row.recipientPublicId && row.status == 'pending' &&
        row.requestRevision is int && row.requestRevision > 0 &&
        row.requestRevision <= 9007199254740990 &&
        sparkFriendPublic(row.requesterUid,row.requesterPublicId,row.requesterName) &&
        sparkFriendPublic(row.recipientUid,row.recipientPublicId,row.recipientName);
    }
    function sparkFriendMissingPair(id) {
      let parts=id.split('__');
      return parts.size()==2 && sparkFriendPair(id,parts[0],parts[1]) &&
        [parts[0],parts[1]].hasAny([request.auth.uid]);
    }
    // Existing public directory only: exact identity lookup, never list or
    // private account reads. No new public document is synthesized.
    match /deda_share_ids/{id} {
      allow get: if sparkFriendActor() &&
        resource.data.keys().hasOnly(['publicId','ownerUid','kind','active','displayName','createdAt','updatedAt'])
        && sparkFriendPublic(resource.data.ownerUid,id,resource.data.displayName);
    }
    match /deda_social_profiles/{id} {
      allow get: if sparkFriendActor() &&
        resource.data.keys().hasOnly(['publicId','ownerUid','displayName',
          'avatarStyle','frameStyle','backgroundStyle','level','badges']) &&
        resource.data.publicId == id &&
        sparkFriendPublic(resource.data.ownerUid,id,resource.data.displayName);
    }
    match /deda_friendships/{id} {
      allow get: if sparkFriendActor() &&
        (exists(/databases/$(database)/documents/deda_friendships/$(id))
          ? resource.data.members.hasAny([request.auth.uid]) : sparkFriendMissingPair(id));
      allow list: if sparkFriendActor() && resource.data.members.hasAny([request.auth.uid]);
      allow create: if sparkFriendActor() && sparkFriendNew(id,request.resource.data)
        && request.resource.data.requestRevision == 1;
      allow update: if sparkFriendActor() && (
        (resource.data.status == 'pending' && resource.data.recipientUid == request.auth.uid &&
          request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status']) &&
          request.resource.data.status in ['accepted','rejected']) ||
        (resource.data.status in ['removed','rejected'] &&
          resource.data.members.hasAny([request.auth.uid]) &&
          sparkFriendNew(id,request.resource.data) &&
          request.resource.data.requestRevision == resource.data.requestRevision + 1)
      );
      // Keep a terminal record so an old notification cannot become valid
      // again after remove + resend. Clients do not delete the revision.
      allow update: if sparkFriendActor() &&
        resource.data.status == 'accepted' && resource.data.members.hasAny([request.auth.uid]) &&
        request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status']) &&
        request.resource.data.status == 'removed';
    }
