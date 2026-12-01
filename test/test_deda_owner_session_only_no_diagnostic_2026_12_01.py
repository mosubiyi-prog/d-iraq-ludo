import importlib.util
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("owner", ROOT / "tools/app_stability/app_package/bind_owner_session_only_100454.py")
owner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(owner)

SOURCE = """import 'deda_step2_existing_account_signin_page.dart';
// DEDA_100441_FRIENDS_RETRY_FIX
// DedaUnifiedRoomRuntimeReadOnly.preflightOnHome()
// DedaMissingOwnerEntryPolicy.canOffer
  Widget _buildExistingAccountForm(BuildContext pageContext, {
    bool embedded = false,
    String? initialPhone,
  }) {
    return DedaExistingAccountSignInPage(
      initialPhone: initialPhone,
      verifiedLogin: (phone, pin) async {
          // The checkbox on "لدي حساب" supplies independent explicit
          final intent = DedaStep2RecoveryIntentStore();
          DedaLinkedOwnerGuardianAssembly.prepare();
          final login = await loginAndPrepare(recoveryIntentId: intent);
          if (!login.fullAccountRestored) throw StateError('hold');
          final profile = await verify(originalId: login.originalId!,
              expectedUid: login.originalUid);
          await save(verifiedOriginalUid: login.originalUid,
              verifiedCanonicalProfile: true);
      },
    );
  }
  void _openExistingAccount() {}
"""

class OwnerSessionOnly(unittest.TestCase):
    def test_exact_reuse_without_diagnostic_and_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "lib").mkdir()
            (root / "internal-build-inputs.json").write_text("{}")
            main = root / "lib/main.dart"
            main.write_text(SOURCE)
            with self.assertRaises(ValueError):
                owner.bind(root)
            self.assertEqual(main.read_text(), SOURCE)
            owner.bind(root, require_diagnostic=False)
            text = main.read_text()
            self.assertEqual(text.count("DedaLoginHandoff(port).login("), 1)
            self.assertIn("!dedaStep2SparkLinkedUidReadOnlyEnabled", text)
            self.assertIn("!dedaLinkedFlutterHandoffEnabled", text)
            self.assertIn("sessionOnly: true", text)
            self.assertNotIn("DedaCurrentUidProbe100453", text)
            self.assertNotIn("loginAndPrepare(", text)
            self.assertNotIn("signInAnonymously(", text)
            self.assertNotIn("createAccount(", text)
            with self.assertRaises(ValueError):
                owner.bind(root, require_diagnostic=False)
            self.assertEqual(main.read_text(), text)

if __name__ == "__main__":
    unittest.main()
