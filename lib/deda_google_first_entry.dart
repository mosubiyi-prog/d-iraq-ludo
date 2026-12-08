import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import 'deda_auth_session_runtime.dart';
import 'deda_google_account_session.dart';
import 'deda_stable_google_login_2026_11_21.dart';
import 'deda_stage03_lab_uid_storage_2026_11_25.dart';
import 'deda_stage02_lab_single_uid_2026_11_25.dart';

typedef DedaVerifiedGoogleHome = Future<void> Function(
  DedaAuthSnapshot, DedaGoogleHomeIdentity, DedaStage03ProtectedSnapshot,
);

/// Use the same chooser configured by the signed build.
class DedaSignedGoogleChooser implements DedaGoogleCredentialProvider {
  const DedaSignedGoogleChooser(this._choose);
  final Future<OAuthCredential?> Function() _choose;

  @override
  Future<OAuthCredential?> chooseCredential() => _choose();
}

/// Keeps selection, name collection and admission on the same Firebase UID.
/// The caller must provide a Home route already bound to ordinary-user storage.
Future<void> enterDedaWithGoogle(
  BuildContext context, {
  required FirebaseAuth auth,
  required DedaStableGoogleLogin login,
  required bool isArabic,
  required DedaVerifiedGoogleHome openHome,
  void Function(String)? onQaStep,
}) async {
  requireDedaOrdinaryGoogleHomeLab(auth);
  DedaStage02LabSingleUid.requireLab(auth.app);
  final result = await login.signIn(
    explicitAnonymousReplacement: false,
    deferProfileUntilNamed: true,
    ordinaryHomeLab: true,
    onQaStep: onQaStep,
  );
  if (result.cancelled || !context.mounted) return;
  final proof = DedaAuthRuntime.capture();
  if (proof == null || proof.uid == null || proof.uid != result.uid) {
    throw StateError('google-session-identity-changed');
  }
  Future<void> handoff(DedaGoogleHomeIdentity identity) async {
    onQaStep?.call('home');
    final projection = await DedaStage03LabStorage.readGoogleHome(proof);
    DedaAuthRuntime.checkSnapshot(proof);
    if (projection.uid != identity.uid) {
      throw StateError('google-home-projection-identity-mismatch');
    }
    if (context.mounted) await openHome(proof, identity, projection);
  }

  onQaStep?.call('profile');
  final saved = await readDedaGoogleHomeIdentity(auth, proof, ordinaryHomeLab: true);
  if (!context.mounted) return;
  if (saved != null) {
    await handoff(saved);
    return;
  }
  final profile = await Navigator.of(context).push<DedaGoogleHomeIdentity>(
    MaterialPageRoute(
      builder: (_) => DedaGoogleNamePage(
        isArabic: isArabic,
        save: (name) async {
          DedaAuthRuntime.checkSnapshot(proof);
          await ensureDedaGoogleSession(
            auth,
            proof.uid!,
            deferProfileUntilNamed: true,
            onboardingName: name,
            ordinaryHomeLab: true,
          );
          final identity = await readDedaGoogleHomeIdentity(auth, proof, ordinaryHomeLab: true);
          if (identity == null) throw StateError('google-profile-not-verified');
          return identity;
        },
      ),
    ),
  );
  if (profile == null || !context.mounted) return;
  await handoff(profile);
}

class DedaGoogleNamePage extends StatefulWidget {
  const DedaGoogleNamePage({
    super.key,
    required this.isArabic,
    required this.save,
  });

  final bool isArabic;
  final Future<DedaGoogleHomeIdentity> Function(String) save;

  @override
  State<DedaGoogleNamePage> createState() => _DedaGoogleNamePageState();
}

class _DedaGoogleNamePageState extends State<DedaGoogleNamePage> {
  final _name = TextEditingController();
  bool _saving = false;
  String? _error;

  String _text(String ar, String en) => widget.isArabic ? ar : en;

  Future<void> _continue() async {
    if (_saving) return;
    final input = _name.text.trim();
    if (!isValidDedaOnboardingName(input)) {
      setState(() => _error = _text('اكتب اسم من حرفين إلى 60 حرفاً.',
          'Enter a name of 2 to 60 characters.'));
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final profile = await widget.save(input);
      if (mounted) Navigator.of(context).pop(profile);
    } catch (_) {
      if (mounted)
        setState(() {
          _error = _text('تعذّر حفظ الاسم. حاول مرة ثانية.',
              'Could not save your name. Try again.');
        });
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _name,
                    enabled: !_saving,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _continue(),
                    decoration: InputDecoration(
                      labelText: _text('الاسم', 'Name'),
                      errorText: _error,
                    ),
                  ),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: _saving ? null : _continue,
                    child: Text(_text('متابعة', 'Continue')),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
