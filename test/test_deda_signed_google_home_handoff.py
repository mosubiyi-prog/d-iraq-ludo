"""Exercise the actual signed workflow source assembly without publishing an APK."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import textwrap
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / '.github/workflows/deda-stage2-google-admin-isolation-source-qa-2026-11-21.yml'


class SignedGoogleHomeHandoff(unittest.TestCase):
    def test_phone_build_is_explicit_and_isolated_to_work_branch(self):
        workflow = WORKFLOW.read_text()
        scope = workflow.split('      - name: Select private phone QA build scope\n', 1)[1]
        scope = scope.split('\n      - ', 1)[0]
        gate = textwrap.dedent(scope.split('        run: |\n', 1)[1])
        develop = 'refs/heads/deda-100451-owner-admin-session-safe-repair-2026-11-20'
        commit = 'Build private DEDA 100458 phone QA'
        with tempfile.TemporaryDirectory() as folder:
            exported = Path(folder) / 'github-env'
            def choose(requested, event, ref, message):
                exported.write_text('')
                return subprocess.run(['bash', '-c', gate], text=True,
                    capture_output=True, env={**os.environ, 'GITHUB_ENV': str(exported),
                        'ORDINARY_PHONE_QA': requested, 'GITHUB_EVENT_NAME': event,
                        'GITHUB_REF': ref, 'QA_TRIGGER_COMMIT': message})
            self.assertEqual(choose('false', 'push', develop, '').returncode, 0)
            self.assertEqual(exported.read_text().splitlines(), [
                'DEDA_PHONE_VERSION=100457', 'DEDA_PHONE_SCOPE=legacy-fixture'])
            for reason in [('push', develop, 'unrelated'),
                           ('workflow_dispatch', 'refs/heads/main', ''),
                           ('push', 'refs/heads/main', commit)]:
                self.assertNotEqual(choose('true', *reason).returncode, 0)
                self.assertEqual(exported.read_text(), '')
            self.assertEqual(choose('true', 'workflow_dispatch', develop, '').returncode, 0)
            self.assertEqual(exported.read_text().splitlines(), [
                'DEDA_PHONE_VERSION=100458', 'DEDA_PHONE_SCOPE=ordinary-google-home-settings'])
            self.assertEqual(choose('false', 'push', develop, commit).returncode, 0)
            self.assertIn('DEDA_PHONE_VERSION=100458', exported.read_text())
        start = workflow.index('          extra_defines=()')
        stop = workflow.index('          apk=', start)
        flags = workflow[start:stop]
        self.assertRegex(flags, r'if .*ordinary-google-home-settings')
        self.assertIn('--dart-define=DEDA_LAB_GOOGLE_HOME_PROJECTION=true', flags)
        self.assertIn('--dart-define=DEDA_LAB_GOOGLE_SETTINGS_CONTROLS_QA=true', flags)
        self.assertNotIn('DEDA_SIGNED_GOOGLE_SPARK_STORE_QA', flags)
        self.assertNotIn('DEDA_STAGE04_TASK_ACTIONS_CANDIDATE', flags)
        self.assertIn("config = json.loads(os.environ['LAB_CONFIG'])", workflow)
        for upload in ['Stage verified signed APK for owner phone testing', 'Upload signed APK for phone testing']:
            self.assertIn(f"name: {upload}\n        if: env.DEDA_PHONE_SCOPE == 'legacy-fixture'", workflow)

    def _run_google_preflight(self, directory, config):
        scope = WORKFLOW.read_text().split(
            '      - name: Verify Google registration before compiling phone QA\n', 1
        )[1].split('\n      - ', 1)[0]
        bash = textwrap.dedent(scope.split('        run: |\n', 1)[1])
        return subprocess.run(['bash', '-c', bash], capture_output=True, text=True,
                              env={**os.environ, 'RUNNER_TEMP': str(directory),
                                   'LAB_CONFIG': json.dumps(config)})

    @staticmethod
    def _isolated_config():
        package = 'com.diraq.ludo.d_iraq_ludo'
        return {
            'project_info': {'project_id': 'deda-qa-uid-lab-20261108',
                             'project_number': '180856267046'},
            'client': [{
                'client_info': {'android_client_info': {'package_name': package},
                                'mobilesdk_app_id': '1:180856267046:android:058b127011467cd48121e7'},
                'oauth_client': [
                    {'client_type': 3, 'client_id': 'test.apps.googleusercontent.com'},
                    {'client_type': 1, 'android_info': {
                        'package_name': package, 'certificate_hash': 'a' * 40}},
                ],
            }],
        }

    def test_google_preflight_reads_only_exact_isolated_app_or_its_web_metadata(self):
        for case in ['valid', 'nested', 'missing', 'multiple', 'foreign', 'unsigned']:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as folder:
                config = self._isolated_config()
                app = config['client'][0]
                if case in ('missing', 'nested'):
                    web = app['oauth_client'].pop(0)
                    if case == 'nested':
                        app['services'] = {'appinvite_service': {
                            'other_platform_oauth_client': [web]}}
                elif case == 'multiple':
                    app['oauth_client'].append({
                        'client_type': 3, 'client_id': 'other.apps.googleusercontent.com'})
                elif case == 'foreign':
                    config['project_info']['project_id'] = 'deda-25b88'
                elif case == 'unsigned':
                    app['oauth_client'].pop()
                result = self._run_google_preflight(folder, config)
                allowed = case in ('valid', 'nested')
                self.assertEqual(result.returncode == 0, allowed, result.stderr)
                self.assertNotIn('googleusercontent.com', result.stdout + result.stderr)
                destination = Path(folder) / 'deda-google-web-client.txt'
                if allowed:
                    self.assertEqual(destination.read_text(), 'test.apps.googleusercontent.com')
                else:
                    self.assertFalse(destination.exists())

    def test_original_button_uses_only_the_approved_signed_chooser(self):
        workflow = WORKFLOW.read_text()
        start = workflow.index("          def once(s,a,b):\n")
        end = workflow.index("\n          PY\n          python3 \"$GITHUB_WORKSPACE/tools/restore_signing_key", start)
        program = "from pathlib import Path\nimport re\n" + textwrap.dedent(workflow[start:end])
        with tempfile.TemporaryDirectory() as dirname:
            base = Path(dirname)
            (base / 'lib').mkdir()
            # Use original LoginPage, with the exact fields/anchors that earlier
            # binders insert before the signed workflow transforms the source.
            raw = (ROOT / 'lib/main.dart').read_text()
            a = raw.index('class LoginPage extends')
            z = raw.index('\nclass ', raw.index('class _LoginPageState ') + 23)
            raw = "import 'package:flutter/material.dart';\n" + raw[a:z] + '\nclass End {}'
            raw = raw.replace('  const LoginPage({super.key});', '''  const LoginPage({
    super.key,
    this.openExistingOriginalAfterExplicitConsent = false,
  });
  final bool openExistingOriginalAfterExplicitConsent;''', 1)
            a = raw.index('class _LoginPageState ')
            region = raw[a:]
            region = region.replace('  Widget build(BuildContext context) {', '''  Widget build(BuildContext context) {
    if (DedaStage03LabStorage.enabled) return const Scaffold(body: Center(
      child: Text('DEDA_QA_SESSION_HELD_REOPEN_APP')));''', 1)
            region = region.replace('  void initState() {', '''  void initState() {
    if (widget.openExistingOriginalAfterExplicitConsent) {}''', 1)
            (base / 'lib/main.dart').write_text(raw[:a] + region)
            entry = ROOT / 'lib/deda_stage02_lab_entry_2026_11_25.dart'
            (base / 'lib' / entry.name).write_text(
                "import 'main.dart' show dedaOpenVerifiedLabHome;\n" + entry.read_text()
            )
            lab_config = self._isolated_config()
            verified = self._run_google_preflight(base, lab_config)
            self.assertEqual(verified.returncode, 0, verified.stderr)
            result = subprocess.run(
                [sys.executable, '-c', program],
                cwd=base, env={**os.environ, 'LAB_CONFIG': json.dumps(lab_config),
                               'RUNNER_TEMP': str(base),
                               'DEDA_PHONE_SCOPE': 'ordinary-google-home-settings'},
                text=True, capture_output=True,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            ui = (base / 'lib/main.dart').read_text()
            button = ui.split('Future<void> _ownerGoogleLogin()', 1)[1].split(
                'Future<void> login()', 1
            )[0]
            self.assertEqual(ui.count("'متابعة بحساب Google'"), 1)
            self.assertIn('onPressed: _ownerBusy ? null : _ownerGoogleLogin', ui)
            self.assertIn('final DedaVerifiedGoogleHome? verifiedGoogleHome;', ui)
            self.assertLess(button.index('if (receiver == null)'), button.index('await enterDedaWithGoogle'))
            self.assertIn('openHome: receiver', button)
            self.assertIn('stage02Lab.chooseOwnerGoogleCredential', button)
            self.assertRegex(button, r'else \{\s+await stage02Lab\.openOwnerSession\(googleLogin: true\);')
            signed_entry = (base / 'lib' / entry.name).read_text()
            self.assertIn('verifiedGoogleHome: dedaOrdinaryGoogleHomeLabEnabled', signed_entry)
            self.assertIn('? dedaOpenVerifiedGoogleHome : null', signed_entry)
            self.assertIn('DEDA_PHONE_SCOPE=ordinary-google-home-settings', workflow)

    def test_existing_home_receiver_requires_own_identity_and_is_qa_read_only(self):
        sys.path.insert(0, str(ROOT / 'tools/app_stability/app_package'))
        import stage02_lab_bind_entry_2026_11_25 as bind
        import bind_stage04_settings_2026_11_29 as settings

        with tempfile.TemporaryDirectory() as dirname:
            base = Path(dirname)
            (base / 'lib').mkdir()
            raw = (ROOT / 'lib/main.dart').read_text()
            raw = raw.replace(
                '          home: DedaPreferences.isLoggedIn',
                '          home: _dedaStage2PendingGoogleUid != null ? const LoginPage() : DedaPreferences.isLoggedIn',
                1,
            )
            a = raw.index('class _HomePageState ')
            b = raw.index('\nclass ', a + 23)
            raw = raw[:a] + settings.patch_home(raw[a:b]) + raw[b:]
            (base / 'lib/main.dart').write_text(raw)
            entry = ROOT / 'lib' / bind.ENTRY
            text = entry.read_text().replace(
                '      DedaAuthRuntime.checkSnapshot(snapshot);',
                '      DedaAuthRuntime.checkSnapshot(snapshot);\n      profile.requireCurrent();',
                1,
            )
            (base / 'lib' / bind.ENTRY).write_text(text)
            manifest = base / 'android/app/src/main/AndroidManifest.xml'
            manifest.parent.mkdir(parents=True)
            manifest.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application/></manifest>')
            bind.bind_original_home(base)
            ui = (base / 'lib/main.dart').read_text()
            receiver = ui.split('Future<void> dedaOpenVerifiedGoogleHome(', 1)[1].split(
                'void dedaOpenVerifiedLabHome(', 1
            )[0]
            self.assertIn('projection.uid != identity.uid', receiver)
            self.assertIn('profile.originalId != identity.publicId', receiver)
            admission = receiver.index('await DedaStage03LabStorage.readGoogleHomeSettings(verified)')
            self.assertLess(admission, receiver.index('runApp(_DedaVerifiedLabRoot('))
            self.assertIn('verifiedGoogleReadOnlySession: widget.verified', ui)
            self.assertIn("label: 'DEDA_QA_ORDINARY_HOME_FIRST_FRAME_READ_ONLY'", ui)
            self.assertIn('ExcludeSemantics(child: ExcludeFocus(child: IgnorePointer(', ui)
            self.assertIn('DedaAuthRuntime.checkSnapshot(ordinary)', ui)
            if os.environ.get('DEDA_DART_QA_BIN'):
                parsed = subprocess.run(
                    [os.environ['DEDA_DART_QA_BIN'], 'format', '-o', 'none',
                     str(base / 'lib/main.dart'), str(base / 'lib' / bind.ENTRY)],
                    text=True, capture_output=True,
                )
                self.assertEqual(parsed.returncode, 0, parsed.stderr)

    def test_existing_settings_button_isolated_from_held_home_controls(self):
        sys.path.insert(0, str(ROOT / 'tools/app_stability/app_package'))
        import stage02_lab_bind_entry_2026_11_25 as bind
        from bind_stage2_home_2026_11_24 import archive_reference
        raw = archive_reference()
        start = raw.index('class _HomePageState ')
        end = raw.index('\nclass ', start + 23)
        home = raw[start:end].replace(
            'onTap: () => openBottomDestination(index),',
            'onTap: _homeAction(() => openBottomDestination(index)),',
        ).replace(
            'onTap: () => openBottomDestination(3),',
            'onTap: _homeAction(() => openBottomDestination(3)),',
        )
        self.assertIn('DedaSettingsPage()', home)
        settings = '''
class DedaSettingsPage extends StatefulWidget {
  const DedaSettingsPage({super.key});
}
class _DedaSettingsPageState extends State<DedaSettingsPage> {
  bool _adminEntryVisible = false;
  void initState() {
    super.initState();
  }
  Future<void> _loadUidSettings() async {
    if(_settingsUidBusy) return;
  }
  Future<void> _logoutPersonalAccount() async {}
  void save(double value, dynamic mode, dynamic style) async {
    await _saveSettingsChoice(() => DedaPreferences.setVoiceEnabled(value));
    await _saveSettingsChoice(() => DedaPreferences.setSpeechRate(value));
    await _saveSettingsChoice(() => DedaPreferences.setDefaultTravelMode(mode));
    await _saveSettingsChoice(() => DedaPreferences.setDefaultMapStyle(style));
    final entries = [if (dedaStableGoogleLoginEnabled) ...[DedaStage2GoogleAccessCard()]];
    final button = InkWell(onTap: _logoutPersonalAccount, child: const Text('logout'));
  }
}
'''
        badge = '\nclass DedaGiftNavBadge {\n  final VoidCallback onTap;\n}\nclass End {}'
        after = bind.bind_ordinary_settings_controls(settings + home + badge)
        self.assertIn('final VoidCallback? onTap;', after)
        self.assertIn('ordinaryGoogleSession:ordinary', after)
        self.assertIn('index == 1 ? () => unawaited(openSettings())', after)
        self.assertIn('() => unawaited(openSparkStoreAccount())', after)
        self.assertIn('body: holdOrdinary(Container(', after)
        self.assertIn('appBar: holdOrdinaryBar(AppBar(', after)
        self.assertIn('widget.ordinaryGoogleSession == null && dedaStableGoogleLoginEnabled', after)
        self.assertIn('routeCurrent:()=>mounted', after)
        self.assertIn('journal.isCurrent', after)
        for key in ['deda_voice_enabled_v1','deda_speech_rate_v1',
                    'deda_default_travel_mode_v1','deda_default_map_style_v1']:
            self.assertIn("_saveOrdinarySettings('" + key + "'", after)
        self.assertIn('QA_TRIGGER_COMMIT', WORKFLOW.read_text())
        if os.environ.get('DEDA_DART_QA_BIN'):
            with tempfile.TemporaryDirectory() as directory:
                target = Path(directory) / 'assembled.dart'
                target.write_text(after)
                parsed = subprocess.run([os.environ['DEDA_DART_QA_BIN'], 'format',
                    '-o', 'none', str(target)], text=True, capture_output=True)
                self.assertEqual(parsed.returncode, 0, parsed.stderr)

    def test_existing_three_actions_dispatch_only_to_opt_in_loopback(self):
        store = (ROOT/'lib/deda_stage03_lab_uid_storage_2026_11_25.dart').read_text()
        binders = ROOT/'tools/app_stability/app_package'
        for method, action, binder in (
            ('performFriendCandidate', 'friend', 'bind_stage2_friends_2026_11_24.py'),
            ('performStoreCheckoutCandidate', 'buy-frame', 'bind_stage2_store_2026_11_27.py'),
            ('claimAdminGift', 'claim-gift', 'bind_stage2_gifts_2026_11_28.py'),
        ):
            self.assertIn('DedaStage03LabStorage.' + method + '(', (binders/binder).read_text())
            source = store.split(' '+method+'(',1)[1].split('\n  static ',1)[0]
            self.assertIn("'type':'"+action+"'", source)
            self.assertIn('_ordinaryButtonCommand(', source)
        self.assertIn('kDebugMode &&', store)
        self.assertIn("app.options.projectId!='demo-deda-same-home'", store)
        self.assertIn('request.followRedirects=false;', store)
        self.assertNotIn('--dart-define=DEDA_LOCAL_GOOGLE_SECTION_BUTTONS_QA=true', WORKFLOW.read_text())

    def test_signed_candidate_does_not_fall_back_or_enable_itself(self):
        store = (ROOT/'lib/deda_stage03_lab_uid_storage_2026_11_25.dart').read_text()
        dispatcher=store.split('static Future<Map<String,dynamic>> _sendOrdinarySignedCommand(',1)[1].split(
            'static Future<Map<String,dynamic>?> _ordinaryButtonCommand(',1)[0]
        self.assertIn('DedaStage02LabSingleUid.requireLab(app);', dispatcher)
        self.assertIn("FirebaseFunctions.instanceFor(app:app,region:'us-central1')", dispatcher)
        self.assertLess(dispatcher.index("'type':'capabilities'"), dispatcher.index('await callable.call(command)'))
        self.assertIn('isDedaOrdinarySignedSectionReady(capabilities)', dispatcher)
        self.assertNotIn('sendDedaOrdinaryDebugCommand',dispatcher)
        self.assertNotIn('--dart-define=DEDA_SIGNED_GOOGLE_SECTION_BUTTONS_QA=true', WORKFLOW.read_text())
        self.assertNotIn('ordinary-google-signed-callable-candidate',
                         (ROOT/'functions/index.js').read_text())
        if os.environ.get('DEDA_DART_QA_BIN'):
            gate=store.split('bool isDedaOrdinarySignedSectionReady(',1)[1].split('/// Fixed loopback only.',1)[0]
            program='bool isDedaOrdinarySignedSectionReady('+gate+'''
void main() {
  const good={'format':1,'projectId':'deda-qa-uid-lab-20261108',
    'mode':'ordinary-google-protected',
    'commands':['friend','wallet-balance','buy-frame','claim-gift']};
  if(!isDedaOrdinarySignedSectionReady(good)) throw StateError('ready');
  for(final bad in [null, {...good,'projectId':'deda-25b88'},
      {...good,'commands':['friend']}, {...good,'mode':'fixed-fixture'},
      {...good,'commands':['friend','friend','buy-frame','claim-gift']}]) {
    if(isDedaOrdinarySignedSectionReady(bad)) throw StateError('incorrectly-ready');
  }
}
'''
            with tempfile.TemporaryDirectory() as dirname:
                script=Path(dirname)/'signed_section_gate.dart'
                script.write_text(program)
                result=subprocess.run([os.environ['DEDA_DART_QA_BIN'],str(script)],
                    text=True,capture_output=True)
                self.assertEqual(result.returncode,0,result.stderr)

    def test_spark_gift_uses_existing_documents_without_enabling_release(self):
        store=(ROOT/'lib/deda_stage03_lab_uid_storage_2026_11_25.dart').read_text()
        spark=store.split('static Future<Map<String,dynamic>> _claimOrdinarySparkGift(',1)[1].split(
            'static Future<Map<String,dynamic>?> claimAdminGift(',1)[0]
        for key in ['deda_diamond_gifts','deda_diamond_gift_balances','inventorySources','inventoryHistory']:
            self.assertIn(key,spark)
        self.assertIn('db.runTransaction',spark)
        self.assertNotIn('FirebaseFunctions',spark)
        self.assertNotIn('--dart-define=DEDA_SIGNED_GOOGLE_SPARK_GIFT_QA=true',WORKFLOW.read_text())

    def test_existing_store_button_uses_spark_plan_and_verified_readback(self):
        store = (ROOT/'lib/deda_stage03_lab_uid_storage_2026_11_25.dart').read_text()
        binders = ROOT/'tools/app_stability/app_package'
        editor = (binders/'bind_stage2_profile_owner_2026_11_23.py').read_text()
        adapter = (binders/'bind_stage2_store_2026_11_27.py').read_text()
        startup = (binders/'stage02_lab_bind_entry_2026_11_25.py').read_text()
        self.assertIn('return const DedaSocialHubPage();',startup)
        self.assertIn('DedaStage03LabStorage.ordinarySparkStoreControls))',editor)
        self.assertIn('DedaSixFramePurchaseAction(',editor)
        self.assertIn('performStoreCheckoutCandidate(original,frame)',adapter)
        seam=store.split('static Future<void> _purchaseOrdinarySparkFrame',1)[1].split(
            'static Future<int> readStorePurchaseBalance',1)[0]
        self.assertIn('DedaStage04StoreDirectRows.prepare(',seam)
        self.assertIn('ordinarySpark:true',seam)
        self.assertLess(seam.index('if(fresh.verifiedPaidFrameIds.contains(frameId))return;'),
                        seam.index('tx.set(db.doc(entry.key),entry.value);'))
        self.assertIn('confirmed.verifiedPaidFrameIds.contains(frameId)',seam)
        self.assertNotIn('FirebaseFunctions',seam)
        self.assertNotIn('--dart-define=DEDA_SIGNED_GOOGLE_SPARK_STORE_QA=true',WORKFLOW.read_text())


if __name__ == '__main__':
    unittest.main()
