import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'deda_protected_section_entry.dart';
import 'deda_section_state.dart';
import 'deda_section_operation_context.dart';
import 'deda_stage03_lab_uid_storage_2026_11_25.dart';
import 'main.dart' show dedaText;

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

  Widget dedaMapPrivateError(Future<void> Function() retry) => Center(child: Column(
    mainAxisSize: MainAxisSize.min, children: [
      Text(dedaText('تعذر تأكيد سجل الأماكن. أعد المحاولة.',
        'Place records could not be confirmed. Please retry.')),
      TextButton(onPressed:()=>dedaMapReload(retry),child:Text(dedaText('إعادة التحميل','Reload'))),
    ],
  ));

  Future<void> dedaMapReload(Future<void> Function() retry) async {
    if (!dedaSectionCurrent) return;
    try {
      await DedaStage03LabStorage.reloadMapPrivateData();
      if (dedaSectionCurrent) await retry();
    } catch (_) {
      if (dedaSectionCurrent) ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content:Text(dedaText('تعذرت إعادة تحميل البيانات المحفوظة. تحقق من الاتصال.',
          'Saved data could not be reloaded. Check the connection.')),
      ));
    }
  }

  Future<void> dedaMapRunSectionVoid(Future<void> Function() action) async {
    if (!DedaStage03LabStorage.mapLabMode) return dedaRunSectionVoid(action);
    final nested = DedaSectionOperationContext.hasCurrent;
    try {
      await dedaRunSectionVoid(action);
    } catch (_) {
      // Nested failures must reach the original caller, preventing later
      // writes/navigation from treating an unconfirmed operation as success.
      if (nested) rethrow;
      if (dedaSectionCurrent) ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content:Text(dedaText('تعذر تأكيد العملية. تحقق من الاتصال ثم أعد المحاولة.',
          'Operation could not be confirmed. Check the connection and retry.')),
      ));
    }
  }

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
