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
from bind_stage04_tasks_2026_11_28 import patch_trip
from audit_stage2_map_foundation_2026_11_24 import part4_expected, member
from bind_auth_runtime import bind_owner_place_load, bind_backend
from bind_private_data import bind_source as bind_private


class MapBindingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        original = archived_profile_member('lib/main.dart')
        source,_ = bind_file(bind_location(bind_owner_place_load(original)))
        source = bind_private(bind_main_data_helpers(source))
        source = region(source,'class PlaceDetailsPage extends StatefulWidget',
                        '\nclass ',_stage04_details_widget)
        source = region(source,'class _PlaceDetailsPageState','\nclass ',_stage04_details_state)
        source = region(source,'class SavedPlacesPage extends StatefulWidget',
                        '\nclass ',_stage04_places_widget)
        source = region(source,'class _SavedPlacesPageState','\nclass ',_stage04_places_state)
        source = region(source,'class DedaLongTripProgress {','\nclass ',patch_trip)
        cls.opening = "import 'deda_stage03_lab_uid_storage_2026_11_25.dart';\n" + source
        cls.result = maps.patch_main(cls.opening)
        cls.backend = maps.patch_backend(bind_backend(archived_profile_member('lib/deda_backend.dart')))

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
        self.assertLess(body.index('readMapPlaces('),body.index('DedaPrivateDataBridge.readList('))
        self.assertIn('changeMapPlace(jsonEncode(place.toJson())',body)
        self.assertIn('if (DedaStage03LabStorage.mapLabMode) return _mapLoadPersonal();',self.result)
        self.assertIn('if (DedaStage03LabStorage.mapLabMode) return _mapPersistPersonal();',self.result)
        self.assertIn('favorite:false',self.result)
        self.assertIn('dedaMapPrivateError(_mapLoadSaved)',self.result)
        self.assertIn('dedaMapReload(_mapLoadDetails)',self.result)

    def test_source_drift_or_duplicate_overlay_is_rejected(self):
        with self.assertRaises(ValueError):
            maps.patch_main(self.result)
        with self.assertRaises(ValueError):
            maps.patch_main(self.opening.replace('class _DedaMakaniPageState','class _LostMakaniState',1))
        with self.assertRaises(ValueError):
            maps.patch_main(self.opening.replace('DedaSectionState<DedaRoutePage>',
                                                'UnverifiedSection<DedaRoutePage>',1))

    def test_owner_draft_and_pointer_reads_bypass_legacy_phone_storage(self):
        start = self.result.index('class _OwnerPlacePageState')
        body = self.result[start:self.result.index('\nclass ',start+6)]
        self.assertIn('if (DedaStage03LabStorage.mapLabMode) return;',body)
        self.assertIn("return 'map:ownerDraft'",body)
        self.assertIn('return DedaStage03LabStorage.uid;',body)
        for key in ['_placeIdKey','_pendingEditIdKey','_submittedSnapshotKey','_draftKey']:
            self.assertNotIn('prefs.getString('+key+')',body)
            self.assertNotIn('prefs.setString('+key+',',body)
            self.assertNotIn('prefs.remove('+key+')',body)
        self.assertIn('dedaMapPrivateError(_loadState)',body)
        self.assertIn('_mapOwnerWrite(prefs,recoveryPlaceKey,', body)
        self.assertNotIn('prefs.setString(recoveryPlaceKey,', body)
        self.assertEqual(body.count("recovered.containsKey('mapPendingEditId')"), 1)
        self.assertIn('DedaAuthRuntime.check()', body)
        self.assertIn('owner-recovery-local-save-failed', body)

    def test_trip_central_dispatch_keeps_existing_gps_and_day_fences(self):
        start = self.result.index('class DedaLongTripProgress {')
        body = self.result[start:self.result.index('\nclass ',start+6)]
        self.assertIn('readMapTripProgress()',body)
        self.assertIn('writeMapTripProgress(value)',body)
        self.assertIn('writeMapTripProgress(0)',body)
        self.assertIn('_tripFence()',body)
        self.assertLess(body.index('readMapTripProgress()'),
                        body.index('prefs.getDouble(distanceKey)'))
        self.assertIn('unawaited(_mapPrepareTripPrivateData());',self.result)
        self.assertIn('_mapRouteRecentBeforeStart()',self.result)
        self.assertIn('_mapRouteRecent()',self.result)

    def test_provider_voice_and_hazard_calls_are_preserved(self):
        for marker in ['https://router.project-osrm.org/','Geolocator.getPositionStream(',
                       'DedaBackend.submitRoadHazard(', 'DedaBackend.voteRoadHazard(',
                       '_tts.speak(', 'dedaBaseMapLayers(mapStyle)']:
            self.assertGreater(self.opening.count(marker),0,marker)
            self.assertEqual(self.result.count(marker),self.opening.count(marker),marker)

    def test_backend_routes_uid_before_historical_recovery_and_identity_registration(self):
        for name,branch in [
            ('recoverPublishedPlaceForSignedInOwner','DedaStage04MapBackend.recoverOwnerRecord()'),
            ('ensureLocationShareIdentity','DedaStage04MapBackend.identity()'),
            ('decideLocationShare','DedaStage04MapBackend.decide(shareId,accept)'),
            ('voteRoadHazard','DedaStage04MapBackend.vote(id,type,present,_hazardLifetimeHours(type))'),
        ]:
            a,z,_,_ = maps.body_range(self.backend,name)
            self.assertIn('if (DedaStage03LabStorage.mapLabMode)',self.backend[a:z])
            self.assertIn(branch,self.backend[a:z])
        self.assertIn("'recipientUid': recipient!['ownerUid']",self.backend)
        self.assertIn('DedaStage04MapBackend.shares()',self.backend)
        with self.assertRaises(ValueError): maps.patch_backend(self.backend)

    def test_assembled_share_preserves_copyable_id_guard_and_legacy_routing(self):
        # Reconstruct the approved 100410/100411 sharing pages rather than
        # testing only the archive that predates the full-app recipe.
        original = archived_profile_member('lib/main.dart')
        assembled = self.opening
        for name, body in part4_expected(original).items():
            if name not in ('_DedaShareLocationPageState', '_DedaReceivedLocationsPageState'):
                continue
            assembled = assembled.replace(member(assembled, 'class '+name+' '), body, 1)
        result = maps.patch_main(assembled)
        share = member(result, 'class _DedaShareLocationPageState ')
        self.assertIn('DedaFriendIdCopy100411.exactCopyValue(recipient) == null', share)
        self.assertIn('if (!DedaStage03LabStorage.mapLabMode && DedaBackend.isReady)', share)
        self.assertIn('DedaQa32PublicRecipientResolver.resolveActiveAlias(', share)
        self.assertIn('recipientPublicId: canonicalRecipient,', share)
        self.assertIn('DedaStage03LabStorage.mapLabMode && recipient == personalId', share)
        self.assertIn('DedaAuthRuntime.checkSnapshot(requestPrincipal)', share)

    def test_recipient_guard_absence_ambiguity_and_resolver_drift_are_rejected(self):
        original = archived_profile_member('lib/main.dart')
        share = part4_expected(original)['_DedaShareLocationPageState']
        guard = 'if (DedaFriendIdCopy100411.exactCopyValue(recipient) == null) {'
        for changed in (
            share.replace(guard, 'if (false) {', 1),
            share + '\n' + guard,
            share.replace('if (DedaBackend.isReady) {', 'if (true) {', 1),
        ):
            with self.assertRaises(ValueError): maps.patch_share_recipient(changed)


if __name__ == '__main__':
    unittest.main()
