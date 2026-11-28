"""04/07 disposable overlay. Reuse original map pages and UID private sync.

No original archive edits, new identity, production rule changes or publication.
"""
import argparse
import re
import shutil
import sys
from pathlib import Path
from bind_stage2_tasks_quiz_2026_11_24 import one, region

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'tools/app_stability'))
from bind_auth_runtime import body_range
MODULE = 'deda_stage04_map_lifetime_2026_11_28.dart'
STATES = (
    'OwnerPlacePage', 'PersonalPlaceEditorPage', 'PersonalPlacesPage',
    'DedaMakaniPage', 'DedaShareLocationPage', 'DedaReceivedLocationsPage',
    'NearbyPlacesPage', 'DedaFullScreenMapPage', 'DedaPlaceSearchPage',
    'PlaceDetailsPage', 'SavedPlacesPage', 'DedaRoutePage', 'MapReadyPage',
)
BACKEND_MODULE = 'deda_stage04_map_backend_2026_11_28.dart'


def patch_share_recipient(body):
    # 100411 already validates the full canonical alphabet in the assembled
    # app. Accept only these two reviewed source shapes, never a missing guard.
    original = 'if (!DedaBackend.isValidPersonalShareId(recipient)) {'
    assembled = 'if (DedaFriendIdCopy100411.exactCopyValue(recipient) == null) {'
    if body.count(original) + body.count(assembled) != 1:
        raise ValueError('MAP_RECIPIENT_VALIDATION_SOURCE_DRIFT')
    if original in body:
        body = one(body, original,
            "if (!(DedaStage03LabStorage.mapLabMode\n"
            "        ? RegExp(r'^@DEDA-[A-Z0-9]{4,12}$').hasMatch(recipient)\n"
            "        : DedaBackend.isValidPersonalShareId(recipient))) {",
            'map-recipient-canonical-validation')
    else:
        # Preserve premium-alias routing outside the lab. In UID mode the
        # original ID is resolved by the existing protected backend instead.
        body = one(body,
            'String canonicalRecipient = recipient;\n      if (DedaBackend.isReady) {',
            "String canonicalRecipient = recipient;\n"
            "      if (DedaStage03LabStorage.mapLabMode && recipient == personalId) {\n"
            "        throw StateError('share-self-recipient');\n      }\n"
            '      if (!DedaStage03LabStorage.mapLabMode && DedaBackend.isReady) {',
            'map-uid-skips-historical-alias-resolver')
    return body


