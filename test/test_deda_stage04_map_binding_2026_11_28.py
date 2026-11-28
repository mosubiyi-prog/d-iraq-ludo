import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tools/app_stability/app_package'))
sys.path.insert(0,str(ROOT/'tools/app_stability'))
import bind_stage04_map_2026_11_28 as maps
from bind_all_sections import bind_file, bind_main_data_helpers
from bind_location_entries import bind as bind_location
from bind_stage2_profile_owner_2026_11_23 import (
    archived_profile_member, _stage04_details_state, _stage04_details_widget,
    _stage04_places_state, _stage04_places_widget,
)
from bind_stage2_tasks_quiz_2026_11_24 import region


class MapBindingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        original = archived_profile_member('lib/main.dart')
        source,_ = bind_file(bind_location(original))
        source = bind_main_data_helpers(source)
        source = region(source,'class PlaceDetailsPage extends StatefulWidget',
                        '\nclass ',_stage04_details_widget)
        source = region(source,'class _PlaceDetailsPageState','\nclass ',_stage04_details_state)
        source = region(source,'class SavedPlacesPage extends StatefulWidget',
                        '\nclass ',_stage04_places_widget)
        source = region(source,'class _SavedPlacesPageState','\nclass ',_stage04_places_state)
        cls.opening = "import 'deda_stage03_lab_uid_storage_2026_11_25.dart';\n" + source
        cls.result = maps.patch_main(cls.opening)

    def test_every_original_map_lifetime_keeps_existing_async_fences(self):
        for widget in maps.STATES:
            start = self.result.index('class _' + widget + 'State')
            end = self.result.index('\nclass ',start+6)
            body = self.result[start:end]
            self.assertIn('DedaSectionState<' + widget + '>',body)
            self.assertIn('DedaStage04MapLifetime<' + widget + '>',body)
            self.assertIn('dedaSectionExpiredView()',body)
        self.assertIn('DedaSectionOperationContext.wait(',self.result)

    def test_shared_places_dispatch_precedes_local_preferences(self):
        start = self.result.index('class DedaPlacesStore ')
        body = self.result[start:self.result.index('\nclass ',start+6)]
        self.assertLess(body.index('readMapPlaces('),body.index('prefs.getStringList('))
        self.assertIn('changeMapPlace(jsonEncode(place.toJson())',body)
        self.assertIn('if (DedaStage03LabStorage.mapLabMode) return _mapLoadPersonal();',self.result)
        self.assertIn('if (DedaStage03LabStorage.mapLabMode) return _mapPersistPersonal();',self.result)
        self.assertIn('favorite:false',self.result)
        self.assertIn('dedaMapPrivateError(_mapLoadSaved)',self.result)
        self.assertIn('dedaMapPrivateError(_mapLoadDetails)',self.result)

    def test_source_drift_or_duplicate_overlay_is_rejected(self):
        with self.assertRaises(ValueError):
            maps.patch_main(self.result)
        with self.assertRaises(ValueError):
            maps.patch_main(self.opening.replace('class _DedaMakaniPageState','class _LostMakaniState',1))
        with self.assertRaises(ValueError):
            maps.patch_main(self.opening.replace('DedaSectionState<DedaRoutePage>',
                                                'UnverifiedSection<DedaRoutePage>',1))

    def test_provider_voice_and_hazard_calls_are_preserved(self):
        for marker in ['https://router.project-osrm.org/','Geolocator.getPositionStream(',
                       'DedaBackend.submitRoadHazard(', 'DedaBackend.voteRoadHazard(',
                       '_tts.speak(', 'dedaBaseMapLayers(mapStyle)']:
            self.assertGreater(self.opening.count(marker),0,marker)
            self.assertEqual(self.result.count(marker),self.opening.count(marker),marker)


if __name__ == '__main__':
    unittest.main()
