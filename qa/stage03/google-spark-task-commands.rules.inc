    // Explicit isolated candidate; the app submits intent only. The trusted
    // test worker writes results, protected balances, ledger and quiz state.
    match /deda_lab_uid_authority/{uid}/taskCommands/{id} {
      allow get: if admittedOrdinaryGoogleHome(uid);
      allow create: if admittedOrdinaryGoogleHome(uid)
        && request.resource.data.keys().hasOnly([
          'format','uid','dayId','action','target','choice','selection','createdAt'])
        && request.resource.data.keys().hasAll([
          'format','uid','dayId','action','target','choice','selection','createdAt'])
        && request.resource.data.format == 1 && request.resource.data.uid == uid
        && request.resource.data.dayId is string
        && request.resource.data.dayId.matches('^20[0-9]{2}-[0-9]{2}-[0-9]{2}$')
        && id == request.resource.data.dayId + '__' + request.resource.data.action + '__' + request.resource.data.target
        && request.resource.data.createdAt == request.time
        && (
          (request.resource.data.action == 'login' && request.resource.data.target == 'login'
            && request.resource.data.choice == null && request.resource.data.selection == null)
          || (request.resource.data.action == 'quiz_open' && request.resource.data.target == 'quiz'
            && request.resource.data.choice == null && request.resource.data.selection is list
            && request.resource.data.selection.size() == 5)
          || (request.resource.data.action == 'answer' && request.resource.data.target is string
            && request.resource.data.target.matches('^[a-z0-9_]{1,96}$')
            && request.resource.data.choice is int && request.resource.data.choice >= 0
            && request.resource.data.choice <= 3 && request.resource.data.selection == null)
        );
    }
    match /deda_lab_uid_authority/{uid}/taskResponses/{id} {
      allow get: if admittedOrdinaryGoogleHome(uid);
    }
