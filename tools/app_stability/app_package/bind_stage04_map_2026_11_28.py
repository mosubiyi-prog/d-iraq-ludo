"""04/07 disposable overlay. Reuse original map pages and UID private sync.

No original archive edits, new identity, production rule changes or publication.
"""
import argparse
import re
import shutil
from pathlib import Path
from bind_stage2_tasks_quiz_2026_11_24 import one, region

ROOT = Path(__file__).resolve().parents[3]
MODULE = 'deda_stage04_map_lifetime_2026_11_28.dart'
STATES = (
    'OwnerPlacePage', 'PersonalPlaceEditorPage', 'PersonalPlacesPage',
    'DedaMakaniPage', 'DedaShareLocationPage', 'DedaReceivedLocationsPage',
    'NearbyPlacesPage', 'DedaFullScreenMapPage', 'DedaPlaceSearchPage',
    'PlaceDetailsPage', 'SavedPlacesPage', 'DedaRoutePage', 'MapReadyPage',
)


def patch_state(body, widget):
    header = re.search(r'^class _' + widget + r'State\b[^\{]+\{', body)
    if not header or f'DedaSectionState<{widget}>' not in header.group():
        raise ValueError('MAP_REQUIRES_EXISTING_SECTION_LIFETIME:' + widget)
    old = f'DedaSectionState<{widget}>'
    body = one(body, old, old + f', DedaStage04MapLifetime<{widget}>',
               'map-uid-lifetime:' + widget)
    if 'void initState()' in body:
        body = one(body, '    super.initState();',
            '    super.initState();\n'
            '    if (DedaStage03LabStorage.mapLabMode && !dedaSectionCurrent) return;',
            'map-no-unverified-init:' + widget)
    return body


def patch_places(body):
    body = one(body, '  static Future<bool> toggleFavorite(PlaceInfo place) async {',
        '''  static Future<bool> toggleFavorite(PlaceInfo place) async {
    if (DedaStage03LabStorage.mapLabMode) {
      return DedaStage03LabStorage.changeMapPlace(jsonEncode(place.toJson()),
        keyOf: (raw) => placeId(PlaceInfo.fromJson(DedaStage04PlaceData.decodeRecord(raw))),
        toggleFavorite:true);
    }''', 'map-favorite-central')
    body = one(body, '  static Future<void> addRecent(PlaceInfo place) async {',
        '''  static Future<void> addRecent(PlaceInfo place) async {
    if (DedaStage03LabStorage.mapLabMode) {
      await DedaStage03LabStorage.changeMapPlace(jsonEncode(place.toJson()),
        keyOf:(raw) => placeId(PlaceInfo.fromJson(DedaStage04PlaceData.decodeRecord(raw))));
      return;
    }''', 'map-recent-central')
    return one(body, '  static Future<List<PlaceInfo>> _read(String key) async {',
        '''  static Future<List<PlaceInfo>> _read(String key) async {
    if (DedaStage03LabStorage.mapLabMode) {
      final field = key == _favoritesKey ? 'favorites' : key == _recentKey ? 'recent' : '';
      final rows = await DedaStage03LabStorage.readMapPlaces(field);
      return rows.map((raw) => PlaceInfo.fromJson(DedaStage04PlaceData.decodeRecord(raw))).toList();
    }''', 'map-read-central')


def patch_saved(body):
    at = body.index('{') + 1
    body = body[:at] + '''
  bool _mapSavedError = false, _mapSavedBusy = false;
  Future<void> _mapLoadSaved() async {
    if (_mapSavedBusy) return;
    _mapSavedBusy = true;
    setState(() { _loading = true; _mapSavedError = false; });
    try {
      final items = widget.showFavorites
        ? await DedaPlacesStore.favorites() : await DedaPlacesStore.recent();
      if (dedaSectionCurrent) setState(() { _places = items; _loading = false; });
    } catch (_) {
      if (dedaSectionCurrent) setState(() { _mapSavedError = true; _loading = false; });
    } finally { _mapSavedBusy = false; }
  }
  Future<void> _mapRemoveSaved(PlaceInfo place) async {
    if (_mapSavedBusy || _mapSavedError) return;
    _mapSavedBusy = true;
    try {
      await DedaStage03LabStorage.changeMapPlace(jsonEncode(place.toJson()),
        keyOf:(raw) => DedaPlacesStore.placeId(PlaceInfo.fromJson(
          DedaStage04PlaceData.decodeRecord(raw))), favorite:false);
    } catch (_) {
      if (dedaSectionCurrent) setState(() => _mapSavedError = true);
      return;
    } finally { _mapSavedBusy = false; }
    if (dedaSectionCurrent) await _mapLoadSaved();
  }
''' + body[at:]
    body = one(body,'  Future<void> _load() async {',
        '  Future<void> _load() async {\n'
        '    if (DedaStage03LabStorage.mapLabMode && widget.stage04ProfileRead == null) return _mapLoadSaved();',
        'map-saved-confirmed-read')
    body = one(body,'  Future<void> _removeFavorite(PlaceInfo place) async {',
        '  Future<void> _removeFavorite(PlaceInfo place) async {\n'
        '    if (DedaStage03LabStorage.mapLabMode && widget.stage04ProfileRead == null) return _mapRemoveSaved(place);',
        'map-saved-explicit-remove')
    return one(body,'      body: _loading',
        '      body: DedaStage03LabStorage.mapLabMode && _mapSavedError\n'
        '          ? dedaMapPrivateError(_mapLoadSaved) : _loading',
        'map-saved-error-not-empty')


