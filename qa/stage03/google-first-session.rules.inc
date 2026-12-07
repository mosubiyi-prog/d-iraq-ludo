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
