import sys
from pathlib import Path
import unittest
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'tools/app_stability/app_package'),str(ROOT/'tools/app_stability')]
import bind_stage04_settings_2026_11_29 as settings
import bind_stage2_settings_2026_11_24 as previous
from bind_stage2_profile_owner_2026_11_23 import archived_profile_member
from audit_stage2_map_foundation_2026_11_24 import member
from bind_all_sections import bind_file
class SettingsUidBindingTests(unittest.TestCase):
    def test_standalone_ci_entrypoint_resolves_existing_helpers(self):
        import subprocess
        result=subprocess.run([sys.executable,str(ROOT/'tools/app_stability/app_package/bind_stage04_settings_2026_11_29.py'),'--help'],cwd='/tmp',capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
    def test_original_setters_dispatch_before_native_writes_and_keep_legacy_lane(self):
        raw=member(archived_profile_member('lib/main.dart'),'class DedaPreferences ')
        before=previous.patch_preferences(raw)
        after=settings.patch_preferences(before)
        for name,_,_,_,method,key,stored in previous.SETTERS:
            self.assertIn('_saveUidSetting('+key+', '+stored+')',after)
            self.assertIn('_saveNavigationSetting((prefs) => prefs.'+method+'('+key+', '+stored+')',after)
        self.assertIn('expected', (ROOT/'lib/deda_stage03_lab_uid_storage_2026_11_25.dart').read_text())
        self.assertIn('DedaStage03LabStorage.saveSetting(opening,key,value,',after)
        self.assertIn('_settingsUidOpening=null;',after)
        self.assertIn('release.complete()',after)
        self.assertIn('_saveUidSetting(DedaLanguageState.prefsKey,',after)
        with self.assertRaises(ValueError):settings.patch_preferences(after)
    def test_home_blocks_sections_until_server_preferences_are_confirmed(self):
        source,_=bind_file(archived_profile_member('lib/main.dart'))
        before=member(source,'class _HomePageState ')
        after=settings.patch_home(before)
        self.assertIn('DedaPreferences.loadUidSettings(reload:reload)',after)
        self.assertIn('(!_settingsHomeReady || _settingsHomeLease?.call()!=true)',after)
        self.assertIn('reload:true',after)
        self.assertEqual(before.count('const DedaSettingsPage()'),after.count('const DedaSettingsPage()'))
    def test_repository_and_unprepared_source_are_rejected(self):
        with self.assertRaises(ValueError):settings.bind(ROOT)
        with self.assertRaises(ValueError):settings.patch_main(archived_profile_member('lib/main.dart'))
        with self.assertRaises(ValueError):settings.patch_preferences('class DedaPreferences {}')
if __name__=='__main__':unittest.main()
