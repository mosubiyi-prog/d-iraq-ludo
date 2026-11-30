"""Reuse the verified phase-01 hold; bind phase-02 Auth-only entry.
Full-source packaging remains offline. Live runtime uses the identical entry
and guardian in an Auth/Core-only disposable Android scaffold, no other SDKs.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import xml.etree.ElementTree as ET

import stage01_lab_gate_2026_11_25 as gate
from stage01_lab_bind_full_2026_11_25 import EXPECTED_CONFIG, HELD, IMPORT, WRAPPER
from stage01_lab_prepare_probe_2026_11_25 import ANDROID, TOOLS

ENTRY = 'deda_stage02_lab_entry_2026_11_25.dart'
OPTIONS = 'deda_stage02_lab_options_2026_11_25.dart'
FILES = (ENTRY, 'deda_stage02_lab_single_uid_2026_11_25.dart',
         'deda_auth_session_runtime.dart', 'deda_session_transition_gate.dart',
         'deda_section_operation_context.dart')


def prepare(root, mode, config):
    root = Path(root).resolve()
    repo = gate.ROOT.resolve()
    gate.require(root.is_dir() and root != repo and repo not in root.parents
                 and root not in repo.parents, 'DISPOSABLE_ROOT_REQUIRED')
    gate.validate(config, gate.PACKAGE)
    canonical = json.dumps(config, sort_keys=True, separators=(',', ':')).encode()
    gate.require(hashlib.sha256(canonical).hexdigest() == EXPECTED_CONFIG,
                 'LAB_CONFIG_FINGERPRINT_REQUIRED')
    gate.require(not list(root.rglob('google-services.json')), 'NATIVE_CONFIG_FORBIDDEN')
    lib = root/'lib'
    main = lib/'main.dart'
    gate.require(not (lib/ENTRY).exists() and not (lib/OPTIONS).exists(), 'DUPLICATE_ENTRY')
    if mode == 'full-offline':
        original = main.read_text()
        gate.require(original.count(IMPORT) == 1 and original.count(WRAPPER+HELD) == 1
                     and original.count('_dedaStage01HeldOriginalMain(') == 1,
                     'PHASE01_HOLD_REQUIRED')
        new_import = "import '"+ENTRY+"' as stage02Lab;\n"
        new_wrapper = WRAPPER.replace('stage01Lab.main()', 'stage02Lab.main()')
        modified = original.replace(IMPORT, new_import, 1).replace(WRAPPER, new_wrapper, 1)
        gate.require(modified.replace(new_import, IMPORT, 1).replace(new_wrapper, WRAPPER, 1)
                     == original, 'ORIGINAL_BODY_CHANGED')
        gate.require((lib/FILES[1]).is_file(), 'MISSING_EXISTING_UID_GUARD')
        shutil.copyfile(repo/'lib'/ENTRY, lib/ENTRY)
        main.write_text(modified)
        key = 'AIza'+'x'*35
        test = root/'test/deda_stage02_full_entry_test.dart'
        test.write_text("""import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:d_iraq_ludo/main.dart' as full;
