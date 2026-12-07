    // First Google entry and subsequent starts use the same account key.
    match /deda_sessions/{googleUid} {
      allow create: if request.auth != null
        && request.auth.uid == googleUid
        && request.auth.token.firebase.sign_in_provider == 'google.com'
        && request.resource.data.keys().hasOnly(['uid', 'accountKey', 'signedInAt', 'lastSeenAt'])
        && request.resource.data.uid == googleUid
        && request.resource.data.accountKey == 'google:' + googleUid
        && request.resource.data.signedInAt == request.time
        && request.resource.data.lastSeenAt == request.time;
    }

    function googleAccountOwner(uid) {
      return request.auth != null && request.auth.uid == uid
        && request.auth.token.firebase.sign_in_provider == 'google.com';
    }
    function freeGooglePersonalId(id) {
      return id is string && id.matches('^@DEDA-[A-HJ-NP-Z2-9]{6}$')
        && !exists(/databases/$(database)/documents/deda_share_ids/$(id))
        && !exists(/databases/$(database)/documents/deda_stage71_admin_catalog/$(id))
        && !exists(/databases/$(database)/documents/deda_stage71_granted_registry/$(id))
        && !exists(/databases/$(database)/documents/deda_owned_identifier_registry/$(id))
        && !exists(/databases/$(database)/documents/deda_public_alias_routes/$(id))
        && !exists(/databases/$(database)/documents/deda_public_active_aliases/$(id));
    }
    match /deda_google_original_ids/{uid} {
      allow get: if googleAccountOwner(uid);
      allow create: if googleAccountOwner(uid)
        && request.resource.data.keys().hasOnly(['publicId'])
        && freeGooglePersonalId(request.resource.data.publicId)
        && getAfter(/databases/$(database)/documents/deda_share_ids/$(request.resource.data.publicId)).data.ownerUid == uid
        && getAfter(/databases/$(database)/documents/users/$(uid)).data.sharePersonalId == request.resource.data.publicId;
    }
    match /deda_share_ids/{id} {
      allow create: if request.auth != null && googleAccountOwner(request.auth.uid)
        && request.resource.data.keys().hasAll(['publicId','kind','displayName','ownerUid','active','createdAt','updatedAt'])
        && request.resource.data.keys().size() == 7
        && request.resource.data.publicId == id && request.resource.data.kind == 'personal'
        && request.resource.data.displayName is string
        && request.resource.data.ownerUid == request.auth.uid && request.resource.data.active == true
        && request.resource.data.createdAt == request.time && request.resource.data.updatedAt == request.time
        && !exists(/databases/$(database)/documents/deda_google_original_ids/$(request.auth.uid))
        && getAfter(/databases/$(database)/documents/deda_google_original_ids/$(request.auth.uid)).data.publicId == id;
    }
    match /users/{uid} {
      allow create: if googleAccountOwner(uid)
        && request.resource.data.keys().hasOnly(['accountKey','accountType','name','sharePersonalId','authMethod','createdAt','updatedAt'])
        && request.resource.data.accountKey == 'google:' + uid
        && request.resource.data.accountType == 'user'
        && request.resource.data.authMethod == 'google.com'
        && request.resource.data.name is string
        && request.resource.data.createdAt == request.time && request.resource.data.updatedAt == request.time
        && get(/databases/$(database)/documents/deda_sessions/$(uid)).data.accountKey == 'google:' + uid
        && getAfter(/databases/$(database)/documents/deda_google_original_ids/$(uid)).data.publicId == request.resource.data.sharePersonalId;
    }
