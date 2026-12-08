import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/deda_session_transition_gate.dart';
import '../lib/deda_stable_google_login_2026_11_21.dart';

void main() {
  test('distinguishes rejection, stale session, guard and provider mismatch', () {
    String marker(Object e) => dedaGoogleQaMarker('auth', e, detailed: true);
    expect(marker(FirebaseAuthException(code: 'network-request-failed')),
        'DEDA-firebase-network-request-failed');
    expect(marker(FirebaseAuthException(code: 'unknown',
        message: 'INVALID_IDP_RESPONSE redacted-account@example.com')),
        'DEDA-firebase-idp-response');
    expect(marker(const DedaStaleSessionTransition()), 'DEDA-auth-session');
    expect(marker(StateError('deda-google-verified-principal-mismatch')),
        'DEDA-auth-principal');
  });
  test('does not expose arbitrary data or modify non-auth stage labels', () {
    final e = FirebaseAuthException(code: 'arbitrary@example.com',
        message: 'token=private');
    expect(dedaGoogleQaMarker('auth', e, detailed: true), 'DEDA-firebase-other');
    expect(dedaGoogleQaMarker('auth', e, detailed: false), 'DEDA-auth');
    expect(dedaGoogleQaMarker('session', e, detailed: true), 'DEDA-session');
  });
}
