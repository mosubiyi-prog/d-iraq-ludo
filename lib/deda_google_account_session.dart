import 'dart:math';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import 'deda_auth_session_runtime.dart';

const dedaOrdinaryGoogleHomeLabEnabled = bool.fromEnvironment(
  'DEDA_LAB_GOOGLE_HOME_PROJECTION', defaultValue: false,
);

/// Explicitly select the already isolated project. Never silently fall back
/// to the public project's enrollment from an ordinary Home QA request.
void requireDedaOrdinaryGoogleHomeLab(FirebaseAuth auth) {
  if (!dedaOrdinaryGoogleHomeLabEnabled) {
    throw StateError('ordinary-google-home-not-enabled');
  }
  if (auth.app.name != '[DEFAULT]' ||
      auth.app.options.projectId != 'deda-qa-uid-lab-20261108' ||
      auth.app.options.messagingSenderId != '180856267046') {
    throw StateError('ordinary-google-home-isolated-project-required');
  }
}


/// Recognize repeat sign-in even when the first transaction committed on a
/// different device, or its network acknowledgement was lost.
Future<String?> ensureDedaGoogleSession(
  FirebaseAuth auth,
  String uid, {
  bool deferProfileUntilNamed = false,
  String? onboardingName,
  bool ordinaryHomeLab = false,
}) async {
  const enabled = bool.fromEnvironment('DEDA_STABILITY_GOOGLE_LOGIN', defaultValue: false);
  if (!enabled) throw StateError('google-entry-disabled');
  if (ordinaryHomeLab) {
    requireDedaOrdinaryGoogleHomeLab(auth);
  } else if (auth.app.options.projectId != 'deda-25b88') {
    return null;
  }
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
  if (onboardingName != null && !isValidDedaOnboardingName(onboardingName)) {
    throw ArgumentError('invalid-deda-onboarding-name');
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
  if ((deferProfileUntilNamed || ordinaryHomeLab) && onboardingName == null) return null;
  final original = db.collection('deda_google_original_ids').doc(uid);
  final profile = db.collection('users').doc(uid);
  final random = Random.secure();
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  final displayName = onboardingName?.trim() ?? user.displayName?.trim() ?? '';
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
        if (ordinaryHomeLab) {
          // Existing Home paths only; candidate rules permit exact empty rows
          // once, atomically with the name and original identity.
          final protected = db.collection('deda_lab_uid_authority').doc(uid);
          tx.set(protected, {
            'format': 1, 'accountKey': uid, 'version': 1,
            'initializedBy': '7883987d19faf24a2b35f3c162b4efcc98ab4da068b1ecb23a12659d5c9ab42e',
            'balances': {'points': 0, 'coins': 0, 'xp': 0, 'earnedDiamonds': 0},
          });
          final emptyInventory=<String,dynamic>{
            'format': 1, 'uid': uid, 'revision': 1, 'complete': true,
            'frames': [], 'idGifts': [], 'diamondGifts': [],
          };
          tx.set(protected.collection('inventory').doc('current'), emptyInventory);
          if (const bool.fromEnvironment('DEDA_SIGNED_GOOGLE_SPARK_STORE_QA')) {
            // The Spark overlay allows exact empty companion rows only as
            // part of first enrollment. A returning account never writes these.
            tx.set(protected.collection('inventorySources').doc('current'),emptyInventory);
            tx.set(protected.collection('inventoryHistory').doc('1'),emptyInventory);
            tx.set(db.doc('deda_native_account_cosmetics/$candidate'),
              {'originalId':candidate,'ownedFrames':[],'pendingFrames':[]});
            tx.set(db.doc('deda_diamond_gift_balances/$candidate'),
              {'publicId':candidate,'ownerUid':uid,'balance':0,'createdAt':now,'updatedAt':now});
          }
          tx.set(protected.collection('account').doc('current'), {
            'format': 1, 'uid': uid, 'revision': 1, 'complete': true,
            'friends': [], 'tasks': [], 'league': [],
            'profile': {'displayName': displayName, 'originalId': candidate,
              'activeId': candidate, 'fixedColor': null},
          });
        }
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

bool isValidDedaOnboardingName(String input) {
  final name = input.trim();
  final length = name.runes.length;
  return length >= 2 && length <= 60 &&
      !RegExp(r'[\x00-\x1F\x7F]').hasMatch(name);
}

class DedaGoogleHomeIdentity {
  const DedaGoogleHomeIdentity(this.uid, this.publicId, this.name);
  final String uid;
  final String publicId;
  final String name;
}

/// Read the account that actually owns this Google session; never restore from
/// cached UI fields or use the Google display name in place of a saved name.
Future<DedaGoogleHomeIdentity?> readDedaGoogleHomeIdentity(
  FirebaseAuth auth,
  DedaAuthSnapshot expected, {
  bool ordinaryHomeLab = false,
}) async {
  if (ordinaryHomeLab) requireDedaOrdinaryGoogleHomeLab(auth);
  DedaAuthRuntime.checkSnapshot(expected);
  final uid = expected.uid;
  final current = auth.currentUser;
  if (auth.app.name != '[DEFAULT]' ||
      (!ordinaryHomeLab && auth.app.options.projectId != 'deda-25b88') ||
      uid == null || current == null || current.uid != uid ||
      current.isAnonymous) {
    throw StateError('google-session-identity-changed');
  }
  final token = await current.getIdTokenResult();
  DedaAuthRuntime.checkSnapshot(expected);
  if (token.signInProvider != 'google.com') {
    throw StateError('google-sign-in-required');
  }
  final db = FirebaseFirestore.instanceFor(app: auth.app);
  final result = await db.runTransaction<DedaGoogleHomeIdentity?>((tx) async {
    DedaAuthRuntime.checkSnapshot(expected);
    final original = await tx.get(db.collection('deda_google_original_ids').doc(uid));
    final profile = await tx.get(db.collection('users').doc(uid));
    DedaAuthRuntime.checkSnapshot(expected);
    if (!original.exists && !profile.exists) return null;
    final id = original.data()?['publicId'];
    final data = profile.data();
    final name = data?['name'];
    if (id is! String || !RegExp(r'^@DEDA-[A-HJ-NP-Z2-9]{6}$').hasMatch(id) ||
        data?['sharePersonalId'] != id || data?['accountKey'] != 'google:$uid' ||
        data?['authMethod'] != 'google.com' ||
        name is! String || name.trim().isEmpty) {
      throw StateError('google-profile-not-verified');
    }
    return DedaGoogleHomeIdentity(uid, id, name.trim());
  });
  DedaAuthRuntime.checkSnapshot(expected);
  return result;
}
