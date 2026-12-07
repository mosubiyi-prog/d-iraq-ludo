import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import 'deda_auth_session_runtime.dart';

/// Recognize repeat sign-in even when the first transaction committed on a
/// different device, or its network acknowledgement was lost.
Future<void> ensureDedaGoogleSession(FirebaseAuth auth, String uid) async {
  const enabled = bool.fromEnvironment('DEDA_STABILITY_GOOGLE_LOGIN', defaultValue: false);
  if (!enabled) throw StateError('google-entry-disabled');
  if (auth.app.options.projectId != 'deda-25b88') return;
  final snapshot = DedaAuthRuntime.capture();
  final user = auth.currentUser;
  if (snapshot == null || snapshot.uid != uid || user == null ||
      user.uid != uid || user.isAnonymous || auth.app.name != '[DEFAULT]') {
    throw StateError('google-session-identity-changed');
  }
  final token = await user.getIdTokenResult();
  DedaAuthRuntime.checkSnapshot(snapshot);
  if (token.signInProvider != 'google.com') {
    throw StateError('google-sign-in-required');
  }
  final db = FirebaseFirestore.instanceFor(app: auth.app);
  final ref = db.collection('deda_sessions').doc(uid);
  final accountKey = 'google:$uid';
  await db.runTransaction<void>((tx) async {
    DedaAuthRuntime.checkSnapshot(snapshot);
    final row = await tx.get(ref);
    DedaAuthRuntime.checkSnapshot(snapshot);
    if (row.exists) {
      final data = row.data();
      if (data?['uid'] != uid || data?['accountKey'] != accountKey) {
        throw StateError('google-existing-session-conflict');
      }
      return;
    }
    tx.set(ref, {
      'uid': uid,
      'accountKey': accountKey,
      'signedInAt': FieldValue.serverTimestamp(),
      'lastSeenAt': FieldValue.serverTimestamp(),
    });
  });
  DedaAuthRuntime.checkSnapshot(snapshot);
}
