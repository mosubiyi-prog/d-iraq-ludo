import 'dart:math';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import 'deda_auth_session_runtime.dart';

/// Recognize repeat sign-in even when the first transaction committed on a
/// different device, or its network acknowledgement was lost.
Future<String?> ensureDedaGoogleSession(FirebaseAuth auth, String uid) async {
  const enabled = bool.fromEnvironment('DEDA_STABILITY_GOOGLE_LOGIN', defaultValue: false);
  if (!enabled) throw StateError('google-entry-disabled');
  if (auth.app.options.projectId != 'deda-25b88') return null;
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
  final original = db.collection('deda_google_original_ids').doc(uid);
  final profile = db.collection('users').doc(uid);
  final random = Random.secure();
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  final displayName = user.displayName?.trim() ?? '';
  for (var attempt = 0; attempt < 8; attempt++) {
    final suffix = List.generate(6, (_) => alphabet[random.nextInt(alphabet.length)]).join();
    final candidate = '@DEDA-$suffix';
    String? result;
    try {
      result = await db.runTransaction<String?>((tx) async {
        DedaAuthRuntime.checkSnapshot(snapshot);
        final saved = await tx.get(original);
        if (saved.exists) {
          final id = saved.data()?['publicId'];
          if (id is! String || !RegExp(r'^@DEDA-[A-HJ-NP-Z2-9]{6}$').hasMatch(id)) {
            throw StateError('invalid-google-original-id');
          }
          return id;
        }
        if ((await tx.get(profile)).exists) throw StateError('existing-profile-needs-review');
        final route = db.collection('deda_share_ids').doc(candidate);
        if ((await tx.get(route)).exists) return null;
        DedaAuthRuntime.checkSnapshot(snapshot);
        final now = FieldValue.serverTimestamp();
        tx.set(original, {'publicId': candidate});
        tx.set(profile, {'accountKey': accountKey, 'accountType': 'user', 'name': displayName,
          'sharePersonalId': candidate, 'authMethod': 'google.com', 'createdAt': now, 'updatedAt': now});
        tx.set(route, {'publicId': candidate, 'kind': 'personal', 'displayName': displayName,
          'ownerUid': uid, 'active': true, 'createdAt': now, 'updatedAt': now});
        return candidate;
      });
    } on FirebaseException catch (error) {
      if (error.code != 'permission-denied') rethrow;
      DedaAuthRuntime.checkSnapshot(snapshot);
      final saved = await original.get(const GetOptions(source: Source.server));
      DedaAuthRuntime.checkSnapshot(snapshot);
      final id = saved.data()?['publicId'];
      if (id is! String || !RegExp(r'^@DEDA-[A-HJ-NP-Z2-9]{6}$').hasMatch(id)) {
        rethrow;
      }
      return id;
    }
    DedaAuthRuntime.checkSnapshot(snapshot);
    if (result != null) return result;
  }
  throw StateError('google-personal-id-allocation-busy');
}
