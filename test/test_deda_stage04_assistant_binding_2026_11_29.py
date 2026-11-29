import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'tools/app_stability/app_package'))
import bind_stage2_home_2026_11_24 as home
import bind_stage04_assistant_2026_11_29 as assistant

class AssistantBindingTests(unittest.TestCase):
    def fixture(self):
        # The exact current guide, including the previously approved wording.
        source = (ROOT/'lib/main.dart').read_text()
        a,z = home.span(source, home.ASSISTANT_ENTRY)
        guide = source[a:z].replace(home.ASSISTANT_OLD_AR, home.ASSISTANT_NEW_AR).replace(home.ASSISTANT_OLD_EN, home.ASSISTANT_NEW_EN)
        guide = guide.replace(home.ASSISTANT_ENTRY, home.ASSISTANT_ENTRY+'\n    if (!dedaSectionCurrent) return;')
        return 'bool _settingsHomeReady=false;\n_settingsHomeLease;\n'+guide+'\nonPressed: openDedaAssistant\nonPressed: openDedaAssistant'

    def test_preserves_every_original_guide_literal_and_both_entries(self):
        source = self.fixture()
        bound = assistant.patch_main(source)
        self.assertEqual(home.visual_signature(source),home.visual_signature(bound))
        self.assertEqual(bound.count('onPressed: openDedaAssistant'),2)
        self.assertIn('assistantLease?.call() == true',bound)
        self.assertIn('assistantPrincipal!.matches(live)',bound)
        self.assertIn('DedaSectionBoundary(builder:',bound)
        self.assertIn('auth.hasError || auth.connectionState == ConnectionState.done',bound)
        self.assertLess(bound.index('if (!assistantCurrent()) return;'),bound.index('showModalBottomSheet<void>'))
        # No data/auth writes are introduced in an informational guide.
        for forbidden in ('signIn', 'signOut', 'FirebaseFirestore', 'SharedPreferences', 'saveSetting', 'backup('):
            self.assertNotIn(forbidden,bound)

    def test_refuses_repeat_missing_dependency_or_missing_tablet_entry(self):
        source=self.fixture()
        with self.assertRaises(ValueError):assistant.patch_main(assistant.patch_main(source))
        with self.assertRaises(ValueError):assistant.patch_main(source.replace('_settingsHomeLease','removed'))
        with self.assertRaises(ValueError):assistant.patch_main(source.replace('onPressed: openDedaAssistant','removed',1))

    def test_refuses_unreviewed_guide_and_repository_target(self):
        with self.assertRaises(ValueError):assistant.patch_main(self.fixture().replace(home.ASSISTANT_NEW_AR,home.ASSISTANT_OLD_AR))
        with self.assertRaises(ValueError):assistant.bind(ROOT)

if __name__=='__main__':unittest.main()
