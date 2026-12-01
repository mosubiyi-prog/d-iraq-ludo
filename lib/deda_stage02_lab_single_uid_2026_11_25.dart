import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';

import 'deda_auth_session_runtime.dart';
import 'deda_session_transition_gate.dart' show DedaSessionAuthKind;

/// Phase 02 laboratory only. No new Auth authority, automatic enrollment,
/// local progress, Firestore, legacy account lookup or admin session.
/// The expected UID is supplied from the explicitly provisioned lab account,
/// not learned from a phone cache or from whatever login happens to succeed.
class DedaStage02LabSingleUid {
  const DedaStage02LabSingleUid._();

  static const approvedUid = 'PLmG06Uhhheef1hDE2MLfX6DEpg2';
  static const approvedEmail = 'deda-qa-test@example.com';
  // Section 04/12: a second SDK app is not a second user UID.
  static const adminLabMode = bool.fromEnvironment('DEDA_STAGE04_ADMIN_LAB');
  static const adminAppName = 'deda-admin-private-auth-v1';

  static bool matchesLab({
    required String projectId,
    required String appId,
    required String senderId,
    required String? storageBucket,
    required String appName,
    required int appCount,
  }) => projectId == 'deda-qa-uid-lab-20261108' &&
      appId == '1:180856267046:android:4c5670efc62169738121e7' &&
      senderId == '180856267046' &&
      storageBucket == 'deda-qa-uid-lab-20261108.firebasestorage.app' &&
      appName == '[DEFAULT]' && appCount == 1;

  static bool matchesPrincipal({
    required String expectedUid,
    required String? uid,
    required DedaSessionAuthKind kind,
  }) => expectedUid == approvedUid &&
      uid == expectedUid && kind == DedaSessionAuthKind.authenticated;

  /// Preserve the original one-app policy unless the explicit Section 04/12
  /// lab switch is enabled. The sole exception has the exact existing admin
  /// app name and the same pinned lab configuration, never a third app.
  static bool matchesAppSet({
    required List<String> names,
    required bool adminEnabled,
    required bool secondaryOptionsMatch,
  }) {
    if (names.length == 1) return names.single == '[DEFAULT]';
    return adminEnabled && names.length == 2 &&
        names.contains('[DEFAULT]') && names.contains(adminAppName) &&
        secondaryOptionsMatch;
  }

  static void requireLab(FirebaseApp app) {
    final o = app.options;
    final apps = Firebase.apps;
    bool secondaryMatches = false;
    for (final secondary in apps.where((candidate) => candidate.name == adminAppName)) {
      final s = secondary.options;
      secondaryMatches = s.projectId == o.projectId && s.appId == o.appId &&
          s.messagingSenderId == o.messagingSenderId &&
          s.storageBucket == o.storageBucket && s.apiKey == o.apiKey &&
          s.authDomain == o.authDomain && s.databaseURL == o.databaseURL;
    }
    if (!DedaAuthRuntime.enabled ||
        !matchesLab(projectId: o.projectId, appId: o.appId,
          senderId: o.messagingSenderId, storageBucket: o.storageBucket,
          appName: app.name, appCount: 1) ||
        !matchesAppSet(names: apps.map((a) => a.name).toList(),
          adminEnabled: adminLabMode, secondaryOptionsMatch: secondaryMatches)) {
      throw StateError('stage02-lab-project-or-shared-guardian-not-ready');
    }
  }

  /// Observe the existing SDK principal. A missing or mismatched session
  /// never creates, switches or logs out a user.
  static String? inspect({required String expectedUid}) {
    final app = Firebase.app();
    requireLab(app);
    final live = DedaAuthRuntime.capture();
    if (live == null || !matchesPrincipal(expectedUid: expectedUid,
        uid: live.uid, kind: live.kind)) return null;
    return live.uid;
  }

  /// Verification must be bound to the same authenticated SDK epoch, not
  /// merely the same UID string after an intervening sign-out or switch.
  static bool matchesVerifiedSession({
    required DedaAuthSnapshot before,
    required DedaAuthSnapshot after,
    required bool serverResponded,
  }) => serverResponded && before.matches(after) &&
      matchesPrincipal(expectedUid: approvedUid, uid: before.uid,
          kind: before.kind);

  /// Reuse the same verified-session boundary for app admission and storage.
  /// No credential creation, login, sign-out, cached proof or token persistence.
  static Future<DedaAuthSnapshot> verifyServer({required String expectedUid}) async {
    final app = Firebase.app();
    requireLab(app);
    final auth = FirebaseAuth.instanceFor(app: app);
    final before = DedaAuthRuntime.capture();
    final user = auth.currentUser;
    if (before == null || user == null ||
        user.email != approvedEmail ||
        inspect(expectedUid: expectedUid) != expectedUid) {
      throw StateError('stage02-existing-lab-session-required');
    }
    final token = await user.getIdToken(true).timeout(const Duration(seconds: 15));
    requireLab(app);
    final after = DedaAuthRuntime.capture();
    if (after == null || !matchesVerifiedSession(before: before, after: after,
          serverResponded: token != null && token.isNotEmpty) ||
        auth.currentUser?.email != approvedEmail ||
        inspect(expectedUid: expectedUid) != expectedUid) {
      throw StateError('stage02-server-session-proof-rejected');
    }
    DedaAuthRuntime.checkSnapshot(before);
    return before;
  }