def patch_backend(source):
    if BACKEND_MODULE in source:
        raise ValueError('MAP_BACKEND_ALREADY_BOUND')
    methods = ('submitPlace','submitPlaceEdit','resubmitPlaceRequest',
        'ownerRequestById','updateOwnerAvailability',
        'ownerPlaceDeletionRequestForPlace','submitPlaceDeletionRequest',
        'ownerPlaceNotifications','markOwnerPlaceNotificationsRead',
        'roadHazards','submitRoadHazard','voteRoadHazard','createLocationShare')
    for name in methods:
        a,z,_,_ = body_range(source,name)
        body = source[a+1:z]
        body = body.replace('_ensurePublicUser()',
            '(DedaStage03LabStorage.mapLabMode ? Future<User>.value(DedaStage04MapBackend.user()) : _ensurePublicUser())')
        body = body.replace('_currentAccountKey(user)',
            '(DedaStage03LabStorage.mapLabMode ? DedaStage04MapBackend.account(user) : _currentAccountKey(user))')
        body = re.sub(r'_ensureOwnerSessionForAccountKey\((\w+)\)',lambda m:
            '(DedaStage03LabStorage.mapLabMode ? DedaStage04MapBackend.owner('+m[1]+') : '+m[0]+')',body)
        body = body.replace('_isCurrentGeneralManagerSession(user)',
            '(DedaStage03LabStorage.mapLabMode ? Future<bool>.value(false) : _isCurrentGeneralManagerSession(user))')
        if name == 'createLocationShare':
            body = '''
    final mapProfile = DedaStage03LabStorage.mapLabMode
      ? await DedaStage03LabStorage.readProfile() : null;
''' + body
            body = one(body,'isValidPersonalShareId(recipientId)',
                '(DedaStage03LabStorage.mapLabMode || isValidPersonalShareId(recipientId))',
                'map-canonical-recipient-not-phone-alphabet')
            marker = "    if (recipient == null ||\n        (recipient['kind'] ?? '').toString() != 'personal') {"
            if body.count(marker) != 2: raise ValueError('MAP_RECIPIENT_RESOLVER_DRIFT')
            body = body.replace(marker,
                "    if (DedaStage03LabStorage.mapLabMode && (recipient == null || recipient['kind'] != 'personal')) {\n"
                "      throw StateError('recipient-share-id-not-found');\n    }\n" + marker,1)
            body = one(body,"'senderUid': user.uid,",
                "'senderUid': user.uid,\n      if (DedaStage03LabStorage.mapLabMode) 'recipientUid': recipient!['ownerUid'],",
                'map-share-recipient-uid')
            body = one(body,"'senderName': senderName.trim(),",
                "'senderName': shareType == 'current' && mapProfile != null\n"
                "        ? mapProfile.requireCurrent().displayName : senderName.trim(),",
                'map-share-name-from-uid')
        source = source[:a+1]+body+source[z:]
    # These branches precede historical anonymous-session recovery/ID seeding.
    branches = {
        'submitPlace': "if (!_hasRequiredPlaceData(data)) throw ArgumentError('incomplete-place-request'); return DedaStage04MapBackend.submit(data);",
        'submitPlaceEdit': "if (!_hasRequiredPlaceData(data)) throw ArgumentError('incomplete-place-request'); return DedaStage04MapBackend.submit(data,originalPlaceId:originalPlaceId);",
        'resubmitPlaceRequest': "if (!_hasRequiredPlaceData(data)) throw ArgumentError('incomplete-place-request'); return DedaStage04MapBackend.resubmit(requestId,data);",
        'registerOwnerNotifications': 'DedaStage04MapBackend.user(); return;',
        'recoverPublishedPlaceForSignedInOwner':
            'await DedaStage04MapBackend.owner(expectedAccountKey); return DedaStage04MapBackend.recoverOwnerRecord();',
        'currentOwnerPublishedPlace': 'return DedaStage04MapBackend.ownPlace();',
        'ensureLocationShareIdentity': 'return DedaStage04MapBackend.identity();',
        'decideLocationShare': 'return DedaStage04MapBackend.decide(shareId,accept);',
        'voteRoadHazard': "if (!_hazardTypes.contains(type)) throw ArgumentError('invalid-road-hazard-type'); return DedaStage04MapBackend.vote(id,type,present,_hazardLifetimeHours(type));",
    }
    for name,code in branches.items():
        a,z,_,_ = body_range(source,name)
        source = source[:a+1]+'\n    if (DedaStage03LabStorage.mapLabMode) { '+code+' }\n'+source[a+1:]
    anchor = '  static Stream<List<Map<String, dynamic>>> locationSharesStream('
    start = source.index(anchor)
    brace = source.index('  ) {',start)+len('  ) ')
    source = source[:brace+1]+'\n    if (DedaStage03LabStorage.mapLabMode) return DedaStage04MapBackend.shares();'+source[brace+1:]
    for module in [BACKEND_MODULE,'deda_stage03_lab_uid_storage_2026_11_25.dart']:
        statement = "import '"+module+"';\n"
        if statement not in source: source = statement+source
    return source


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
    return body.replace('dedaRunSectionVoid(', 'dedaMapRunSectionVoid(')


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
  Future<void> _mapRouteRecent() async {
    if (!DedaStage03LabStorage.mapLabMode) return DedaPlacesStore.addRecent(widget.place);
    unawaited(DedaPlacesStore.addRecent(widget.place).catchError((Object _) {
      if (dedaSectionCurrent) setState(() => _mapDetailsError = true);
    }));
  }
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
    a,z,_,_ = body_range(body,'_openRoute')
    route = one(body[a:z],'DedaPlacesStore.addRecent(widget.place)',
                '_mapRouteRecent()','map-public-route-independent-of-private-save')
    body = body[:a]+route+body[z:]
    body = one(body,'tooltip: _favorite',
        "tooltip: DedaStage03LabStorage.mapLabMode && _mapDetailsError\n"
        "                ? dedaText('تعذر تأكيد المفضلة. أعد التحميل.', 'Favorites unconfirmed. Reload.') : _favorite",
        'map-unconfirmed-favorite-label')
    old = 'onPressed: _favoriteLoading ? null : _toggleFavorite,'
    if body.count(old) != 2: raise ValueError('MAP_DETAIL_FAVORITE_BUTTON_COUNT')
    body = body.replace(old,
        'onPressed: DedaStage03LabStorage.mapLabMode && _mapDetailsError\n'
        '                ? () => dedaMapReload(_mapLoadDetails) : _favoriteLoading ? null : _toggleFavorite,')
    old = 'icon: Icon(_favorite ? Icons.favorite : Icons.favorite_border),'
    if body.count(old) != 2: raise ValueError('MAP_DETAIL_FAVORITE_ICON_COUNT')
    body = body.replace(old,
        'icon: Icon(DedaStage03LabStorage.mapLabMode && _mapDetailsError\n'
        '                ? Icons.refresh : _favorite ? Icons.favorite : Icons.favorite_border),')
    return one(body,'label: Text(_favorite',
        "label: Text(DedaStage03LabStorage.mapLabMode && _mapDetailsError\n"
        "                    ? dedaText('إعادة تحميل المفضلة','Reload favorites') : _favorite",
        'map-no-false-favorite-status')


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
          TextButton(onPressed:()=>dedaMapReload(_mapLoadPersonal),child:Text(dedaText('إعادة التحميل','Reload'))),
        ])));
    }''', 'map-personal-error-no-empty-success')


def patch_owner_private(body):
    at = body.index('{') + 1
    body = body[:at] + '''
  bool _mapOwnerPrivateError = false;
  String _mapOwnerAccountKey(String phone) => DedaStage03LabStorage.mapLabMode
    ? DedaStage03LabStorage.uid : DedaBackend.accountKeyForPhone(phone);
  String _mapOwnerField(String key) {
    if (key == _draftKey) return 'map:ownerDraft';
    if (key == _placeIdKey) return 'map:ownerPlaceId';
    if (key == _pendingEditIdKey) return 'map:ownerPendingEditId';
    if (key == _submittedSnapshotKey) return 'map:ownerSubmittedSnapshot';
    throw StateError('map-owner-private-key');
  }
  Future<String?> _mapOwnerRead(SharedPreferences prefs,String key) async {
    if (!DedaStage03LabStorage.mapLabMode) return prefs.getString(key);
    try {
      final field = _mapOwnerField(key);
      final value = await DedaStage03LabStorage.readMapPrivateField(field);
      if (value != null) {
        if (field == 'map:ownerDraft' || field == 'map:ownerSubmittedSnapshot') {
          if (jsonDecode(value) is! Map) throw const FormatException('map-owner-draft');
        } else if (!RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(value)) {
          throw const FormatException('map-owner-pointer');
        }
      }
      return value;
    } catch (_) {
      if (dedaSectionCurrent) setState(() => _mapOwnerPrivateError = true);
      rethrow;
    }
  }
  Future<bool> _mapOwnerWrite(SharedPreferences prefs,String key,String? value) async {
    if (!DedaStage03LabStorage.mapLabMode) {
      return value == null ? prefs.remove(key) : prefs.setString(key,value);
    }
    try {
      return await DedaStage03LabStorage.writeMapPrivateField(_mapOwnerField(key),value);
    } catch (_) {
      if (dedaSectionCurrent) setState(() => _mapOwnerPrivateError = true);
      rethrow;
    }
  }
  Future<int?> _mapOwnerReadTheme(SharedPreferences prefs) async {
    if (!DedaStage03LabStorage.mapLabMode) return prefs.getInt(_ownerThemeKey);
    try {
      final value = await DedaStage03LabStorage.readMapPrivateField('map:ownerTheme');
      if (value == null) return null;
      final index = int.tryParse(value);
      if (index == null || index < 0 || index > 13) throw const FormatException('map-owner-theme');
      return index;
    } catch (_) {
      if (dedaSectionCurrent) setState(() => _mapOwnerPrivateError = true);
      rethrow;
    }
  }
  Future<bool> _mapOwnerWriteTheme(SharedPreferences prefs,int index) =>
    DedaStage03LabStorage.mapLabMode
      ? DedaStage03LabStorage.writeMapPrivateField('map:ownerTheme',index.toString())
      : prefs.setInt(_ownerThemeKey,index);