def patch_details(body):
    at = body.index('{') + 1
    body = body[:at] + '''
  bool _mapDetailsError = false;
  Future<void> _mapLoadDetails() async {
    setState(() { _favoriteLoading = true; _mapDetailsError = false; });
    try {
      await DedaPlacesStore.addRecent(widget.place);
      final value = await DedaPlacesStore.isFavorite(widget.place);
      if (dedaSectionCurrent) setState(() { _favorite = value; _favoriteLoading = false; });
    } catch (_) {
      if (dedaSectionCurrent) setState(() { _mapDetailsError = true; _favoriteLoading = false; });
    }
  }
  Future<void> _mapToggleDetails() async {
    if (_favoriteLoading || _mapDetailsError) return;
    setState(() => _favoriteLoading = true);
    try {
      final value = await DedaPlacesStore.toggleFavorite(widget.place);
      if (dedaSectionCurrent) setState(() { _favorite = value; _favoriteLoading = false; });
    } catch (_) {
      if (dedaSectionCurrent) setState(() { _mapDetailsError = true; _favoriteLoading = false; });
    }
  }
''' + body[at:]
    body = one(body,'    DedaPlacesStore.addRecent(widget.place);',
        '''    if (DedaStage03LabStorage.mapLabMode) {
      unawaited(_mapLoadDetails());
      return;
    }
    DedaPlacesStore.addRecent(widget.place);''','map-details-sequence-private-writes')
    body = one(body,'Future<void> _toggleFavorite() async {',
        'Future<void> _toggleFavorite() async {\n'
        '    if (DedaStage03LabStorage.mapLabMode && widget.stage04ProfileRead == null) return _mapToggleDetails();',
        'map-details-toggle-confirmed')
    return one(body,'  Widget build(BuildContext context) {',
        '''  Widget build(BuildContext context) {
    if (DedaStage03LabStorage.mapLabMode && dedaSectionCurrent && _mapDetailsError) {
      return Scaffold(appBar:AppBar(title:Text(dedaText('معلومات المكان','Place information'))),
        body:dedaMapPrivateError(_mapLoadDetails));
    }''','map-details-error-retry')


