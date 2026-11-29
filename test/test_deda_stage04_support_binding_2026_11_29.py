import sys
import unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tools/app_stability/app_package'))
import bind_stage2_home_2026_11_24 as home
import bind_stage2_contact_draft_2026_11_24 as previous
import bind_stage04_support_2026_11_29 as support

class SupportBindingTests(unittest.TestCase):
    def fixture(self):
        s=(ROOT/'lib/main.dart').read_text()
        a,z=home.span(s,'class _DedaContactPageState ')
        s=s[a:z].replace('extends State<DedaContactPage> {','extends State<DedaContactPage> with DedaSectionState<DedaContactPage> {')
        s=s.replace('prefs.getString(_draftKey)','await DedaPrivateDataBridge.readString(prefs, _draftKey)')
        s=s.replace('prefs.setString(\n        _draftKey,','DedaPrivateDataBridge.write(prefs,\n        _draftKey,')
        s=s.replace('prefs.remove(_draftKey)','DedaPrivateDataBridge.write(prefs, _draftKey, null)')
        return "import 'deda_stage03_lab_uid_storage_2026_11_25.dart';\n"+previous.patch(s)

    def test_original_controls_transport_and_draft_fail_closed(self):
        original=self.fixture();bound=support.patch_main(original)
        home.pairs(home.tokens(bound))
        self.assertEqual(home.visual_signature(original),home.visual_signature(bound))
        for marker in ('supportReadDraft(prefs)','supportWriteDraft(prefs,','supportHoldView(_loadDraft)',
                       'supportPrivateView((sheetContext)', 'DedaBackend.submitSupport(', 'ImagePicker().pickImage('):
            self.assertIn(marker,bound)
        with self.assertRaises(ValueError):support.patch_main(bound)

    def test_backend_uses_same_uid_without_phone_history_or_profile_writes(self):
        original=(ROOT/'lib/deda_backend.dart').read_text()
        original="import 'deda_stage03_lab_uid_storage_2026_11_25.dart';\n"+original
        bound=support.patch_backend(original)
        home.pairs(home.tokens(bound))
        a,z,_,_=support.body_range(bound,'mySupportRequests')
        branch=bound[a:z].split('final user =')[0]
        self.assertIn(".where('ownerUid',isEqualTo:user.uid)",branch)
        self.assertNotIn(".where('accountKey'",branch)
        self.assertIn('final accountKey = DedaStage03LabStorage.supportLabMode ? user.uid',bound)
        self.assertIn('support_uploads/${user.uid}/${request.id}_${index + 1}.$extension',bound)
        self.assertIn('bytes.length <= 650 * 1024',bound)
        with self.assertRaises(ValueError):support.patch_backend(bound)

    def test_rejects_missing_previous_fence_and_repository_write(self):
        with self.assertRaises(ValueError):support.patch_main(self.fixture().replace('with DedaSectionState<DedaContactPage>','with MissingSection'))
        with self.assertRaises(ValueError):support.bind(ROOT)

if __name__=='__main__':unittest.main()
