    // Emulator-only overlay. Existing storage, no new collections, no grants
    // or app-side provisioning. Ordinary users cannot open the lab fixture.
    function ordinaryGoogleLabPrincipal(uid) {
      return request.auth != null && request.auth.uid == uid
        && uid != 'PLmG06Uhhheef1hDE2MLfX6DEpg2'
        && request.auth.token.firebase.sign_in_provider == 'google.com';
    }
    function admittedOrdinaryGoogleHome(uid) {
      return ordinaryGoogleLabPrincipal(uid)
        && get(/databases/$(database)/documents/deda_sessions/$(uid)).data.accountKey == 'google:' + uid
        && get(/databases/$(database)/documents/deda_sessions/$(uid)).data.uid == uid
        && exists(/databases/$(database)/documents/deda_google_original_ids/$(uid));
    }
    match /deda_sessions/{uid} {
      allow get: if ordinaryGoogleLabPrincipal(uid);
    }
    match /users/{uid} {
      allow get: if ordinaryGoogleLabPrincipal(uid);
    }
    match /deda_share_ids/{id} {
      allow get: if ordinaryGoogleLabPrincipal(request.auth.uid)
        && id.matches('^@DEDA-[A-HJ-NP-Z2-9]{6}$')
        && (!exists(/databases/$(database)/documents/deda_share_ids/$(id))
            || resource.data.ownerUid == request.auth.uid);
    }
    match /deda_google_original_ids/{uid} {
      allow get: if admittedOrdinaryGoogleHome(uid);
    }
    match /deda_lab_uid_private/{uid} {
      allow get: if admittedOrdinaryGoogleHome(uid)
        && (!exists(/databases/$(database)/documents/deda_lab_uid_private/$(uid))
            || resource.data.uid == uid);
      allow create: if admittedOrdinaryGoogleHome(uid) && valid(uid, request.resource.data)
        && request.resource.data.version == 1 && newReceipt(uid, request.resource.data);
      allow update: if admittedOrdinaryGoogleHome(uid) && valid(uid, request.resource.data)
        && resource.data.uid == uid && request.resource.data.version == resource.data.version + 1
        && newReceipt(uid, request.resource.data);
      match /versions/{id} {
        allow get: if admittedOrdinaryGoogleHome(uid);
        allow create: if admittedOrdinaryGoogleHome(uid) && valid(uid, request.resource.data)
          && request.resource.data.mutationId == id
          && getAfter(/databases/$(database)/documents/deda_lab_uid_private/$(uid)).data == request.resource.data
          && (!exists(/databases/$(database)/documents/deda_lab_uid_private/$(uid))
            || get(/databases/$(database)/documents/deda_lab_uid_private/$(uid)).data.mutationId != id);
      }
    }
    // Exact existing receipt only; no enumeration. The recipient must
    // match the verified canonical public ID, not a name or phone.
    match /deda_diamond_gifts/{id} {
      allow get: if admittedOrdinaryGoogleHome(request.auth.uid)
        && resource.data.giftId == id
        && resource.data.sourceType in ['weekly_league','admin']
        && resource.data.targetPublicId ==
          get(/databases/$(database)/documents/deda_google_original_ids/$(request.auth.uid)).data.publicId;
    }
    match /support_requests/{id} {
      allow read: if admittedOrdinaryGoogleHome(resource.data.ownerUid);
      allow create: if admittedOrdinaryGoogleHome(request.resource.data.ownerUid)
        && request.resource.data.accountKey == request.auth.uid
        && request.resource.data.phone == ''
        && !request.resource.data.keys().hasAny([
          'linkedPlaceId','linkedPlaceName','linkedApprovalNumber',
          'linkedLatitude','linkedLongitude','linkedSourceRequestId'
        ])
        && labSupportTicketShape(request.resource.data);
    }
    // No authority or value is minted. The only possible initialization
    // is an atomic, empty version-one record, during first enrollment.
    function ordinaryEmptyHomeEnrollment(uid) {
      let original = /databases/$(database)/documents/deda_google_original_ids/$(uid);
      let user = /databases/$(database)/documents/users/$(uid);
      let progress = /databases/$(database)/documents/deda_lab_uid_authority/$(uid);
      let inventory = /databases/$(database)/documents/deda_lab_uid_authority/$(uid)/inventory/current;
      let account = /databases/$(database)/documents/deda_lab_uid_authority/$(uid)/account/current;
      let profile = getAfter(user).data;
      return ordinaryGoogleLabPrincipal(uid)
        && !exists(original) && !exists(user)
        && !exists(progress) && !exists(inventory) && !exists(account)
        && existsAfter(progress) && existsAfter(inventory) && existsAfter(account)
        && profile.accountKey == 'google:' + uid && profile.authMethod == 'google.com'
        && profile.accountType == 'user' && profile.createdAt == request.time
        && profile.name is string && profile.name.size() >= 2 && profile.name.size() <= 60
        && profile.sharePersonalId == getAfter(original).data.publicId;
    }
    function ordinaryInitialAccount(uid) {
      let profile = getAfter(/databases/$(database)/documents/users/$(uid)).data;
      return {
        'format': 1, 'uid': uid, 'revision': 1, 'complete': true,
        'friends': [], 'tasks': [], 'league': [],
        'profile': {'displayName': profile.name, 'originalId': profile.sharePersonalId,
          'activeId': profile.sharePersonalId, 'fixedColor': null}
      };
    }
    match /deda_lab_uid_authority/{uid} {
      allow get: if admittedOrdinaryGoogleHome(uid) && resource.data.accountKey == uid;
      allow create: if ordinaryEmptyHomeEnrollment(uid) && request.resource.data == {
        'format': 1, 'accountKey': uid, 'version': 1,
        'initializedBy': '7883987d19faf24a2b35f3c162b4efcc98ab4da068b1ecb23a12659d5c9ab42e',
        'balances': {'points': 0, 'coins': 0, 'xp': 0, 'earnedDiamonds': 0}
      };
      match /inventory/current {
        allow get: if admittedOrdinaryGoogleHome(uid) && resource.data.uid == uid;
        allow create: if ordinaryEmptyHomeEnrollment(uid) && request.resource.data == {
          'format': 1, 'uid': uid, 'revision': 1, 'complete': true,
          'frames': [], 'idGifts': [], 'diamondGifts': []
        };
      }
      match /account/current {
        allow get: if admittedOrdinaryGoogleHome(uid) && resource.data.uid == uid;
        allow create: if ordinaryEmptyHomeEnrollment(uid)
          && request.resource.data == ordinaryInitialAccount(uid);
      }
      // Direct own-state reads only. Requests, awards and point mutations
      // retain their existing trusted authority and are not enabled here.
      match /dailyLogin/{dayId} { allow get: if admittedOrdinaryGoogleHome(uid); }
      match /dailyAwards/{dayId} { allow get: if admittedOrdinaryGoogleHome(uid); }
      match /taskAwardHistory/current { allow get: if admittedOrdinaryGoogleHome(uid); }
      match /dailyQuiz/{dayId} { allow get: if admittedOrdinaryGoogleHome(uid); }
      match /quizCycles/current { allow get: if admittedOrdinaryGoogleHome(uid); }

    }