''' + body[at:]
    # Replace only original callsites, excluding the helpers just inserted.
    boundary = body.index('  static const String _draftKeyBase')
    prefix, old = body[:boundary], body[boundary:]
    old = old.replace('DedaBackend.accountKeyForPhone(', '_mapOwnerAccountKey(')
    old = one(old,'  String get _ownerStorageAccountKey {',
        '  String get _ownerStorageAccountKey {\n'
        '    if (DedaStage03LabStorage.mapLabMode) {\n'
        '      DedaStage03LabStorage.captureMapIntent(); return DedaStage03LabStorage.uid;\n'
        '    }','map-owner-uid-key')
    old = one(old,'    // Once this account has its own scoped place key,',
        '    if (DedaStage03LabStorage.mapLabMode) return;\n'
        '    // Once this account has its own scoped place key,','map-no-legacy-adoption')
    for key in ['_placeIdKey','_pendingEditIdKey','_submittedSnapshotKey','_draftKey']:
        old = old.replace('prefs.getString('+key+')','(await _mapOwnerRead(prefs,'+key+'))')
        old = old.replace('prefs.setString('+key+',','_mapOwnerWrite(prefs,'+key+',')
        old = old.replace('prefs.remove('+key+')','_mapOwnerWrite(prefs,'+key+',null)')
    # The existing auth guard snapshots this same place key before awaits.
    # Keep that snapshot and its receipt check; dispatch its write by UID too.
    old = old.replace('prefs.setString(recoveryPlaceKey,',
                      '_mapOwnerWrite(prefs,recoveryPlaceKey,')
    old = old.replace('prefs.getInt(_ownerThemeKey)','(await _mapOwnerReadTheme(prefs))')
    old = old.replace('prefs.setInt(_ownerThemeKey, index)','_mapOwnerWriteTheme(prefs,index)')
    old = one(old,'  Future<void> _loadState() async {',
        '  Future<void> _loadState() async {\n'
        '    if (DedaStage03LabStorage.mapLabMode) _mapOwnerPrivateError = false;',
        'map-owner-retry')
    old = one(old,'_ownerRecoveryIssue = dedaText(',
        "_ownerRecoveryIssue = DedaStage03LabStorage.mapLabMode\n"
        "            ? dedaText('تعذر تأكيد ملكية مكانك على الحساب الحالي. أعد تحديث الحالة.',\n"
        "                'Could not confirm place ownership for the current account. Refresh to retry.')\n"
        "            : dedaText(", 'map-owner-no-historical-login-instruction')
    old = one(old,'if (_placeId == null || _placeId!.trim().isEmpty) {',
        'if (DedaStage03LabStorage.mapLabMode || _placeId == null || _placeId!.trim().isEmpty) {',
        'map-owner-refresh-pending-request-on-second-device')
    anchor = "              throw StateError('owner-recovery-missing-place-id');\n            }"
    old = one(old, anchor, anchor + '''
            if (DedaStage03LabStorage.mapLabMode && recovered.containsKey('mapPendingEditId')) {
              _pendingEditId = recovered['mapPendingEditId'] as String?;
              await _mapOwnerWrite(prefs,_pendingEditIdKey,_pendingEditId);
            }''','map-owner-restore-pending-edit-pointer')
    old = one(old,'  Widget build(BuildContext context) {',
        '''  Widget build(BuildContext context) {
    if (DedaStage03LabStorage.mapLabMode && dedaSectionCurrent && _mapOwnerPrivateError) {
      return Scaffold(appBar:AppBar(title:Text(dedaText('إدارة مكاني','Manage my place'))),
        body:dedaMapPrivateError(_loadState));
    }''','map-owner-no-false-empty-draft')
    return prefix + old


def patch_trip(body):
    for method,code in [
        ('load()', '''      final value = await DedaStage03LabStorage.readMapTripProgress();
      distanceNotifier.value = value; return value;'''),
        ('resetForNewTrip()', '''      await DedaStage03LabStorage.writeMapTripProgress(0);
      distanceNotifier.value = 0; return;'''),
        ('update(double meters)', '''      final value = meters.clamp(0.0,1000.0).toDouble();
      await DedaStage03LabStorage.writeMapTripProgress(value);
      distanceNotifier.value = value; return;'''),
    ]:
        kind = 'double' if method == 'load()' else 'void'
        anchor = '  static Future<' + kind + '> ' + method + ' async {'
        body = one(body,anchor,anchor+'\n    if (DedaStage03LabStorage.mapLabMode) {\n'+code+'\n    }',
                   'map-trip-central:' + method)
    return body


def patch_route_progress(body):
    if body.count('DedaLongTripProgress.update(') != 2:
        raise ValueError('MAP_TRIP_GPS_PROGRESS_CALLSITE_DRIFT')
    body = body.replace('DedaLongTripProgress.update(', '_mapUpdateTrip(')
    a,z,_,_ = body_range(body,'startTrip')
    start = one(body[a:z],'DedaPlacesStore.addRecent(widget.destination)',
        '_mapRouteRecentBeforeStart()','map-navigation-no-private-source-dependency')
    start = one(start,'DedaLongTripProgress.resetForNewTrip()',
        '_mapResetBeforeStart()','map-navigation-async-private-journal')
    body = body[:a]+start+body[z:]
    at = body.index('{') + 1
    return body[:at] + '''
  bool _mapTripWarningShown = false;
  double _mapTripPendingMeters = 0;
  Future<void> _mapRouteRecentBeforeStart() async {
    if (!DedaStage03LabStorage.mapLabMode) await DedaPlacesStore.addRecent(widget.destination);
  }
  Future<void> _mapResetBeforeStart() async {
    if (!DedaStage03LabStorage.mapLabMode) return DedaLongTripProgress.resetForNewTrip();
    _mapTripPendingMeters = 0;
    unawaited(_mapPrepareTripPrivateData());
  }
  Future<void> _mapPrepareTripPrivateData() async {
    try {
      await DedaLongTripProgress.resetForNewTrip();
      await DedaPlacesStore.addRecent(widget.destination);
    } catch (_) { _mapWarnTripPrivateData(); }
  }
  void _mapWarnTripPrivateData() {
    if (dedaSectionCurrent && !_mapTripWarningShown) {
      _mapTripWarningShown = true;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(action:SnackBarAction(
        label:dedaText('إعادة المحاولة','Retry'),
        onPressed:()=>dedaMapReload(()async {
          await DedaPlacesStore.addRecent(widget.destination);
          await _mapUpdateTrip(_mapTripPendingMeters);
        })),content:Text(dedaText(
          'تعذر تأكيد حفظ بعض بيانات الرحلة. الملاحة مستمرة؛ تحقق من الاتصال.',
          'Some trip data saves are unconfirmed. Navigation continues; check the connection.'))));
    }
  }
  Future<void> _mapUpdateTrip(double meters) async {
    _mapTripPendingMeters = meters;
    try {
      await DedaLongTripProgress.update(meters);
      _mapTripWarningShown = false;
    } catch (_) {
      if (!DedaStage03LabStorage.mapLabMode) rethrow;
      _mapWarnTripPrivateData();
    }
  }
