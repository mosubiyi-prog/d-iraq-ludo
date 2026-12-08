import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/deda_session_transition_gate.dart';
import '../lib/deda_stable_google_login_2026_11_21.dart';

void main() {
  test('preserves a valid unlisted SDK code, not the error message', () {
    String marker(FirebaseAuthException e) =>
        dedaGoogleQaMarker('auth', e, detailed: true, sdkCode: true);
    expect(marker(FirebaseAuthException(code: 'app-verification-failed',
        message: 'name@example.com token=private')), 'DEDA-firebase-app-verification-failed');
    expect(marker(FirebaseAuthException(code: 'ERROR_CONFIG_NOT_FOUND')),
        'DEDA-firebase-ERROR_CONFIG_NOT_FOUND');
    for (final code in ['token@example.com', 'code with payload', 'foo\n', '']) {
      expect(marker(FirebaseAuthException(code: code)), 'DEDA-firebase-code-unavailable');
    }
  });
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
