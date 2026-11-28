import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/widgets.dart';
import 'deda_protected_section_entry.dart';
import 'deda_section_state.dart';
import 'deda_stage03_lab_uid_storage_2026_11_25.dart';

/// Adds the approved UID lease to the existing section lifetime. Cleanup and
/// async operation fencing remain in DedaSectionState; no parallel auth lane.
mixin DedaStage04MapLifetime<T extends StatefulWidget>
    on State<T>, DedaSectionState<T> {
  bool Function()? _mapLease;
  StreamSubscription<User?>? _mapAuth;

  @override
  bool get dedaSectionCurrent => super.dedaSectionCurrent &&
      (!DedaStage03LabStorage.mapLabMode ||
       (dedaProtectedSectionEntryEnabled && _mapLease?.call() == true));

  @override
  void initState() {
    super.initState();
    if (!DedaStage03LabStorage.mapLabMode) return;
    try {
      _mapLease = DedaStage03LabStorage.captureMapIntent();
      if (Firebase.apps.isEmpty) return;
      _mapAuth = FirebaseAuth.instance.authStateChanges().listen((_) {
        if (_mapLease?.call() != true) DedaSectionAccountChanges.changed();
      }, onError: (Object _) {
        _mapLease = null;
        DedaSectionAccountChanges.changed();
      }, onDone: () {
        _mapLease = null;
        DedaSectionAccountChanges.changed();
      });
    } catch (_) {
      _mapLease = null;
    }
  }

  @override
  void dispose() {
    _mapLease = null;
    dedaCancelSectionResource(() => _mapAuth?.cancel());
    _mapAuth = null;
    super.dispose();
  }
}