  /// Provisioning only: link Google to the already authenticated approved UID.
  /// The caller must obtain a Google OAuth credential from explicit account
  /// selection. Never use signInWithCredential as a fallback on conflict.
  /// Not an enrollment, not a UID migration, not a grant of Firestore access.
  static Future<DedaAuthSnapshot> linkExistingGoogle({
    required OAuthCredential credential,
    required bool explicitOwnerConsent,
  }) async {
    final app = Firebase.app();
    requireLab(app);
    if (!explicitOwnerConsent || credential.providerId != 'google.com') {
      throw StateError('stage02-google-explicit-link-required');
    }
    final auth = FirebaseAuth.instanceFor(app: app);
    final verified = await verifyServer(expectedUid: approvedUid);
    return DedaAuthRuntime.run<DedaAuthSnapshot>(
      kind: DedaSessionTransitionKind.credentialChange,
      origin: DedaSessionTransitionOrigin.userAction,
      action: () async {
        DedaAuthRuntime.checkSnapshot(verified);
        requireLab(app);
        final user = auth.currentUser;
        if (user == null || user.uid != approvedUid ||
            user.isAnonymous || user.email != approvedEmail) {
          throw StateError('stage02-google-link-owner-not-verified');
        }
        if (user.providerData.any((p) => p.providerId == 'google.com')) {
          throw StateError('stage02-google-provider-already-linked');
        }
        // Firebase rejects an OAuth credential already owned by another UID.
        // Propagate that rejection unchanged. No deletion, unlink, new login,
        // account transfer, automatic retry, or change of expected UID.
        final result = await DedaAuthRuntime.controller.transition<UserCredential>(
          kind: DedaSessionTransitionKind.credentialChange,
          action: () => user.linkWithCredential(credential),
          accepts: (result, live) =>
              result.user?.uid == approvedUid &&
              result.user?.providerData.any((p) => p.providerId == 'google.com') == true &&
              matchesPrincipal(expectedUid: approvedUid, uid: live.uid, kind: live.kind),
        );
        if (result.user?.uid != approvedUid) {
          throw StateError('stage02-google-link-uid-mismatch');
        }
        DedaAuthRuntime.check();
        return verifyServer(expectedUid: approvedUid);
      },
    );
  }

  /// One explicit existing-account login through the EXISTING shared lane.
  /// Only dedicated lab account credentials, never a production phone/PIN.
  /// No automatic retry, fallback, sign-up, linking or account replacement.
  /// If the provider returns the wrong UID, the guard denies admission;
  /// the caller must keep all app sections blocked.
  static Future<String> loginExisting({
    required String expectedUid,
    required String email,
    required String password,
    required bool explicitUserAction,
  }) async {
    final app = Firebase.app();
    requireLab(app);
    if (!explicitUserAction || expectedUid != approvedUid ||
        email.trim() != approvedEmail || password.isEmpty) {
      throw StateError('stage02-explicit-lab-account-required');
    }
    final auth = FirebaseAuth.instanceFor(app: app);
    final before = DedaAuthRuntime.capture();
    if (before == null) throw StateError('stage02-shared-guardian-required');
    if (before.uid != null) {
      if (matchesPrincipal(expectedUid: expectedUid,
          uid: before.uid, kind: before.kind)) return before.uid!;
      throw StateError('stage02-existing-different-principal-preserved');
    }
    return DedaAuthRuntime.run<String>(
      kind: DedaSessionTransitionKind.ownerLogin,
      origin: DedaSessionTransitionOrigin.userAction,
      action: () async {
        requireLab(app);
        DedaAuthRuntime.checkSnapshot(before);
        if (auth.currentUser != null) {
          throw StateError('stage02-no-session-replacement');
        }
        final credential = await DedaAuthRuntime.controller.transition<UserCredential>(
          kind: DedaSessionTransitionKind.ownerLogin,
          action: () => auth.signInWithEmailAndPassword(
              email: email.trim(), password: password),
          accepts: (result, live) =>
              result.user?.uid == expectedUid &&
              result.user?.isAnonymous == false &&
              matchesPrincipal(expectedUid: expectedUid,
                uid: live.uid, kind: live.kind),
        );
        DedaAuthRuntime.check();
        requireLab(app);
        if (credential.user?.uid != expectedUid ||
            inspect(expectedUid: expectedUid) != expectedUid) {
          throw StateError('stage02-lab-uid-mismatch');
        }
        return expectedUid;
      },
    );
  }
}