void main() {
  testWidgets('full entry fails closed without native Firebase', (tester) async {
    await tester.runAsync(() async {
      await full.main().timeout(const Duration(seconds: 20));
    });
    await tester.pump();
    await tester.pumpAndSettle(const Duration(milliseconds: 100),
        EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
    expect(find.text('BLOCKED_STAGE02_CONFIG_OR_AUTH_INIT'), findsOneWidget);
  });
}
""")
    elif mode == 'auth-runtime':
        gate.require(len(list(lib.glob('*.dart'))) == 1, 'FRESH_AUTH_SCAFFOLD_REQUIRED')
        for name in FILES:
            shutil.copyfile(repo/'lib'/name, lib/name)
        main.write_text("import '"+ENTRY+"' as entry;\nFuture<void> main() => entry.main();\n")
        key = config['client'][0]['api_key'][0]['current_key']
        (root/'pubspec.yaml').write_text("""name: uiddevice
publish_to: none
version: 0.2.0+2
environment:
  sdk: ">=3.6.0 <4.0.0"
dependencies:
  flutter:
    sdk: flutter
  firebase_core: 3.15.2
  firebase_auth: 5.7.0
flutter:
  uses-material-design: true
""")
        manifest = root/'android/app/src/main/AndroidManifest.xml'
        tree = ET.parse(manifest)
        doc = tree.getroot()
        app = doc.find('application')
        app.set('{'+ANDROID+'}allowBackup','false')
        app.set('{'+ANDROID+'}label','DEDA LAB AUTH ONLY')
        ET.SubElement(doc,'uses-permission',{'{'+ANDROID+'}name':'android.permission.INTERNET'})
        ET.SubElement(app,'provider',{'{'+ANDROID+'}name':'com.google.firebase.provider.FirebaseInitProvider',
                                     '{'+TOOLS+'}node':'remove'})
        tree.write(manifest,encoding='utf-8',xml_declaration=True)
    else:
        raise ValueError('invalid mode')
    (lib/OPTIONS).write_text("import 'package:firebase_core/firebase_core.dart';\n"
        "const stage02LabOptions = FirebaseOptions(apiKey: "+json.dumps(key)+
        ", appId: '"+gate.APP_ID+"', messagingSenderId: '"+gate.NUMBER+
        "', projectId: '"+gate.PROJECT+"', storageBucket: '"+gate.BUCKET+"');\n")
    print('PASS_STAGE02_ENTRY_BOUND_'+mode.upper().replace('-','_'))


def promote_full_readonly(root, config):
    """Promote only the already assembled held entry to a real lab connection.
    The original application remains unreachable. No mutation candidate enabled.
    """
    root = Path(root).resolve()
    repo = gate.ROOT.resolve()
    gate.require(root.is_dir() and root != repo and repo not in root.parents
                 and root not in repo.parents, 'DISPOSABLE_ROOT_REQUIRED')
    gate.validate(config, gate.PACKAGE)
    canonical = json.dumps(config, sort_keys=True, separators=(',', ':')).encode()
    gate.require(hashlib.sha256(canonical).hexdigest() == EXPECTED_CONFIG,
                 'LAB_CONFIG_FINGERPRINT_REQUIRED')
    gate.require(not list(root.rglob('google-services.json')), 'NATIVE_CONFIG_FORBIDDEN')
    lib = root/'lib'
    main = (lib/'main.dart').read_text()
    gate.require(main.count('stage02Lab.main()') == 1 and main.count(HELD) == 1
                 and main.count('_dedaStage01HeldOriginalMain(') == 1,
                 'FULL_HELD_ENTRY_REQUIRED')
    gate.require((lib/'deda_stage03_lab_uid_storage_2026_11_25.dart').is_file(),
                 'ASSEMBLED_STORAGE_REQUIRED')
    def once(s, a, b):
        gate.require(s.count(a) == 1, 'FULL_READONLY_ANCHOR_REQUIRED')
        return s.replace(a, b, 1)
    entry = lib/ENTRY
    s = once(entry.read_text(), "import 'deda_auth_session_runtime.dart';",
             "import 'deda_auth_session_runtime.dart';\nimport 'deda_stage03_lab_uid_storage_2026_11_25.dart';")
    anchor = '      DedaAuthRuntime.checkSnapshot(snapshot);'
    s = once(s, anchor, anchor + '''
      final profile = await DedaStage03LabStorage.readProfile();
      final p = profile.requireCurrent();
      final wallet = await DedaStage03LabStorage.readWalletCandidate(profile);
      final friends = await DedaStage03LabStorage.readFriends();
      final league = await DedaStage03LabStorage.readLeague();
      final verified = await DedaStage02LabSingleUid.verifyServer(expectedUid: _uid);
      DedaAuthRuntime.checkSnapshot(snapshot);
      DedaAuthRuntime.checkSnapshot(verified);
      if (p.uid != _uid || p.originalId != '@DEDA-QA1234' ||
          p.displayName != 'Synthetic QA' || wallet.visibleDiamonds != 270 ||
          friends.requireCurrent().uid != _uid ||
          league.requireCurrent().uid != _uid) {
        throw StateError('full-readonly-proof-rejected');
      }
      profile.requireCurrent();
''')
    options = lib/OPTIONS
    new_options = once(options.read_text(), json.dumps('AIza'+'x'*35),
                       json.dumps(config['client'][0]['api_key'][0]['current_key']))
    manifest = root/'android/app/src/main/AndroidManifest.xml'
    tree = ET.parse(manifest)
    doc = tree.getroot()
    app = doc.find('application')
    gate.require(app is not None and app.get('{'+ANDROID+'}allowBackup') == 'false',
                 'BACKUP_HOLD_REQUIRED')
    gate.require(any(n.get('{'+ANDROID+'}name') == 'com.google.firebase.provider.FirebaseInitProvider'
                     and n.get('{'+TOOLS+'}node') == 'remove' for n in app),
                 'NATIVE_FIREBASE_HOLD_REQUIRED')
    for name in ('android.permission.INTERNET','android.permission.ACCESS_NETWORK_STATE'):
        nodes = [n for n in doc if n.get('{'+ANDROID+'}name') == name]
        gate.require(len(nodes) == 1 and nodes[0].get('{'+TOOLS+'}node') == 'remove',
                     'OFFLINE_HOLD_REQUIRED')
        doc.remove(nodes[0])
        ET.SubElement(doc, 'uses-permission', {'{'+ANDROID+'}name':name})
    entry.write_text(s)
    options.write_text(new_options)
    tree.write(manifest, encoding='utf-8', xml_declaration=True)
    print('PASS_FULL_ASSEMBLY_LAB_READONLY_NETWORK_CANDIDATE_ORIGINAL_ENTRY_HELD')


def bind_original_home(root):
    """Bind existing renderer only after the exact live read proof.
    No original startup, invented phone, persisted login, or mutation grants.
    """
    root=Path(root).resolve()
    lib=root/'lib'
    main=lib/'main.dart'
    entry=lib/ENTRY
    def once(s,a,b):
        gate.require(s.count(a)==1,'FULL_HOME_ANCHOR_REQUIRED')
        return s.replace(a,b,1)
    s=main.read_text()
    s=once(s,'  const DedaApp({super.key});',
           '  const DedaApp({super.key, this.labHome});\n  final Widget? labHome;')
    # Preserve original MaterialApp, locale, theme and routes.
    s=once(s,'          home: _dedaStage2PendingGoogleUid != null',
           '          home: labHome ?? (_dedaStage2PendingGoogleUid != null')
    s=once(s,'              : const LoginPage(),','              : const LoginPage()),')
    # Home's original automatic phone-based registration must never run
    # with the test principal. Keep its public renderer and private map routes.
    s=once(s,'  Future<void> _initializeShareIdentity() async {',
           '  Future<void> _initializeShareIdentity() async {\n'
           '    if (DedaStage03LabStorage.enabled) return;')
    # Bind UI lifetime to the existing verified SDK snapshot, not a phone
    # or a new persistent login. The original login path remains held.
    s=once(s,'class DedaApp extends StatelessWidget {', '''
void dedaOpenVerifiedLabHome(DedaAuthSnapshot verified, String displayName) {
  DedaAuthRuntime.checkSnapshot(verified);
  if (!DedaStage03LabStorage.enabled ||
      DedaStage02LabSingleUid.inspect(
          expectedUid: DedaStage02LabSingleUid.approvedUid) !=
          DedaStage02LabSingleUid.approvedUid ||
      displayName.trim().isEmpty) {
    throw StateError('lab-home-admission-rejected');
  }
  BuiltInMapCachingProvider.getOrCreateInstance(maxCacheSize: 128 * 1024 * 1024);
  DedaPreferences.suspendLegacyLiveSessionForGoogle();
  DedaPreferences.userName = displayName;
  DedaPreferences.accountType = DedaAccountType.user;
  DedaPreferences.isLoggedIn = true;
  runApp(_DedaVerifiedLabRoot(verified: verified, displayName: displayName));
}

class _DedaVerifiedLabRoot extends StatefulWidget {
  const _DedaVerifiedLabRoot({required this.verified, required this.displayName});
  final DedaAuthSnapshot verified;
  final String displayName;
  @override
  State<_DedaVerifiedLabRoot> createState() => _DedaVerifiedLabRootState();
}

class _DedaVerifiedLabRootState extends State<_DedaVerifiedLabRoot>
    with WidgetsBindingObserver {
  StreamSubscription<User?>? _auth;
  bool _revoked = false;
  bool _checking = false;
  bool _current() {
    try {
      DedaAuthRuntime.checkSnapshot(widget.verified);
      return !_revoked && DedaPreferences.isLoggedIn &&
          DedaPreferences.phone.isEmpty &&
          DedaStage02LabSingleUid.inspect(
              expectedUid: DedaStage02LabSingleUid.approvedUid) ==
              DedaStage02LabSingleUid.approvedUid;
    } catch (_) { return false; }
  }
  void _revoke() {
    if (_revoked) return;
    DedaPreferences.suspendLegacyLiveSessionForGoogle();
    if (mounted) setState(() { _revoked = true; _checking = false; });
  }
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _auth = FirebaseAuth.instance.authStateChanges().listen((_) {
      if (!_current()) _revoke();
    }, onError: (Object _) => _revoke());
  }
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !_revoked && !_checking) {
      if (!_current()) { _revoke(); return; }
      setState(() => _checking = true);
      unawaited(_verifyAgain());
    }
  }
  Future<void> _verifyAgain() async {
    try {
      final fresh = await DedaStage02LabSingleUid.verifyServer(
          expectedUid: DedaStage02LabSingleUid.approvedUid);
      DedaAuthRuntime.checkSnapshot(fresh);
      if (!_current()) { _revoke(); return; }
      if (mounted) setState(() => _checking = false);
    } catch (_) { _revoke(); }
  }
  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _auth?.cancel();
    super.dispose();
  }
  @override
  Widget build(BuildContext context) {
    if (!_current() || _checking) {
      return const MaterialApp(home: Scaffold(body: Center(
        child: Text('DEDA_QA_SESSION_HELD_REOPEN_APP'))));
    }
    return DedaApp(labHome: Semantics(label: 'DEDA_QA_ORIGINAL_HOME_ADMITTED',
        container: true, child: HomePage(userName: widget.displayName)));
  }
}

class DedaApp extends StatelessWidget {''')
    # The original phone login page must never become a secondary entry
    # into Auth while the lab build is active.
    a=s.index('class _LoginPageState ')
    z=s.index('\nclass ',a+len('class _LoginPageState '))
    region=s[a:z]
    region=once(region,'  Widget build(BuildContext context) {',
      '  Widget build(BuildContext context) {\n'
      '    if (DedaStage03LabStorage.enabled) return const Scaffold(body: Center(\n'
      "      child: Text('DEDA_QA_SESSION_HELD_REOPEN_APP')));\n")
    s=s[:a]+region+s[z:]
    if "import 'deda_stage02_lab_single_uid_2026_11_25.dart';" not in s:
        s="import 'deda_stage02_lab_single_uid_2026_11_25.dart';\n"+s
    e=entry.read_text()
    e=once(e,"import 'deda_auth_session_runtime.dart';",
       "import 'deda_auth_session_runtime.dart';\nimport 'main.dart' show dedaOpenVerifiedLabHome;")
    e=once(e,"  bool _busy = false;",
           "  bool _busy = false;\n  DedaAuthSnapshot? _homeProof;\n  String? _homeName;")
    e=once(e,"      profile.requireCurrent();",
           "      profile.requireCurrent();\n      _homeProof = snapshot;\n      _homeName = p.displayName;")
    e=once(e,"        Text(_status),",
      """        Text(_status),
        if (_status == 'UID_SERVER_VERIFIED' && _homeProof != null &&
            _homeName != null)
          ElevatedButton(onPressed: _busy ? null : () {
            try { dedaOpenVerifiedLabHome(_homeProof!, _homeName!); }
            catch (_) { if (mounted) setState(() => _status = 'HOME_ADMISSION_REJECTED'); }
          }, child: const Text('OPEN_DEDA')),""")
    e=once(e,"    setState(() { _busy = true; _status = 'CHECKING'; });\n    try {\n      final snapshot",
      "    _homeProof = null; _homeName = null;\n    setState(() { _busy = true; _status = 'CHECKING'; });\n    try {\n      final snapshot")
    # Only the isolated QA manifest: select Skia rather than Impeller.
    # Keep every original HomePage, map, route, guard and permission intact.
    manifest=root/'android/app/src/main/AndroidManifest.xml'
    tree=ET.parse(manifest)
    app=tree.getroot().find('application')
    gate.require(app is not None, 'FULL_HOME_MANIFEST_REQUIRED')
    key='io.flutter.embedding.android.EnableImpeller'
    nodes=[n for n in app.findall('meta-data') if n.get('{'+ANDROID+'}name')==key]
    gate.require(len(nodes)<=1,'DUPLICATE_RENDERER_METADATA')
    node=nodes[0] if nodes else ET.SubElement(app,'meta-data',{'{'+ANDROID+'}name':key})
    node.set('{'+ANDROID+'}value','false')
    tree.write(manifest,encoding='utf-8',xml_declaration=True)
    # Fixed, non-sensitive startup milestones. Never log account values.
    a=s.index('class _HomePageState ')
    z=s.index('\nclass ',a+len('class _HomePageState '))
    region=s[a:z]
    region=once(region,'      final lease=DedaStage03LabStorage.captureSettingsIntent();',
      "      debugPrint('DEDA_HOME_TRACE_SETTINGS_BEGIN');\n      final lease=DedaStage03LabStorage.captureSettingsIntent();")
    region=once(region,'      await DedaPreferences.loadUidSettings(reload:reload);',
      "      await DedaPreferences.loadUidSettings(reload:reload);\n      debugPrint('DEDA_HOME_TRACE_SETTINGS_LOADED');")
    region=once(region,'      if(mounted && lease()) setState(() { _settingsHomeReady=true; _settingsHomeError=false; });',
      "      if(mounted && lease()) {\n        debugPrint('DEDA_HOME_TRACE_SETTINGS_READY');\n        setState(() { _settingsHomeReady=true; _settingsHomeError=false; });\n      }")
    region=once(region,'      if(mounted) setState(() { _settingsHomeReady=false; _settingsHomeError=true; });',
      "      debugPrint('DEDA_HOME_TRACE_SETTINGS_HELD');\n      if(mounted) setState(() { _settingsHomeReady=false; _settingsHomeError=true; });")
    region=once(region,'  bool _settingsHomeReady=false, _settingsHomeError=false;',
      '  bool _settingsHomeReady=false, _settingsHomeError=false;\n  bool _labHomeFrameScheduled=false;')
    region=once(region,'  Widget build(BuildContext context) {\n    if(DedaStage03LabStorage.settingsLabMode &&',
      """  Widget build(BuildContext context) {
    if (DedaStage03LabStorage.settingsLabMode && _settingsHomeReady &&
        _settingsHomeLease?.call()==true && !_labHomeFrameScheduled) {
      _labHomeFrameScheduled=true;
      debugPrint('DEDA_HOME_TRACE_ORIGINAL_BUILD');
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if(mounted) debugPrint('DEDA_HOME_TRACE_ORIGINAL_FRAME');
      });
    }
    if(DedaStage03LabStorage.settingsLabMode &&""")
    s=s[:a]+region+s[z:]
    main.write_text(s)
    entry.write_text(e)
    print('PASS_ORIGINAL_HOME_BOUND_TO_VERIFIED_LAB_SNAPSHOT_NO_PHONE_LOGIN')
    print('PASS_QA_SKIA_RENDERER_AND_FIXED_HOME_TRACE_ONLY')


if __name__ == '__main__':
    try:
        cfg=json.loads(os.environ['LAB_CONFIG'])
        if sys.argv[2] in ('full-readonly','full-home'):
            promote_full_readonly(sys.argv[1],cfg)
            if sys.argv[2]=='full-home':
                bind_original_home(sys.argv[1])
        else:
            prepare(sys.argv[1],sys.argv[2],cfg)
    except Exception as exc:
        print('BLOCK_STAGE02_ENTRY_BIND',type(exc).__name__)
        raise SystemExit(1) from None
