"""04/10: fence the existing offline guide with the approved home UID lease.
No assistant database, chat, auth operation, preference or account migration.
"""
import argparse
from pathlib import Path
from bind_stage2_home_2026_11_24 import one, span, visual_signature, ASSISTANT_ENTRY, ASSISTANT_NEW_AR, ASSISTANT_NEW_EN

ROOT = Path(__file__).resolve().parents[3]
MARK = 'DEDA_STAGE04_ASSISTANT_EXISTING_UID_LEASE'

ENTRY = '''
    // DEDA_STAGE04_ASSISTANT_EXISTING_UID_LEASE
    const assistantUidMode = bool.fromEnvironment('DEDA_STAGE04_ASSISTANT_LAB');
    final assistantLease = _settingsHomeLease;
    DedaAuthSnapshot? assistantPrincipal;
    if (assistantUidMode) {
      try { assistantPrincipal = DedaAuthRuntime.capture(); }
      catch (_) { return; }
    }
    bool assistantCurrent() {
      if (!assistantUidMode) return dedaSectionCurrent;
      try {
        final live = DedaAuthRuntime.capture();
        return dedaSectionCurrent && DedaPreferences.isLoggedIn &&
          DedaStage03LabStorage.settingsLabMode && _settingsHomeReady &&
          assistantLease?.call() == true && assistantPrincipal != null &&
          live != null && assistantPrincipal!.matches(live);
      } catch (_) { return false; }
    }
    if (!assistantCurrent()) return;
'''

TAIL = '''        );
        if (!assistantUidMode) return guide();
        return DedaSectionBoundary(builder: (_) => StreamBuilder<User?>(
          stream: FirebaseAuth.instance.authStateChanges(),
          builder: (_, auth) {
            if (auth.hasError || auth.connectionState == ConnectionState.done ||
                !assistantCurrent()) return dedaSectionExpiredView();
            return guide();
          },
        ));
      },'''

def patch_main(source):
    if MARK in source:
        raise ValueError('ASSISTANT_ALREADY_BOUND')
    if 'bool _settingsHomeReady=false' not in source or '_settingsHomeLease' not in source:
        raise ValueError('ASSISTANT_REQUIRES_CONFIRMED_HOME_SETTINGS_UID')
    a,z = span(source, ASSISTANT_ENTRY)
    original = source[a:z]
    for marker in (ASSISTANT_NEW_AR, ASSISTANT_NEW_EN, 'if (!dedaSectionCurrent) return;'):
        if marker not in original:
            raise ValueError('ASSISTANT_PREVIOUS_HOME_BINDING_REQUIRED:' + marker)
    guide = one(original, '    showModalBottomSheet<void>(', ENTRY + '\n    showModalBottomSheet<void>(', 'assistant-uid-entry')
    guide = one(guide, '        return SafeArea(', '        Widget guide() => SafeArea(', 'assistant-original-guide')
    guide = one(guide, '        );\n      },', TAIL, 'assistant-existing-boundary')
    if visual_signature(original) != visual_signature(guide):
        raise ValueError('ASSISTANT_VISUAL_CHANGE')
    # Every original literal, including both languages and the two cards,
    # remains in order. Only entry and modal lifetime are amended.
    from bind_stage2_home_2026_11_24 import tokens
    literals = lambda s: [t[0] for t in tokens(s) if t[0].startswith(("'", '"'))]
    before, after = literals(original), literals(guide)
    after.remove("'DEDA_STAGE04_ASSISTANT_LAB'")
    if before != after:
        raise ValueError('ASSISTANT_ORIGINAL_LITERAL_CHANGE')
    result = source[:a] + guide + source[z:]
    if result.count('onPressed: openDedaAssistant') != 2:
        raise ValueError('ASSISTANT_BOTH_LAYOUTS_REQUIRED')
    return result

def bind(project):
    project = Path(project).resolve()
    if project == ROOT or ROOT in project.parents or project in ROOT.parents:
        raise ValueError('ASSISTANT_DISPOSABLE_REQUIRED')
    path = project/'lib/main.dart'
    result = patch_main(path.read_text())
    path.write_text(result)
    print('PASS_STAGE04_ASSISTANT_ORIGINAL_OFFLINE_GUIDE_SAME_HOME_UID_NO_NEW_STORAGE')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('project', type=Path)
    bind(parser.parse_args().project)