''' + body[at:]


def patch_main(source):
    if 'DedaStage04MapLifetime<' in source:
        raise ValueError('MAP_ALREADY_BOUND')
    if "import 'deda_stage03_lab_uid_storage_2026_11_25.dart';" not in source:
        raise ValueError('MAP_REQUIRES_STAGE04_PROFILE_STORAGE_IMPORT')
    for widget in STATES:
        source = region(source, 'class _' + widget + 'State', '\nclass ',
                        lambda body, w=widget: patch_state(body, w))
    for widget in ['DedaShareLocationPage','DedaReceivedLocationsPage']:
        def share_start(body):
            body = one(body,'_personalId = DedaBackend.personalShareIdForPhone(DedaPreferences.phone);',
                '_personalId = DedaStage03LabStorage.mapLabMode ? ""\n'
                '      : DedaBackend.personalShareIdForPhone(DedaPreferences.phone);',
                'map-no-phone-share-id:' + widget)
            body = one(body,'    _loadIdentity();',
                '    _loading = DedaStage03LabStorage.mapLabMode;\n    _loadIdentity();',
                'map-wait-for-share-id:' + widget)
            body = body.replace('if (DedaPreferences.accountType == DedaAccountType.placeOwner) {',
                'if (DedaStage03LabStorage.mapLabMode || DedaPreferences.accountType == DedaAccountType.placeOwner) {')
            if widget == 'DedaShareLocationPage':
                body = patch_share_recipient(body)
            return body
        source = region(source,'class _'+widget+'State','\nclass ',share_start)
    source = region(source, 'class DedaPlacesStore ', '\nclass ', patch_places)
    source = region(source, 'class DedaRegisteredPlacesStore ', '\nclass ',
        lambda body: one(body,'    } catch (_) {',
            '    } catch (_) {\n      if (DedaStage03LabStorage.mapLabMode) rethrow;',
            'map-no-false-empty-public-list'))
    source = region(source, 'class _PersonalPlacesPageState', '\nclass ', patch_personal)
    source = region(source, 'class _SavedPlacesPageState', '\nclass ', patch_saved)
    source = region(source, 'class _PlaceDetailsPageState', '\nclass ', patch_details)
    source = region(source, 'class _OwnerPlacePageState', '\nclass ', patch_owner_private)
    source = region(source, 'class DedaLongTripProgress {', '\nclass ', patch_trip)
    source = region(source, 'class _DedaRoutePageState', '\nclass ', patch_route_progress)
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
    backend = project/'lib/deda_backend.dart'
    backend_result = patch_backend(backend.read_text())
    target = project/'lib'/MODULE
    if target.exists():
        raise ValueError('MAP_DUPLICATE_MODULE')
    shutil.copyfile(ROOT/'lib'/MODULE,target)
    shutil.copyfile(ROOT/'lib'/BACKEND_MODULE,project/'lib'/BACKEND_MODULE)
    backend.write_text(backend_result)
    path.write_text(result)
    print('PASS_MAP_13_EXISTING_LIFETIMES_AND_SHARED_PRIVATE_PLACE_SYNC')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project',type=Path)
    bind(parser.parse_args().project)