def patch_personal(body):
    at = body.index('{') + 1
    body = body[:at] + '''
  DedaPrivateDataRevision? _mapPersonalRevision;
  bool Function()? _mapPersonalLease;
  bool _mapPersonalError = false, _mapPersonalBusy = false;
  int _mapPersonalGeneration = 0;
  Future<void> _mapLoadPersonal() async {
    final generation = ++_mapPersonalGeneration;
    setState(() { _loading = true; _mapPersonalError = false; });
    try {
      final lease = DedaStage03LabStorage.captureMapIntent();
      final revision = await DedaStage03LabStorage.readMapPrivateSnapshot();
      final raw = DedaStage04MapPrivateData.personal(revision);
      final rows = (jsonDecode(raw) as List).map((row) =>
        DedaPersonalPlace.fromJson(Map<String,dynamic>.from(row as Map))).toList();
      if (!dedaSectionCurrent || !lease() || generation != _mapPersonalGeneration) return;
      setState(() {
        _places..clear()..addAll(rows);
        _mapPersonalRevision = revision; _mapPersonalLease = lease;
        _loading = false;
      });
    } catch (_) {
      if (dedaSectionCurrent && generation == _mapPersonalGeneration) setState(() {
        _mapPersonalError = true; _loading = false; _mapPersonalRevision = null;
      });
    }
  }
  Future<void> _mapPersistPersonal() async {
    if (_mapPersonalBusy) {
      if (dedaSectionCurrent) setState(() => _mapPersonalError = true);
      return;
    }
    _mapPersonalBusy = true;
    try {
      final revision = _mapPersonalRevision, lease = _mapPersonalLease;
      if (revision == null || lease == null || !dedaSectionCurrent || !lease()) {
        throw StateError('map-personal-opening-required');
      }
      final result = await DedaStage03LabStorage.saveMapPersonalPlaces(revision,
        jsonEncode(_places.map((place) => place.toJson()).toList()),
        () => dedaSectionCurrent && lease());
      if (dedaSectionCurrent && lease()) _mapPersonalRevision = result;
    } catch (_) {
      if (dedaSectionCurrent) setState(() {
        _mapPersonalError = true; _mapPersonalRevision = null;
      });
    } finally { _mapPersonalBusy = false; }
  }
''' + body[at:]
    body = one(body,'  Future<void> _load() async {',
        '  Future<void> _load() async {\n'
        '    if (DedaStage03LabStorage.mapLabMode) return _mapLoadPersonal();',
        'map-personal-central-read')
    body = one(body,'  Future<void> _persist() async {',
        '  Future<void> _persist() async {\n'
        '    if (DedaStage03LabStorage.mapLabMode) return _mapPersistPersonal();',
        'map-personal-central-save')
    for method in ['_addPlace()', '_editPlace(DedaPersonalPlace place)',
                   '_deletePlace(DedaPersonalPlace place)']:
        anchor = '  Future<void> ' + method + ' async {'
        body = one(body,anchor,anchor + '\n'
            '    if (DedaStage03LabStorage.mapLabMode &&\n'
            '        (_mapPersonalBusy || _mapPersonalError || _mapPersonalRevision == null)) return;',
            'map-personal-mutation-lease:' + method)
    return one(body,'  Widget build(BuildContext context) {',
        '''  Widget build(BuildContext context) {
    if (DedaStage03LabStorage.mapLabMode && dedaSectionCurrent && _mapPersonalError) {
      return Scaffold(appBar: AppBar(title: Text(dedaText('أماكني', 'My places'))),
        body: Center(child: Column(mainAxisSize: MainAxisSize.min,children: [
          Text(dedaText('لم يتأكد حفظ الأماكن أو قراءتها. أعد التحميل قبل التعديل.',
            'Places could not be confirmed. Reload before editing.')),
          TextButton(onPressed:_mapLoadPersonal,child:Text(dedaText('إعادة المحاولة','Retry'))),
        ])));
    }''', 'map-personal-error-no-empty-success')


def patch_main(source):
    if 'DedaStage04MapLifetime<' in source:
        raise ValueError('MAP_ALREADY_BOUND')
    if "import 'deda_stage03_lab_uid_storage_2026_11_25.dart';" not in source:
        raise ValueError('MAP_REQUIRES_STAGE04_PROFILE_STORAGE_IMPORT')
    for widget in STATES:
        source = region(source, 'class _' + widget + 'State', '\nclass ',
                        lambda body, w=widget: patch_state(body, w))
    source = region(source, 'class DedaPlacesStore ', '\nclass ', patch_places)
    source = region(source, 'class _PersonalPlacesPageState', '\nclass ', patch_personal)
    source = region(source, 'class _SavedPlacesPageState', '\nclass ', patch_saved)
    source = region(source, 'class _PlaceDetailsPageState', '\nclass ', patch_details)
    # Profile-originated routes keep their existing hold when map mode is off.
    source = region(source, 'class _PlaceDetailsPageState', '\nclass ',
        lambda body: one(body,
            '    if (widget.stage04ProfileRead != null) {\n      if (_stage04DetailsCurrent()) ScaffoldMessenger',
            '    if (widget.stage04ProfileRead != null && !DedaStage03LabStorage.mapLabMode) {\n      if (_stage04DetailsCurrent()) ScaffoldMessenger',
            'map-profile-route-existing-hold'))
    return source.replace("import 'deda_stage03_lab_uid_storage_2026_11_25.dart';",
        "import 'deda_stage03_lab_uid_storage_2026_11_25.dart';\nimport '" + MODULE + "';",1)


def bind(project):
    project = Path(project).resolve()
    if project == ROOT or ROOT in project.parents or project in ROOT.parents:
        raise ValueError('MAP_DISPOSABLE_REQUIRED')
    path = project/'lib/main.dart'
    result = patch_main(path.read_text())
    target = project/'lib'/MODULE
    if target.exists():
        raise ValueError('MAP_DUPLICATE_MODULE')
    shutil.copyfile(ROOT/'lib'/MODULE,target)
    path.write_text(result)
    print('PASS_MAP_13_EXISTING_LIFETIMES_AND_SHARED_PRIVATE_PLACE_SYNC')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project',type=Path)
    bind(parser.parse_args().project)
