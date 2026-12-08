import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:crypto/crypto.dart' show sha256;
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_app_check/firebase_app_check.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart' show kDebugMode, kReleaseMode;
import 'package:shared_preferences/shared_preferences.dart';

import 'deda_auth_session_runtime.dart';
import 'deda_private_data_sync.dart';
import 'deda_section_operation_context.dart';
import 'deda_profile_visible_diamonds.dart';
import 'deda_stage02_lab_single_uid_2026_11_25.dart';
import 'deda_weekly_league_clock.dart';
import 'deda_admin_league_live_data.dart' show DedaAdminLeagueRow, DedaAdminLeagueProjection;
import 'deda_weekly_community_outbox.dart';

/// Read-only envelope. Only the guarded server transaction establishes source
/// provenance; decoding a map never grants rewards, money, ownership or roles.
class DedaStage03ProtectedSnapshot {
  DedaStage03ProtectedSnapshot._(this.uid, this.progress, this.inventory, this.account);
  final String uid;
  final Map<String, Object?> progress, inventory, account;

  static bool _exact(Map<String, Object?> m, Set<String> keys) =>
      m.length == keys.length && keys.every(m.containsKey);
  static bool _counter(Object? v, {int min = 0}) =>
      v is int && v >= min && v <= 9007199254740990;
  static Object? _freeze(Object? v) {
    if (v is Map) {
      return Map<String, Object?>.unmodifiable({
        for (final e in v.entries) e.key as String: _freeze(e.value),
      });
    }
    if (v is List) return List<Object?>.unmodifiable(v.map(_freeze));
    if (v == null || v is String || v is bool || v is num) return v;
    throw const FormatException('unsupported-protected-field');
  }
  static DedaStage03ProtectedSnapshot decode({
    required String expectedUid,
    required Map<String, Object?>? progress,
    required Map<String, Object?>? inventory,
    required Map<String, Object?>? account,
  }) {
    if (expectedUid != DedaStage02LabSingleUid.approvedUid) {
      throw const FormatException('protected-source-incomplete');
    }
    return _decodeForUid(expectedUid, null, progress, inventory, account);
  }

  static DedaStage03ProtectedSnapshot _decodeForUid(
    String expectedUid, String? expectedOriginalId,
    Map<String, Object?>? progress, Map<String, Object?>? inventory,
    Map<String, Object?>? account,
  ) {
    if (progress == null || inventory == null || account == null) {
      throw const FormatException('protected-source-incomplete');
    }
    final balances = progress['balances'];
    const units = {'points', 'coins', 'xp', 'earnedDiamonds'};
    if (!_exact(progress, {'format','accountKey','version','balances','initializedBy'}) ||
        progress['format'] != 1 || progress['accountKey'] != expectedUid ||
        !_counter(progress['version'], min: 1) || balances is! Map ||
        balances.length != units.length || !units.every((k) => _counter(balances[k])) ||
        progress['initializedBy'] is! String ||
        !RegExp(r'^[a-f0-9]{64}$').hasMatch(progress['initializedBy'] as String)) {
      throw const FormatException('invalid-protected-progress');
    }
    bool validProjection(Map<String, Object?> row, Set<String> fields) =>
        _exact(row, {'format','uid','revision','complete',...fields}) &&
        row['format'] == 1 && row['uid'] == expectedUid &&
        _counter(row['revision'], min: 1) && row['complete'] == true;
    if (!validProjection(inventory, {'frames','idGifts','diamondGifts'}) ||
        !['frames','idGifts','diamondGifts'].every((k) => inventory[k] is List)) {
      throw const FormatException('invalid-protected-inventory');
    }
    final profile = account['profile'];
    if (!validProjection(account, {'profile','friends','tasks','league'}) ||
        profile is! Map || profile.length != 4 ||
        !['displayName','originalId','activeId','fixedColor'].every(profile.containsKey) ||
        profile['displayName'] is! String || (profile['displayName'] as String).trim().isEmpty ||
        profile['originalId'] is! String ||
        !RegExp(r'^@DEDA-[A-Z0-9]{6}$').hasMatch(profile['originalId'] as String) ||
        (expectedOriginalId != null && profile['originalId'] != expectedOriginalId) ||
        profile['activeId'] is! String ||
        !RegExp(r'^@DEDA-[A-Z0-9]{4,12}$').hasMatch(profile['activeId'] as String) ||
        !['friends','tasks','league'].every((k) => account[k] is List)) {
      throw const FormatException('invalid-protected-account');
    }
    return DedaStage03ProtectedSnapshot._(expectedUid,
        _freeze(progress) as Map<String, Object?>,
        _freeze(inventory) as Map<String, Object?>,
        _freeze(account) as Map<String, Object?>);
  }
}

/// Section 04/01: read-only profile data contract over the existing protected
/// snapshot. It does not mint, equip, edit, infer a full wallet or create a UID.
/// No local-phone fallback. The original profile renderer is still held until
/// its actual compiled callsites consume this contract.
class DedaStage04ProfileView {
  DedaStage04ProfileView._(this._source, this.acceptedFriends);
  final DedaStage03ProtectedSnapshot _source;
  final int acceptedFriends;
  String get uid => _source.uid;
  Map get _profile => _source.account['profile'] as Map;
  Map get _balances => _source.progress['balances'] as Map;
  String get displayName => _profile['displayName'] as String;
  String get originalId => _profile['originalId'] as String;
  String get activeId => _profile['activeId'] as String;
  String? get fixedColor => _profile['fixedColor'] as String?;
  int get taskPoints => _balances['points'] as int;
  int get coins => _balances['coins'] as int;
  int get xp => _balances['xp'] as int;
  // Only the protected earned balance, NOT the complete displayed wallet.
  int get earnedDiamonds => _balances['earnedDiamonds'] as int;
  List get frameRecords => _source.inventory['frames'] as List;
  List get identifierGiftRecords => _source.inventory['idGifts'] as List;
  List get diamondGiftRecords => _source.inventory['diamondGifts'] as List;
  /// Inventory projection is read-only. Require both records for a frame;
  /// a selection, bare ID, or unaccepted grant is not evidence of ownership.
  Set<String> get verifiedPaidFrameIds {
    final ids = <String>{};
    for (final row in frameRecords) {
      if (row is! Map || row.length != 3) {
        throw const FormatException('profile-frame-proof');
      }
      final id = row['frameId'], receipt = row['receipt'], ownership = row['ownership'];
      if (id is! String || !RegExp(r'^FRAME_(03|0[5-9]|1[0-6])$').hasMatch(id) ||
          receipt is! Map || receipt.length != 5 ||
          ownership is! Map || ownership.length != 4 ||
          receipt['uid'] != uid || ownership['uid'] != uid ||
          receipt['frameId'] != id || ownership['frameId'] != id ||
          receipt['kind'] != 'lab_frame' || receipt['cost'] != 1000 ||
          receipt['createdMs'] is! int || (receipt['createdMs'] as int) <= 0 ||
          receipt['createdMs'] != ownership['createdMs'] ||
          ownership['receiptId'] != '${uid}_$id' || !ids.add(id)) {
        throw const FormatException('profile-frame-proof');
      }
    }
    return Set.unmodifiable(ids);
  }

  Set<String> get acceptedGiftIds => Set.unmodifiable({
    for (final row in verifiedIdentifierGifts.values)
      if (row['acceptance'] != null) row['identifier'] as String,
  });

  Map<String, Map> get verifiedIdentifierGifts {
    final verified = <String, Map>{};
    for (final row in identifierGiftRecords) {
      if (row is! Map || row.length != 3 || !row.containsKey('acceptance')) {
        throw const FormatException('profile-id-gift-proof');
      }
      final id = row['identifier'], grant = row['grant'], acceptance = row['acceptance'];
      if (id is! String || !RegExp(r'^@DEDA-[A-Z0-9]{4,12}$').hasMatch(id) ||
          grant is! Map || grant.length != 6 || grant['uid'] != uid ||
          grant['identifier'] != id || grant['kind'] != 'gifted' ||
          !const {'001','002'}.contains(grant['group']) ||
          !const {'gold','diamond','royal','pink'}.contains(grant['baseColor']) ||
          grant['grantedMs'] is! int || (grant['grantedMs'] as int) <= 0 ||
          verified.containsKey(id)) {
        throw const FormatException('profile-id-gift-proof');
      }
      if (acceptance != null) {
        if (acceptance is! Map || acceptance.length != 4 ||
            acceptance['uid'] != uid || acceptance['identifier'] != id ||
            acceptance['group'] != grant['group'] ||
            acceptance['receivedMs'] is! int ||
            (acceptance['receivedMs'] as int) < (grant['grantedMs'] as int)) {
          throw const FormatException('profile-id-acceptance-proof');
        }
      }
      verified[id] = row;
    }
    return Map.unmodifiable(verified);
  }
  int get accountRevision => _source.account['revision'] as int;
  int get inventoryRevision => _source.inventory['revision'] as int;
  int get progressRevision => _source.progress['version'] as int;

  static DedaStage04ProfileView fromProtected(DedaStage03ProtectedSnapshot s) {
    final p = s.account['profile'] as Map;
    final color = p['fixedColor'];
    if (p['activeId'] == p['originalId']
        ? color != null
        : !const {'gold', 'diamond', 'royal', 'pink'}.contains(color)) {
      throw const FormatException('profile-id-color-inconsistent');
    }
    // Only a full accepted relationship involving this UID counts. Do not
    // substitute an empty list when a record is incomplete or duplicated.
    final peers = <String>{};
    var accepted = 0;
    for (final row in s.account['friends'] as List) {
      if (row is! Map) throw const FormatException('profile-invalid-friend');
      final a = row['requesterUid'], b = row['recipientUid'];
      final members = row['members'], status = row['status'];
      if (a is! String || b is! String || a.isEmpty || b.isEmpty ||
          a == b || (a != s.uid && b != s.uid) ||
          members is! List || members.length != 2 ||
          !members.contains(a) || !members.contains(b) ||
          !const {'pending','accepted','rejected'}.contains(status)) {
        throw const FormatException('profile-invalid-friend');
      }
      final pair = [a,b]..sort();
      if (row['pairKey'] != pair.join('__') ||
          !peers.add(a == s.uid ? b : a)) {
        throw const FormatException('profile-duplicate-or-invalid-friend');
      }
      if (status == 'accepted') accepted++;
    }
    final view = DedaStage04ProfileView._(s, accepted);
    if (view.activeId != view.originalId) {
      if (!view.acceptedGiftIds.contains(view.activeId)) {
        throw const FormatException('profile-active-id-unproven');
      }
      final row = view.identifierGiftRecords.singleWhere(
          (item) => (item as Map)['identifier'] == view.activeId) as Map;
      if ((row['grant'] as Map)['baseColor'] != view.fixedColor) {
        throw const FormatException('profile-active-id-color-unproven');
      }
    }
    return view;
  }
}


/// Name-only compare-and-set plan for the already tested candidate rules.
/// It cannot mint rights, replace a UID, or write by itself.
class DedaStage04NameChange {
  DedaStage04NameChange._(this.uid, this.revision, this.name, this.account);
  final String uid, name;
  final int revision;
  final Map<String, Object?> account;

  static DedaStage04NameChange prepare(DedaStage04ProfileView opening,
      DedaStage04ProfileView fresh, String name) {
    if (opening.uid != fresh.uid ||
        opening.accountRevision != fresh.accountRevision ||
        opening.displayName != fresh.displayName) {
      throw const DedaPrivateDataConflict();
    }
    if (name.runes.length < 2 || name.runes.length > 96 ||
        name != name.trim() || name.contains(RegExp(r'[<>\x00-\x1f]')) ||
        name == fresh.displayName ||
        fresh.accountRevision >= 9007199254740990) {
      throw const FormatException('profile-name-invalid-or-unchanged');
    }
    final next = <String,Object?>{
      ...fresh._source.account,
      'revision': fresh.accountRevision + 1,
      'profile': Map<String,Object?>.unmodifiable({
        ...Map<String,Object?>.from(fresh._profile),
        'displayName': name,
      }),
    };
    return DedaStage04NameChange._(fresh.uid, fresh.accountRevision+1, name,
        Map<String,Object?>.unmodifiable(next));
  }

  bool confirmedBy(DedaStage04ProfileView readback) =>
      readback.uid == uid && readback.accountRevision == revision &&
      readback.displayName == name;
}


/// Save coordination only: delegates to the existing guarded writers.
/// Separate results prevent an unconfirmed operation from being shown as
/// successful, and no rollback or automatic retry can overwrite another device.
enum DedaStage04SavePart { unchanged, confirmed, unconfirmed, notAttempted }
class DedaStage04ProfileSaveOutcome {
  const DedaStage04ProfileSaveOutcome(this.name, this.appearance);
  final DedaStage04SavePart name, appearance;
  bool get complete =>
      (name == DedaStage04SavePart.unchanged || name == DedaStage04SavePart.confirmed) &&
      (appearance == DedaStage04SavePart.unchanged || appearance == DedaStage04SavePart.confirmed);

  static Future<DedaStage04ProfileSaveOutcome> run({
    required bool nameChanged, required bool appearanceChanged,
    required Future<void> Function() saveName,
    required Future<bool> Function() saveAppearance,
  }) async {
    var name = DedaStage04SavePart.unchanged;
    var appearance = appearanceChanged
        ? DedaStage04SavePart.notAttempted : DedaStage04SavePart.unchanged;
    if (nameChanged) {
      try {
        await saveName();
        name = DedaStage04SavePart.confirmed;
      } catch (_) {
        return DedaStage04ProfileSaveOutcome(DedaStage04SavePart.unconfirmed, appearance);
      }
    }
    if (appearanceChanged) {
      try {
        appearance = await saveAppearance()
            ? DedaStage04SavePart.confirmed : DedaStage04SavePart.unconfirmed;
      } catch (_) {
        appearance = DedaStage04SavePart.unconfirmed;
      }
    }
    return DedaStage04ProfileSaveOutcome(name, appearance);
  }
}


/// Review-only contract for the missing, independently verified personal
/// wallet residuals. Not a balance writer, not a claim, and not a new ledger.
/// The existing progress balance is already net of verified spends.
class DedaStage04PersonalWallet {
  DedaStage04PersonalWallet._(this.earnedResidual,this.giftResidual,
      this.managerPersonal,this.hasManagerPersonal);
  final int earnedResidual, giftResidual, managerPersonal;
  final bool hasManagerPersonal;
  static const _max = 9007199254740990;
  int get visibleDiamonds => dedaProfileVisibleDiamonds(
      ordinaryEarnedAndGifted: earnedResidual + giftResidual,
      hasGeneralManagerPersonalWallet: hasManagerPersonal,
      generalManagerPersonal: managerPersonal);

  static DedaStage04PersonalWallet decodeForOpening(
      Map<String,Object?> row, DedaStage04ProfileView opening,
      DedaStage04ProfileView fresh) {
    if (opening.uid != fresh.uid || opening.originalId != fresh.originalId ||
        opening.progressRevision != fresh.progressRevision ||
        opening.inventoryRevision != fresh.inventoryRevision ||
        opening.accountRevision != fresh.accountRevision ||
        opening.earnedDiamonds != fresh.earnedDiamonds) {
      throw const DedaPrivateDataConflict();
    }
    return decode(row, fresh);
  }

  // Both source snapshots must be server-confirmed under the candidate
  // owner rules. A missing personal document is allowed only for a proven
  // ordinary account; a missing gift source never means zero.
  static DedaStage04PersonalWallet fromSources(
      DedaStage04ProfileView opening,DedaStage04ProfileView fresh,
      Map<String,dynamic>? gift,Map<String,dynamic>? personal) {
    if(gift==null || gift['publicId']!=fresh.originalId ||
        (gift.containsKey('ownerUid') && gift['ownerUid']!=fresh.uid) ||
        (personal!=null && personal['accountKey']!=fresh.uid)) {
      throw const FormatException('profile-wallet-source-unproven');
    }
    return decodeForOpening({'format':1,'uid':fresh.uid,'complete':true,
      'sourceKind':'synthetic-lab-wallet-v1','progressVersion':fresh.progressRevision,
      'inventoryRevision':fresh.inventoryRevision,'accountRevision':fresh.accountRevision,
      'originalId':fresh.originalId,'giftResidual':gift['balance'],
      'managerPersonal':personal==null?0:personal['balance'],
      'hasManagerPersonal':personal!=null},opening,fresh);
  }
  static DedaStage04PersonalWallet decode(Map<String,Object?> row,
      DedaStage04ProfileView profile) {
    const keys = {'format','uid','complete','sourceKind','progressVersion',
      'inventoryRevision','accountRevision','originalId','giftResidual','managerPersonal','hasManagerPersonal'};
    final gift = row['giftResidual'], manager = row['managerPersonal'],
        hasManager = row['hasManagerPersonal'];
    bool valid(Object? n) => n is int && n >= 0 && n <= _max;
    if (row.length != keys.length || !keys.every(row.containsKey) ||
        row['uid'] != profile.uid || row['format'] != 1 ||
        row['complete'] != true || row['sourceKind'] != 'synthetic-lab-wallet-v1' ||
        row['progressVersion'] != profile.progressRevision ||
        row['inventoryRevision'] != profile.inventoryRevision ||
        row['accountRevision'] != profile.accountRevision || row['originalId'] != profile.originalId ||
        !valid(gift) || !valid(manager) || hasManager is! bool ||
        (hasManager == false && manager != 0)) {
      throw const FormatException('profile-wallet-source-unproven');
    }
    final earned = profile.earnedDiamonds, g = gift as int, m = manager as int;
    if (g > _max-earned || m > _max-earned-g) {
      throw const FormatException('profile-wallet-overflow');
    }
    return DedaStage04PersonalWallet._(earned,g,m,hasManager);
  }
}

/// Direct store transaction rows for the SAME fixed synthetic UID and ID.
/// This is a proposed client transaction, not a new authority. Firestore
/// must independently validate all before/after values and the receipt ring.
class DedaStage04StoreDirectRows {
  // Derived from reconcile-core.eventKey for the pinned synthetic account.
  // Do not use these keys for any other account or production.
  static const eventKeys = <String,String>{
    'FRAME_03': '478bb61195f624d9a746f55f03ca6c7fea6eb344c67e4b37c65bc334d74553ae',
    'FRAME_05': '5bc1baa1e7e441c4f44ec76a264a7d218daae3cd99958e4c65f8318741c6f02e',
    'FRAME_06': 'd87072a4dc96d405e738233e1de537f4d51d26c71e7729f7d90ac911dab4bf00',
    'FRAME_07': '85be4f7bd2604a8e5438e1d0a2035e802606aab327cddfe8f7b5cd9abb97dfb1',
    'FRAME_08': '944eaa095143e78b8310811e71e9d299adb6b4b6223151d9c2e970b4061b4ef8',
    'FRAME_09': '8b256d01235f62a4a97e3904ebb050b4f8aa89909d628bd8452ab4bf94889c45',
    'FRAME_10': 'ffe84b71a449b5aaef715bcfc7cd18aeb1f837e86efc5b86017e9179da869d6f',
    'FRAME_11': 'a367ea5105b3451bf11b1557dd02b41fb22f800541b94b2be41c065813ec5742',
    'FRAME_12': 'e6ab6c62ed047273d3384717287450d6008010570536249480ea33a3bd47b32d',
    'FRAME_13': 'e446f01aaa4b3ef96396267a4be93feaed87faf006576fa054649632a384971e',
    'FRAME_14': '81c0446ffe14f621314dd23ee8430e08dcda4f37591ff370bd90a742b9d457f6',
    'FRAME_15': 'eb91f4940d8e414e66191b5da07b7d725871878193eb2bb3c93ad0bc61b372cf',
    'FRAME_16': 'aebde7783dde9b827e69dfcb7c00c828f08f365fbced2990d391f59a8b905b06',
  };

  static String ordinaryEventKey(String uid,String original,String frameId) =>
      sha256.convert(utf8.encode(jsonEncode([1,uid,'cosmetic-debit-v1',
        'stage04-store-frame|$original|$frameId']))).toString();

  static Map<String,Map<String,dynamic>> prepare({
    required DedaStage04ProfileView profile, required String frameId,
    required Map<String,dynamic> walletRow, required Map<String,dynamic> gift,
    required Map<String,dynamic>? personal, required Map<String,dynamic> native,
    required int createdMs, bool ordinarySpark=false,
  }) {
    final uid=profile.uid, original=profile.originalId;
    final known=eventKeys[frameId];
    final key=ordinarySpark && known!=null ? ordinaryEventKey(uid,original,frameId) : known;
    if((ordinarySpark
          ? uid==DedaStage02LabSingleUid.approvedUid ||
            !RegExp(r'^[A-Za-z0-9_-]{6,128}$').hasMatch(uid) ||
            !RegExp(r'^@DEDA-[A-HJ-NP-Z2-9]{6}$').hasMatch(original)
          : uid!=DedaStage02LabSingleUid.approvedUid || original!='@DEDA-QA1234') ||
        key==null || createdMs<=0 || profile.verifiedPaidFrameIds.contains(frameId) ||
        profile.inventoryRevision>=9007199254740990) {
      throw StateError('store-direct-synthetic-scope-held');
    }
    final wallet=DedaStage04PersonalWallet.decode(walletRow,profile);
    if(gift['publicId']!=original || gift['balance']!=wallet.giftResidual ||
       (ordinarySpark && (gift['ownerUid']!=uid || wallet.hasManagerPersonal || personal!=null)) ||
       (gift.containsKey('ownerUid')&&gift['ownerUid']!=uid) ||
       wallet.hasManagerPersonal!=(personal!=null) ||
       (personal!=null&&(personal['accountKey']!=uid||personal['balance']!=wallet.managerPersonal))) {
      throw const DedaPrivateDataConflict();
    }
    final owned=native['ownedFrames'],pending=native['pendingFrames'];
    final verified=profile.verifiedPaidFrameIds;
    if(native['originalId']!=original || owned is! List || pending is! List ||
        pending.isNotEmpty || owned.length!=verified.length ||
        owned.toSet().length!=owned.length || !owned.every(verified.contains)) {
      throw StateError('store-native-proof-held');
    }
    if(wallet.hasManagerPersonal?wallet.managerPersonal<1000:
        wallet.earnedResidual+wallet.giftResidual<1000) {
      throw StateError('store-insufficient-diamonds');
    }
    final earned=wallet.hasManagerPersonal?0:min(1000,wallet.earnedResidual);
    final gifted=wallet.hasManagerPersonal?0:1000-earned;
    final manager=wallet.hasManagerPersonal?1000:0;
    if(earned>0&&profile.progressRevision>=9007199254740990) {
      throw const DedaPrivateDataConflict();
    }
    final root='deda_lab_uid_authority/$uid',
        revision=profile.inventoryRevision+1, progressVersion=profile.progressRevision+(earned>0?1:0);
    final now=Timestamp.fromMillisecondsSinceEpoch(createdMs);
    final frame=<String,dynamic>{'frameId':frameId,
      'receipt':{'uid':uid,'frameId':frameId,'kind':'lab_frame','cost':1000,'createdMs':createdMs},
      'ownership':{'uid':uid,'frameId':frameId,'receiptId':'${uid}_$frameId','createdMs':createdMs}};
    final frames=<Map>[...profile.frameRecords.cast<Map>(),frame]
      ..sort((a,b)=>(a['frameId'] as String).compareTo(b['frameId'] as String));
    final inventory=<String,dynamic>{...profile._source.inventory,'revision':revision,'frames':frames};
    final rows=<String,Map<String,dynamic>>{};
    if(earned>0){
      final balances=<String,dynamic>{...profile._balances,'earnedDiamonds':wallet.earnedResidual-earned};
      final receipt=<String,dynamic>{'format':1,'accountKey':uid,'source':'cosmetic-debit-v1',
        'sourceId':'stage04-store-frame|$original|$frameId','kind':'spend',
        'delta':{'points':0,'coins':0,'xp':0,'earnedDiamonds':-earned}};
      rows['$root/receipts/$key']=receipt;
      rows['$root/events/$key']={'format':1,'accountKey':uid,'eventKey':key,'receipt':receipt,
        'receiptId':key,'appliedVersion':progressVersion,'afterBalances':balances,'createdAt':now};
      rows[root]={...profile._source.progress,'version':progressVersion,'balances':balances};
    }
    if(gifted>0)rows['deda_diamond_gift_balances/$original']={...gift,'balance':wallet.giftResidual-gifted,'updatedAt':now};
    if(manager>0)rows['deda_gm_personal_diamond_wallets/$uid']={...personal!,'balance':wallet.managerPersonal-manager,'updatedAt':now};
    rows['deda_lab_frame_receipts/$original/frames/$frameId']={'publicId':original,
      'frameId':frameId,'kind':'lab_frame','cost':1000,'createdAt':now};
    rows['deda_lab_owned_frames/$original/frames/$frameId']={'publicId':original,
      'frameId':frameId,'receiptId':'${original}_$frameId','createdAt':now};
    rows['deda_native_account_cosmetics/$original']={...native,'ownedFrames':[...owned,frameId],'updatedAt':now};
    rows['$root/framePurchases/$frameId']={'format':1,'uid':uid,'originalId':original,'frameId':frameId,
      'cost':1000,'payment':{'earnedDiamonds':earned,'giftedDiamonds':gifted,'managerDiamonds':manager},
      'progressVersion':progressVersion,'eventKey':earned>0?key:null,'createdMs':createdMs};
    rows['$root/inventorySources/current']=inventory;
    rows['$root/inventory/current']=inventory;
    rows['$root/inventoryHistory/$revision']=inventory;
    rows['$root/wallet/current']={...walletRow,'progressVersion':progressVersion,'inventoryRevision':revision,
      'giftResidual':wallet.giftResidual-gifted,'managerPersonal':wallet.managerPersonal-manager};
    return rows;
  }
}

/// Exact synthetic campaign event identities, derived from the existing
/// reconcile-core eventKey. Not a new ledger or a real prize-code issuer.
class DedaStage04TierState {
  const DedaStage04TierState(this.reserved,this.claimed,{this.finalPoints});
  final Set<int> reserved, claimed;
  final int? finalPoints;
  // Fixed synthetic display reference, never a secret or real prize issuer.
  static String get syntheticPrizeCode => 'Q4'+key(25000,false).substring(0,14);
  String? codePart(int threshold) {
    final index=keys.keys.toList().indexOf(threshold);
    if(index<0 || !reserved.contains(threshold))return null;
    const starts=[0,3,6,9,12],ends=[3,6,9,12,16];
    return syntheticPrizeCode.substring(starts[index],ends[index]);
  }
  bool get prizeReady => reserved.length==5 && keys.keys.every(reserved.contains) &&
      claimed.length==4 && keys.keys.where((t)=>t!=25000).every(claimed.contains) &&
      finalPoints!=null && finalPoints!>=0;
  static int terminalPoints(Map<String,dynamic> marker,String uid,int version) {
    verifyMarker(marker,uid,25000,false,version);
    final b=marker['afterBalances'];
    if(b is! Map || b['points'] is! int || (b['points'] as int)<0 ||
        (b['points'] as int)>9007199254740990)throw const FormatException('point-tier-final-balance');
    return b['points'] as int;
  }
  static const keys = <int,(String,String?)>{
    5000: ('98b23cc67f5935396196b43e3d14a53df5f219d4500f604a7e441933b938c487', '82561d03bf50f6d1be2423cfd8a8ff7c4214ccbcf37beb094669cc7870cb6558'),
    10000: ('fbcac52e26c152299ad7a44db26ca4d84a834d009427500fe91c90072018d232', 'e1faec921eea72ebedb060eba865cb2e0d606a7ff286dc9ed0d14511205b4d35'),
    15000: ('982b842a04fb09bfc0783c4333464f5599afca103a36dc4f0a0fe70754a16f57', '094b51b881b8ca7060b28623da964af30c66f711c74159bf4175530611edb6b1'),
    20000: ('cd3b2ccc888e1a36fb7462f8267f3811a5363213edbd45db38dba84bf5728e9a', '2ae5367718616332d15dbca27a62ea3cce170044b5998a1b38b690d3c02b16fa'),
    25000: ('4741009ed027a9ad4ea139232be5c42841eea0ff1dbd5a7a3b96290dd664c579', null),
  };
  static String key(int threshold,bool claim) {
    final k=keys[threshold];
    if(k==null || (claim && k.$2==null)) throw const FormatException('point-tier-ineligible');
    return claim ? k.$2! : k.$1;
  }
  static Map<String,Object?> receipt(String uid,int threshold,bool claim) {
    key(threshold,claim);
    final reserveKey=key(threshold,false);
    return {'format':1,'accountKey':uid,'source':claim?'point-tier-return-v1':'point-reservation-v1',
      'sourceId':'stage04-synthetic-tier|$threshold'+(claim?'|$reserveKey':''),
      'kind':claim?'award':'spend','delta':{'points':claim?threshold+threshold~/100:-threshold,
        'coins':0,'xp':0,'earnedDiamonds':0}};
  }
  static void verifyMarker(Map<String,dynamic> marker,String uid,int threshold,bool claim,int version) {
    final k=key(threshold,claim),expected=receipt(uid,threshold,claim),r=marker['receipt'];
    if(marker['accountKey']!=uid || marker['format']!=1 || marker['eventKey']!=k ||
       marker['receiptId']!=k || marker['appliedVersion'] is! int ||
       (marker['appliedVersion'] as int)<2 || (marker['appliedVersion'] as int)>version ||
       r is! Map || r.length!=expected.length ||
       expected.keys.where((x)=>x!='delta').any((x)=>r[x]!=expected[x]) ||
       r['delta'] is! Map || (r['delta'] as Map).length!=4 ||
       (expected['delta'] as Map).keys.any((x)=>(r['delta'] as Map)[x]!=(expected['delta'] as Map)[x])) {
      throw const FormatException('point-tier-marker-invalid');
    }
  }
}

/// A view admitted only by the current lab session. The caller must use
/// requireCurrent at presentation and action boundaries, not retain an old
/// view across a session transition.
class DedaStage04ProfileRead {
  DedaStage04ProfileRead._(this._view, this._current);
  final DedaStage04ProfileView _view;
  final bool Function() _current;
  DedaStage04ProfileView requireCurrent() {
    if (!_current()) throw const DedaPrivateDataStale();
    return _view;
  }
}

/// 04/02: relationship presentation over the same protected account.
/// Both parties are Firebase UID keys; public identifiers are display data.
/// No directory discovery, notification, task award or relationship writer.
class DedaStage04FriendRow {
  const DedaStage04FriendRow._(this.ownerUid, this.pairKey, this.peerUid,
      this.peerPublicId, this.peerName, this.incoming, this.status, this.requestRevision);
  final String ownerUid, pairKey, peerUid, peerPublicId, peerName, status;
  final bool incoming;
  final int? requestRevision;
  String get notificationKey => '$pairKey:${requestRevision ?? "legacy"}';
}

/// Full account-scoped snapshot; do not replace missing fields with a
/// placeholder name, zero friends, or an identity inferred from an alias.
class DedaStage04FriendsView {
  DedaStage04FriendsView._(this.uid, this.originalId, this.revision, this.rows);
  final String uid, originalId;
  final int revision;
  final List<DedaStage04FriendRow> rows;
  List<DedaStage04FriendRow> get accepted =>
      List.unmodifiable(rows.where((r) => r.status == 'accepted'));
  List<DedaStage04FriendRow> get incomingRequests =>
      List.unmodifiable(rows.where((r) => r.status == 'pending' && r.incoming));
  List<DedaStage04FriendRow> get outgoingRequests =>
      List.unmodifiable(rows.where((r) => r.status == 'pending' && !r.incoming));

  /// A rendered row is not a permission. Require the current accepted
  /// canonical relationship and its display key before reading a preview.
  DedaStage04FriendRow requireAcceptedPeer(String pairKey, String peerPublicId) {
    final matches=accepted.where((r)=>r.pairKey==pairKey &&
        r.peerPublicId==peerPublicId);
    if(matches.length!=1)throw StateError('friends-preview-not-accepted');
    return matches.single;
  }

  /// Recheck after directory I/O. No old relationship or public-ID takeover
  /// may authorize a preview, even when the displayed ID is unchanged.
  void verifyPreview(DedaStage04FriendRow opening, String directoryUid,
      String directoryPublicId) {
    final current=requireAcceptedPeer(opening.pairKey,opening.peerPublicId);
    if(opening.ownerUid!=uid || opening.status!='accepted' ||
        opening.peerUid!=current.peerUid || directoryUid!=current.peerUid ||
        directoryPublicId!=current.peerPublicId) {
      throw StateError('friends-preview-owner-conflict');
    }
  }

  /// Prepare a command from the freshly verified account. The trusted
  /// worker must independently validate it; this never writes Firestore.
  Map<String,Object?> prepareAction(String action,String peerUid,String peerPublicId,
      {String? renderedEvent}) {
    if(!['send','accept','reject','remove'].contains(action) ||
        peerUid==uid || peerPublicId==originalId ||
        !RegExp(r'^[A-Za-z0-9_-]{6,128}$').hasMatch(peerUid) ||
        !RegExp(r'^@DEDA-[A-Z0-9]{6}$').hasMatch(peerPublicId))
      throw StateError('friends-action-invalid');
    final pair=[uid,peerUid]..sort();
    final pairKey=pair.join('__');
    final matches=rows.where((r)=>r.peerUid==peerUid || r.peerPublicId==peerPublicId).toList();
    if(matches.length>1 || (matches.isNotEmpty &&
        (matches.single.peerUid!=peerUid || matches.single.peerPublicId!=peerPublicId)))
      throw StateError('friends-action-peer-conflict');
    final row=matches.isEmpty?null:matches.single;
    if(action=='send') {
      if(row!=null && row.status!='rejected')throw StateError('friends-action-exists');
    } else {
      if(row==null || renderedEvent!=row.notificationKey)
        throw StateError('friends-action-stale-row');
      if(action=='remove' ? row.status!='accepted' : row.status!='pending' || !row.incoming)
        throw StateError('friends-action-not-authorized');
    }
    return Map<String,Object?>.unmodifiable({'format':1,'action':action,
      'peerUid':peerUid,'peerPublicId':peerPublicId,'pairKey':pairKey,
      'expectedRevision':revision,'requestRevision':row?.requestRevision});
  }

  static DedaStage04FriendsView fromProfile(DedaStage04ProfileView profile, {
    List<Map<String,dynamic>>? canonicalGraph,
  }) {
    // The existing profile projection already checks owner participation,
    // canonical pair, unique peer and status. Enforce the complete trusted
    // parseAccount relationship schema before exposing names and public IDs.
    final raw = canonicalGraph ?? (profile._source.account['friends'] as List);
    if (raw.length > 200) throw const FormatException('friends-source-limit');
    const fields = {'pairKey','members','requesterUid','recipientUid',
      'requesterPublicId','recipientPublicId','requesterName','recipientName','status'};
    bool member(Object? v) => v is String &&
        RegExp(r'^[A-Za-z0-9_-]{6,128}$').hasMatch(v);
    bool alias(Object? v) => v is String &&
        RegExp(r'^@DEDA-[A-Z0-9]{4,12}$').hasMatch(v);
    bool name(Object? v) => v is String && v.isNotEmpty && v.length <= 96 &&
        v.trim() == v && !RegExp(r'[<>\x00-\x1f]').hasMatch(v);
    final rows = <DedaStage04FriendRow>[];
    for (final value in raw) {
      if (value is! Map ||
          value.length != fields.length + (value.containsKey('requestRevision') ? 1 : 0) ||
          (value.containsKey('requestRevision') &&
            (value['requestRevision'] is! int || (value['requestRevision'] as int) < 1 ||
             (canonicalGraph == null && (value['requestRevision'] as int) > profile.accountRevision))) ||
          !fields.every(value.containsKey) ||
          !member(value['requesterUid']) || !member(value['recipientUid']) ||
          !alias(value['requesterPublicId']) || !alias(value['recipientPublicId']) ||
          !name(value['requesterName']) || !name(value['recipientName'])) {
        throw const FormatException('friends-source-incomplete');
      }
      final incoming = value['recipientUid'] == profile.uid;
      final ownId = value[incoming ? 'recipientPublicId' : 'requesterPublicId'];
      final peerId = value[incoming ? 'requesterPublicId' : 'recipientPublicId'] as String;
      if (ownId != profile.originalId || peerId == profile.originalId ||
          peerId == profile.activeId) {
        throw const FormatException('friends-public-id-owner-conflict');
      }
      rows.add(DedaStage04FriendRow._(profile.uid, value['pairKey'] as String,
          value[incoming ? 'requesterUid' : 'recipientUid'] as String, peerId,
          value[incoming ? 'requesterName' : 'recipientName'] as String,
          incoming, value['status'] as String, value['requestRevision'] as int?));
    }
    final publicIds = <String>{};
    if (rows.any((r) => !publicIds.add(r.peerPublicId))) {
      throw const FormatException('friends-ambiguous-peer-public-id');
    }
    rows.sort((a,b) {
      final nameOrder = a.peerName.compareTo(b.peerName);
      return nameOrder != 0 ? nameOrder : a.pairKey.compareTo(b.pairKey);
    });
    final view = DedaStage04FriendsView._(profile.uid, profile.originalId,
        profile.accountRevision, List.unmodifiable(rows));
    if (view.accepted.length != profile.acceptedFriends) {
      throw const FormatException('friends-count-inconsistent');
    }
    return view;
  }
}

/// Keep the existing session-generation guard for every presentation read.
/// A fresh action must still obtain a fresh trusted relationship revision.
class DedaStage04FriendsRead {
  DedaStage04FriendsRead._(this._profile, this._friends);
  final DedaStage04ProfileRead _profile;
  final DedaStage04FriendsView _friends;
  DedaStage04ProfileView requireProfile() => _profile.requireCurrent();
  DedaStage04FriendsView requireCurrent() {
    _profile.requireCurrent();
    return _friends;
  }
}

/// 04/03: reuse the protected account as the sole owner-score authority.
/// Ranking additionally requires an independently complete server score set.
class DedaStage04LeagueRead {
  DedaStage04LeagueRead._(this._profile);
  final DedaStage04ProfileRead _profile;
  DedaStage04ProfileView requireCurrent()=>_profile.requireCurrent();
  static String day(DateTime utc)=>DedaWeeklyCommunityOutbox.baghdadDay(utc);
  static String weekId(DateTime utc)=>day(DedaWeeklyLeagueClock.at(utc).weekStart);

  /// Check claimed task evidence and all stored weekly records, including
  /// omission and duplicate keys. Unclaimed or frozen tasks never count.
  static Map<String,Set<String>> verifiedWeeks(DedaStage04ProfileView p) {
    final tasks=p._source.account['tasks'] as List, leagues=p._source.account['league'] as List;
    if(tasks.length>20000 || leagues.length>520)throw const FormatException('league-source-limit');
    final taskKeys=<String>{}, expected=<String,Set<String>>{};
    for(final r in tasks){
      if(r is! Map || r.length!=5 || !['claimKey','dayId','taskId','completedMs','claimedMs'].every(r.containsKey) ||
          r['dayId'] is! String || !DedaWeeklyCommunityOutbox.tasks.contains(r['taskId']) ||
          r['claimKey']!=r['dayId'].toString()+'|'+r['taskId'].toString() || r['completedMs'] is! int ||
          (r['completedMs'] as int)<=0 || !taskKeys.add(r['claimKey'] as String))
        throw const FormatException('league-task-proof');
      final completed=DateTime.fromMillisecondsSinceEpoch(r['completedMs'] as int,isUtc:true);
      if(day(completed)!=r['dayId'])throw const FormatException('league-task-day');
      final claimed=r['claimedMs'];
      if(claimed==null)continue;
      if(claimed is! int || claimed<(r['completedMs'] as int))
        throw const FormatException('league-claim-proof');
      final stamp=DateTime.fromMillisecondsSinceEpoch(claimed,isUtc:true);
      if(day(stamp)!=r['dayId'])throw const FormatException('league-claim-day');
      if(DedaWeeklyLeagueClock.at(stamp).canAccumulate){
        final keys=expected.putIfAbsent(weekId(stamp),()=> <String>{});
        keys.add(r['claimKey'] as String);
        if(keys.length>56)throw const FormatException('league-claim-limit');
      }
    }
    final actual=<String,Set<String>>{};
    for(final r in leagues){
      if(r is! Map || r.length!=4 || !['weekId','claimedKeys','completedTasks','weeklyXp'].every(r.containsKey) ||
          r['weekId'] is! String || r['claimedKeys'] is! List ||
          !(r['claimedKeys'] as List).every((v)=>v is String))
        throw const FormatException('league-week-proof');
      final id=r['weekId'] as String, values=(r['claimedKeys'] as List).cast<String>();
      final set=values.toSet();
      final date=DateTime.tryParse(id+'T03:00:00Z');
      if(date==null || !DedaWeeklyLeagueClock.at(date).canAccumulate || weekId(date)!=id ||
          DedaWeeklyLeagueClock.at(date).weekStart!=date || actual.containsKey(id) ||
          set.length!=values.length || set.length>56 ||
          r['completedTasks']!=set.length || r['weeklyXp']!=set.length*20 ||
          (expected[id]?.length??0)!=set.length ||
          !(expected[id]??<String>{}).containsAll(set))
        throw const FormatException('league-week-proof');
      actual[id]=Set.unmodifiable(set);
    }
    if(expected.keys.any((k)=>!actual.containsKey(k)))
      throw const FormatException('league-omitted-claims');
    return Map.unmodifiable(actual);
  }

  /// Match the original Hadaya receipt to the one protected weekly UID receipt.
  /// A display ID, score, cached card or planned amount is never claim proof.
  static Map<String,dynamic> verifyWeeklyGift(
      DedaStage04ProfileView profile, String giftId, Map<String,dynamic> gift) {
    final matching=<Map>[];
    for(final raw in profile.diamondGiftRecords){
      if(raw is! Map)throw const FormatException('league-gift-protected-row');
      if(raw['sourceType']!='weekly_league')continue;
      final week=raw['weekId'];
      if(week is! String || !RegExp(r'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$').hasMatch(week) ||
          raw['uid']!=profile.uid || raw['giftId']!='deda-weekly-$week-${profile.uid}'){
        throw const FormatException('league-gift-protected-owner');
      }
      if(giftId=='deda-weekly-$week-${profile.originalId.substring(1)}')matching.add(raw);
    }
    if(matching.length!=1)throw StateError('league-gift-proof-missing-or-duplicate');
    final r=matching.single, created=gift['createdAt'], claimed=gift['claimedAt'];
    if(gift['giftId']!=giftId || gift['sourceType']!='weekly_league' ||
        gift['adminUid']!='deda-weekly-league-system' ||
        gift['targetPublicId']!=profile.originalId || r['amount'] is! int ||
        (r['amount'] as int)<=0 || (r['amount'] as int)>1000000 ||
        gift['amount']!=r['amount'] || gift['status']!=r['status'] ||
        created is! Timestamp || created.millisecondsSinceEpoch!=r['createdMs'] ||
        (r['status']=='pending' ? claimed!=null || r['receivedMs']!=null :
          r['status']!='received' || claimed is! Timestamp ||
          claimed.millisecondsSinceEpoch!=r['receivedMs'] ||
          claimed.millisecondsSinceEpoch<created.millisecondsSinceEpoch)){
      throw StateError('league-gift-original-receipt-conflict');
    }
    return Map<String,dynamic>.unmodifiable(gift);
  }

  static void verifyWeeklyGiftSet(DedaStage04ProfileView profile,
      Map<String, Map<String, dynamic>> gifts, {String? week}) {
    final expected = <String>{};
    for (final raw in profile.diamondGiftRecords) {
      if (raw is! Map) throw const FormatException('gift-protected-row');
      if (raw['sourceType'] != 'weekly_league') continue;
      final recordWeek = raw['weekId'];
      if (recordWeek is! String) throw const FormatException('league-gift-protected-week');
      if (week == null || week == recordWeek) {
        expected.add('deda-weekly-$recordWeek-${profile.originalId.substring(1)}');
      }
    }
    if (expected.length != gifts.length || !expected.containsAll(gifts.keys)) {
      throw StateError('league-gift-original-receipts-incomplete');
    }
    for (final gift in gifts.entries) {
      verifyWeeklyGift(profile, gift.key, gift.value);
    }
  }

  Set<String> claims(String id)=>verifiedWeeks(requireCurrent())[id]??const <String>{};

  void verifyOwnerScore(String week,Map<String,dynamic>? score){
    validateOwnerScore(requireCurrent(),week,score);
  }
  static void validateOwnerScore(DedaStage04ProfileView p,String week,Map<String,dynamic>? score){
    final keys=verifiedWeeks(p)[week]??const <String>{};
    if(score==null){
      if(keys.isNotEmpty)throw StateError('league-owner-score-missing');
      return;
    }
    final raw=score['claimedKeys'];
    if(score['publicId']!=p.originalId || score['weekId']!=week ||
        raw is! List || !raw.every((v)=>v is String) ||
        raw.length!=keys.length || raw.toSet().length!=keys.length ||
        !keys.containsAll(raw.cast<String>()) ||
        score['completedTasks']!=keys.length || score['weeklyXp']!=keys.length*20)
      throw StateError('league-owner-score-conflict');
  }
  /// A complete server fixture must match every score document, not merely
  /// the viewer. No unproven empty set, omitted competitor or stale score.
  static Map<String,Map<String,dynamic>> verifyRankingProof(
      DedaStage04ProfileView p,String week,Map<String,dynamic>? proof,
      Map<String,Map<String,dynamic>> scores) {
    if(proof==null || proof.length!=7 || proof['format']!=1 ||
        proof['synthetic']!=true || proof['complete']!=true ||
        proof['ownerUid']!=p.uid || proof['weekId']!=week ||
        // A friendship-only revision does not invalidate a server-owned
        // ranking whose identity and exact protected claims still match.
        proof['accountRevision'] is! int || (proof['accountRevision'] as int)<1 ||
        (proof['accountRevision'] as int)>p.accountRevision || proof['rows'] is! List ||
        (proof['rows'] as List).length!=scores.length || scores.length>2)
      throw StateError('league-fixture-completeness');
    final result=<String,Map<String,dynamic>>{};
    final start=DateTime.tryParse(week+'T03:00:00Z');
    if(start==null || weekId(start)!=week ||
        DedaWeeklyLeagueClock.at(start).weekStart!=start)
      throw StateError('league-fixture-week');
    for(final raw in proof['rows'] as List){
      if(raw is! Map || raw.length!=6 || !['publicId','ownerUid','activeId','displayName','claimedKeys','reachedMs'].every(raw.containsKey))
        throw StateError('league-fixture-row');
      final id=raw['publicId'], owner=raw['ownerUid'], active=raw['activeId'];
      if(id is! String || result.containsKey(id) ||
          !(id==p.originalId && owner==p.uid && active==p.activeId && raw['displayName']==p.displayName ||
            id=='@DEDA-QA5678' && owner=='synthetic-peer-001' && active==id) ||
          raw['displayName'] is! String || raw['claimedKeys'] is! List ||
          raw['reachedMs'] is! int)
        throw StateError('league-fixture-identity');
      final reached=DateTime.fromMillisecondsSinceEpoch(raw['reachedMs'] as int,isUtc:true);
      final keys=raw['claimedKeys'] as List;
      if(keys.isEmpty || keys.length>56 || keys.toSet().length!=keys.length ||
          weekId(reached)!=week || !DedaWeeklyLeagueClock.at(reached).canAccumulate ||
          !keys.every((k){
            if(k is! String)return false;
            final parts=k.split('|');
            if(parts.length!=2 || !DedaWeeklyCommunityOutbox.tasks.contains(parts[1]))return false;
            final d=DateTime.tryParse(parts[0]+'T09:00:00Z');
            return d!=null && day(d)==parts[0] && weekId(d)==week;
          }))throw StateError('league-fixture-receipts');
      final s=scores[id], sk=s?['claimedKeys'], at=s?['updatedAt'];
      if(s==null || s['weekId']!=week || s['publicId']!=id ||
          s['displayName']!=raw['displayName'] || sk is! List ||
          sk.length!=keys.length || sk.toSet().length!=keys.length ||
          !keys.toSet().containsAll(sk) || s['completedTasks']!=keys.length ||
          s['weeklyXp']!=keys.length*20 || at is! Timestamp ||
          at.millisecondsSinceEpoch!=raw['reachedMs'])
        throw StateError('league-fixture-score-conflict');
      result[id]=Map<String,dynamic>.unmodifiable(Map<String,dynamic>.from(raw));
    }
    validateOwnerScore(p,week,scores[p.originalId]);
    final ownerKeys=verifiedWeeks(p)[week]??const <String>{};
    if(ownerKeys.isNotEmpty){
      final times=(p._source.account['tasks'] as List)
          .where((r)=>ownerKeys.contains((r as Map)['claimKey']))
          .map((r)=>(r as Map)['claimedMs'] as int).toList()..sort();
      if(times.length!=ownerKeys.length ||
          result[p.originalId]?['reachedMs']!=times.last)
        throw StateError('league-fixture-owner-reached-conflict');
    }
    return Map.unmodifiable(result);
  }

  /// Administrative formatting over the SAME protected complete proof.
  /// Reject any row the legacy formatter would silently omit.
  static List<DedaAdminLeagueRow> projectAdminRanking(DedaStage04ProfileView profile,
      String week,Map<String,dynamic>? proof,Map<String,Map<String,dynamic>> scores) {
    verifyRankingProof(profile,week,proof,scores);
    final rows=DedaAdminLeagueProjection.fromRecords(scores.entries);
    if(rows.length!=scores.length) {
      throw StateError('admin-league-projection-would-omit-score');
    }
    return rows;
  }

  void verifyUnchanged(DedaStage04LeagueRead fresh){
    final a=requireCurrent(),b=fresh.requireCurrent();
    if(a.uid!=b.uid || a.accountRevision!=b.accountRevision ||
        a.originalId!=b.originalId || a.activeId!=b.activeId ||
        a.displayName!=b.displayName)throw const DedaPrivateDataConflict();
  }
}

/// The restored private revision used to open the existing profile editor.
/// A selection never confers an entitlement. The base is held for CAS.
class DedaStage04AppearanceRead {
  DedaStage04AppearanceRead._(this._profile, this._revision, this.selection);
  final DedaStage04ProfileRead _profile;
  final DedaPrivateDataRevision _revision;
  final DedaStage04Appearance? selection;
  int get privateVersion => _revision.version;
  String? get freeCardChoice {
    requireCurrent();
    final fields = _revision.payload!.fields;
    return fields.containsKey(DedaStage04FreeCardChoice.key)
        ? DedaStage04FreeCardChoice.decode(fields[DedaStage04FreeCardChoice.key]) : null;
  }
  DedaStage04ProfileView requireCurrent() => _profile.requireCurrent();
}

/// Original PlaceInfo-shaped private records; no local phone fallback.
/// Keep untouched serialized records byte-for-byte; identity is supplied
/// by the existing DedaPlacesStore.placeId at the original UI boundary.
class DedaStage04PlaceData {
  DedaStage04PlaceData._(this.revision, this.favorites, this.recent);
  final DedaPrivateDataRevision revision;
  final List<String> favorites, recent;

  static Map<String,dynamic> decodeRecord(String raw) {
    final row=jsonDecode(raw);
    if (row is! Map<String,dynamic>) throw const FormatException('profile-place-record');
    const fields={'name','type','lat','lon','address','phone','website','openingHours',
      'isDedaRegistered','isAvailableNow'};
    bool coordinate(Object? v,num min,num max) => v is num && v.isFinite && v>=min && v<=max;
    if (!row.keys.every(fields.contains) || row['name'] is! String ||
        (row['name'] as String).trim().isEmpty || row['type'] is! String ||
        (row['type'] as String).trim().isEmpty ||
        !coordinate(row['lat'],-90,90) || !coordinate(row['lon'],-180,180) ||
        ['address','phone','website','openingHours'].any((k)=>row[k]!=null && row[k] is! String) ||
        ['isDedaRegistered','isAvailableNow'].any((k)=>row.containsKey(k) && row[k] is! bool)) {
      throw const FormatException('profile-place-record');
    }
    return row;
  }

  static DedaStage04PlaceData fromRevision(DedaPrivateDataRevision revision,
      String Function(String) keyOf) {
    revision.validate();
    final fields=revision.payload?.fields;
    if (fields==null) throw StateError('profile-places-source-held');
    List<String> records(String key,int limit) {
      final raw=fields[key];
      if (raw is! List || raw.length>limit || !raw.every((v)=>v is String)) {
        throw const FormatException('profile-places-source-held');
      }
      final seen=<String>{}, rows=raw.cast<String>();
      for(final row in rows){
        decodeRecord(row);
        if(!seen.add(keyOf(row))) throw const FormatException('profile-place-duplicate');
      }
      return List<String>.unmodifiable(rows);
    }
    return DedaStage04PlaceData._(revision,records('favorites',100),records('recent',30));
  }

  /// Only a place already present in the opened account list can be edited.
  /// Explicit removal never toggles an absent favorite back on.
  DedaPrivateDataPayload prepare(String raw, {required String Function(String) keyOf,
      bool? favorite, bool recordRecent=false}) {
    if(favorite==null && !recordRecent) throw const FormatException('profile-place-no-action');
    decodeRecord(raw);
    if(!favorites.contains(raw) && !recent.contains(raw)) {
      throw const FormatException('profile-place-not-in-opening');
    }
    final id=keyOf(raw), f=List<String>.of(favorites), r=List<String>.of(recent);
    final wasFavorite=f.any((v)=>keyOf(v)==id);
    if(favorite==false && wasFavorite) f.removeWhere((v)=>keyOf(v)==id);
    if(favorite==true && !wasFavorite) {
      f.insert(0,raw);
      if(f.length>100) throw StateError('profile-favorites-limit');
    }
    if(recordRecent){
      r.removeWhere((v)=>keyOf(v)==id);
      r.insert(0,raw);
      if(r.length>30) r.removeRange(30,r.length);
    }
    return DedaPrivateDataPayload({...revision.payload!.fields,'favorites':f,'recent':r},
      uidScoped:true);
  }
}

/// Map-originated destinations are new user selections, unlike the profile
/// editor which can only modify an item in its verified opening snapshot.
/// Both use exactly the same private revision and preserve unrelated fields.
class DedaStage04MapPrivateData {
  const DedaStage04MapPrivateData(this.payload, this.favorite);
  final DedaPrivateDataPayload payload;
  final bool favorite;

  static DedaPrivateDataPayload field(DedaPrivateDataRevision revision,
      String key,String? value) {
    if (!DedaPrivateDataPayload.uidMapPrivateKeys.contains(key)) {
      throw const FormatException('map-private-field');
    }
    final fields = {..._fields(revision)};
    if (value == null) { fields.remove(key); } else { fields[key] = value; }
    return DedaPrivateDataPayload(fields,uidScoped:true);
  }

  static double tripMeters(String? raw,String dayId) {
    if (raw == null) return 0;
    final row = jsonDecode(raw);
    if (row is! Map || row.length != 2 || row['dayId'] is! String ||
        !RegExp(r'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$').hasMatch(row['dayId'] as String) ||
        row['meters'] is! num || !(row['meters'] as num).isFinite ||
        (row['meters'] as num) < 0 || (row['meters'] as num) > 1000) {
      throw const FormatException('map-trip-progress');
    }
    final day = DateTime.tryParse('${row['dayId']}T00:00:00Z');
    if (day == null || !day.toIso8601String().startsWith('${row['dayId']}T')) {
      throw const FormatException('map-trip-day');
    }
    return row['dayId'] == dayId ? (row['meters'] as num).toDouble() : 0;
  }

  static Map<String,Object?> _fields(DedaPrivateDataRevision revision) {
    revision.validate();
    if (revision.version == 0) return <String,Object?>{
      'favorites':<String>[], 'recent':<String>[], 'personalPlaces':'[]',
    };
    return revision.payload!.fields;
  }

  static List<String> records(DedaPrivateDataRevision revision, String field) {
    if (!{'favorites','recent'}.contains(field)) {
      throw const FormatException('map-list-field');
    }
    final fields = _fields(revision), raw = fields[field];
    // Only an explicitly absent server revision initializes a fresh list.
    if (revision.version == 0) return const <String>[];
    if (raw is! List || !raw.every((v) => v is String) ||
        raw.length > (field == 'favorites' ? 100 : 30)) {
      throw const FormatException('map-list-source');
    }
    final ids = <String>{};
    for (final item in raw) {
      final row = DedaStage04PlaceData.decodeRecord(item as String);
      final id = '${row['name']}|${(row['lat'] as num).toStringAsFixed(5)}|'
          '${(row['lon'] as num).toStringAsFixed(5)}';
      if (!ids.add(id)) throw const FormatException('map-list-duplicate');
    }
    return List<String>.unmodifiable(raw.cast<String>());
  }

  static DedaStage04MapPrivateData place(DedaPrivateDataRevision revision,
      String raw, {required String Function(String) keyOf,
      bool toggleFavorite = false, bool? favorite}) {
    DedaStage04PlaceData.decodeRecord(raw);
    final fields = _fields(revision);
    final favorites = List<String>.of(records(revision,'favorites'));
    final recent = List<String>.of(records(revision,'recent'));
    final id = keyOf(raw);
    final present = favorites.any((item) => keyOf(item) == id);
    if (toggleFavorite || favorite != null) {
      final desired = favorite ?? !present;
      if (!desired) {
        favorites.removeWhere((item) => keyOf(item) == id);
      } else if (!present) {
        favorites.insert(0,raw);
        if (favorites.length > 100) favorites.removeLast();
      }
    } else {
      recent.removeWhere((item) => keyOf(item) == id);
      recent.insert(0,raw);
      if (recent.length > 30) recent.removeLast();
    }
    return DedaStage04MapPrivateData(DedaPrivateDataPayload({
      ...fields, 'favorites':favorites, 'recent':recent,
    },uidScoped:true), favorite ?? (toggleFavorite ? !present : present));
  }

  static String personal(DedaPrivateDataRevision revision) {
    final fields = _fields(revision);
    if (revision.version == 0) return '[]';
    final raw = fields['personalPlaces'];
    if (raw is! String) throw const FormatException('map-personal-source');
    validatePersonal(raw);
    return raw;
  }

  static void validatePersonal(String raw) {
    final rows = jsonDecode(raw);
    if (rows is! List) throw const FormatException('map-personal-source');
    final ids = <String>{};
    for (final row in rows) {
      bool coordinate(Object? v,num min,num max) =>
        v is num && v.isFinite && v >= min && v <= max;
      if (row is! Map || row.length != 5 ||
          !{'id','name','note','latitude','longitude'}.every(row.containsKey) ||
          row['id'] is! String || (row['id'] as String).isEmpty ||
          !ids.add(row['id'] as String) || row['name'] is! String ||
          (row['name'] as String).trim().isEmpty || row['note'] is! String ||
          !coordinate(row['latitude'],-90,90) ||
          !coordinate(row['longitude'],-180,180)) {
        throw const FormatException('map-personal-record');
      }
    }
  }
}

class DedaStage04PlacesRead {
  DedaStage04PlacesRead._(this._profile,this._data);
  final DedaStage04ProfileRead _profile;
  final DedaStage04PlaceData _data;
  DedaStage04PlaceData requireCurrent() {
    _profile.requireCurrent();
    return _data;
  }
}

/// 04/06 adapter over the existing account task records and progress balance.
/// No device journal, inferred balance, or new reward issuer.
class DedaStage04TasksView {
  DedaStage04TasksView._(this.state);
  final Map<String,dynamic> state;
  static DedaStage04TasksView fromProfile(DedaStage04ProfileView p,
      {required String dayId, Map<String,dynamic>? login,Map<String,dynamic>? dailyAwards,Map<String,dynamic>? historicalAwards}) {
    DedaStage04LeagueRead.verifiedWeeks(p);
    final completions=<String,dynamic>{},awards=<String,dynamic>{};
    for(final raw in p._source.account['tasks'] as List){
      final row=raw as Map, key=row['claimKey'] as String;
      final task=row['taskId'] as String,day=row['dayId'] as String;
      final completed=DateTime.fromMillisecondsSinceEpoch(row['completedMs'] as int,isUtc:true).toIso8601String();
      completions[key]={'taskId':task,'cycleId':day,'event':'protected_task','completedAt':completed};
      final claimed=row['claimedMs'];
      if(claimed!=null){
        final id='task|$key';
        awards[id]={'id':id,'points':5,'type':'task','event':'protected_task',
          'cycleId':day,'taskId':task,
          'createdAt':DateTime.fromMillisecondsSinceEpoch(claimed as int,isUtc:true).toIso8601String()};
      }
    }
    if(login!=null){
      if(login.length!=5 || login['uid']!=p.uid || login['dayId']!=dayId ||
          login['claimedMs'] is! int || (login['claimedMs'] as int)<=0 ||
          DedaStage04LeagueRead.day(DateTime.fromMillisecondsSinceEpoch(login['claimedMs'] as int,isUtc:true))!=dayId ||
          login['eventKey'] is! String || !RegExp(r'^[a-f0-9]{64}$').hasMatch(login['eventKey'] as String) ||
          login['progressVersion'] is! int || (login['progressVersion'] as int)<1 ||
          (login['progressVersion'] as int)>p.progressRevision) {
        throw const FormatException('daily-login-proof');
      }
      final id='daily_login|$dayId';
      awards[id]={'id':id,'points':10,'type':'daily_login','event':'daily_login_claimed',
        'cycleId':dayId,'dayId':dayId,
        'createdAt':DateTime.fromMillisecondsSinceEpoch(login['claimedMs'] as int,isUtc:true).toIso8601String()};
    }
    if(historicalAwards!=null){
      final rows=historicalAwards['rows'];
      if(historicalAwards.length!=3 || historicalAwards['format']!=1 || historicalAwards['uid']!=p.uid ||
          rows is! List || rows.length>600)throw const FormatException('task-award-history-proof');
      final seen=<String>{};
      for(final row in rows){
        if(row is! Map || row.length!=6 || row['sourceId'] is! String || !seen.add(row['sourceId'] as String) ||
            row['eventKey'] is! String || !RegExp(r'^[a-f0-9]{64}$').hasMatch(row['eventKey'] as String) ||
            row['createdMs'] is! int || row['progressVersion'] is! int || (row['progressVersion'] as int)<1 ||
            (row['progressVersion'] as int)>p.progressRevision)throw const FormatException('task-history-row');
        final parts=(row['sourceId'] as String).split('|');
        if(parts.length!=3 || parts[1]!=DedaStage04LeagueRead.day(DateTime.fromMillisecondsSinceEpoch(row['createdMs'] as int,isUtc:true)))throw const FormatException('task-history-day');
        if(parts[1]==dayId){
          final currentRows=dailyAwards?['awards'];
          final currentRow=currentRows is Map?currentRows[row['sourceId']]:null;
          if(currentRow is! Map || !['eventKey','createdMs','points','diamonds','progressVersion'].every((key)=>currentRow[key]==row[key]))throw const FormatException('task-history-current-conflict');
          continue;
        }
        if(parts[0]=='diamond_ad'){
          if(row['points']!=0 || row['diamonds']!=3)throw const FormatException('task-history-diamonds');
          continue;
        }
        if(!['traffic_answer','rewarded_ad'].contains(parts[0]) || row['points']!=5 || row['diamonds']!=0 ||
            (parts[0]=='rewarded_ad'&&!DedaWeeklyCommunityOutbox.tasks.contains(parts[2])))throw const FormatException('task-history-award');
        final id=row['sourceId'] as String;
        awards[id]={'id':id,'points':5,'type':parts[0],'event':'protected_task','cycleId':parts[1],
          if(parts[0]=='rewarded_ad')'taskId':parts[2],if(parts[0]=='traffic_answer')'dedupeId':parts[2],
          'createdAt':DateTime.fromMillisecondsSinceEpoch(row['createdMs'] as int,isUtc:true).toIso8601String()};
      }
    }
    var diamondViews=0;
    if(dailyAwards!=null){
      final rows=dailyAwards['awards'];
      if(dailyAwards.length!=5 || dailyAwards['format']!=1 || dailyAwards['uid']!=p.uid || dailyAwards['dayId']!=dayId ||
          rows is! Map || rows.length>18 || dailyAwards['diamondViews'] is! int ||
          (dailyAwards['diamondViews'] as int)<0 || (dailyAwards['diamondViews'] as int)>5)throw const FormatException('daily-awards-proof');
      if(rows.isNotEmpty&&(historicalAwards==null || !rows.keys.every((id)=>(historicalAwards['rows'] as List).any((row)=>row is Map&&row['sourceId']==id))))throw const FormatException('task-award-history-missing');
      diamondViews=dailyAwards['diamondViews'] as int;
      var diamonds=0,answers=0;
      for(final entry in rows.entries){
        final id=entry.key,r=entry.value;
        if(id is! String || r is! Map || r.length!=5 || r['eventKey'] is! String ||
            !RegExp(r'^[a-f0-9]{64}$').hasMatch(r['eventKey'] as String) || r['createdMs'] is! int ||
            DedaStage04LeagueRead.day(DateTime.fromMillisecondsSinceEpoch(r['createdMs'] as int,isUtc:true))!=dayId ||
            r['progressVersion'] is! int || (r['progressVersion'] as int)<1 ||
            (r['progressVersion'] as int)>p.progressRevision)throw const FormatException('daily-award-row');
        final parts=id.split('|');
        if(parts.length!=3 || parts[1]!=dayId)throw const FormatException('daily-award-key');
        if(parts[0]=='diamond_ad'){
          if(r['points']!=0 || r['diamonds']!=3 || !RegExp(r'^diamond_[a-z0-9]{1,64}$').hasMatch(parts[2]))throw const FormatException('diamond-award-proof');
          diamonds++;continue;
        }
        if(r['points']!=5 || r['diamonds']!=0 ||
            !['traffic_answer','rewarded_ad'].contains(parts[0]) ||
            (parts[0]=='rewarded_ad'&&!DedaWeeklyCommunityOutbox.tasks.contains(parts[2])))throw const FormatException('task-extra-proof');
        if(parts[0]=='traffic_answer')answers++;
        awards[id]={'id':id,'points':5,'type':parts[0],'event':'protected_task',
          'cycleId':dayId,if(parts[0]=='rewarded_ad')'taskId':parts[2],if(parts[0]=='traffic_answer')'dedupeId':parts[2],
          'createdAt':DateTime.fromMillisecondsSinceEpoch(r['createdMs'] as int,isUtc:true).toIso8601String()};
      }
      if(answers>5 || diamonds!=diamondViews)throw const FormatException('daily-awards-limit');
    }
    final ledger=awards.values.toList()..sort((a,b)=>(a['createdAt'] as String).compareTo(b['createdAt'] as String));
    return DedaStage04TasksView._({'version':1,'completions':completions,'awards':awards,
      'ledger':ledger,'protectedTotal':p.taskPoints,'diamondViews':diamondViews,'earnedDiamonds':p.earnedDiamonds});
  }
}

/// Lab only, default off. No legacy account/phone/ID routing, no wallet,
/// rewards, role, ownership or authoritative score writes from this class.
/// Existing DedaPrivateDataSync provides revision and journal coordination.
class DedaStage03LabStorage implements DedaPrivateDataIo {
  DedaStage03LabStorage._([this._ordinaryJournal]);
  final DedaAuthSnapshot? _ordinaryJournal;

  /// Same journal implementation and document paths, bound to one immutable
  /// verified Google session. Static fixture paths are never rebound.
  static Future<DedaStage03GoogleJournal> openGoogleJournal(
    DedaAuthSnapshot session,
  ) async {
    await readGoogleHome(session);
    DedaAuthRuntime.checkSnapshot(session);
    return DedaStage03GoogleJournal._(session, DedaStage03LabStorage._(session));
  }
  static const enabled = bool.fromEnvironment('DEDA_STAGE03_LAB_STORAGE');
  static const uid = DedaStage02LabSingleUid.approvedUid;
  static final _io = DedaStage03LabStorage._();
  static final _sync = DedaPrivateDataSync.uidScoped(_io);

  static bool _matches() {
    try {
      return enabled && DedaStage02LabSingleUid.inspect(expectedUid: uid) == uid;
    } catch (_) { return false; }
  }
  static bool Function() _intent() {
    if (!_matches()) throw StateError('stage03-lab-identity-required');
    final snapshot = DedaAuthRuntime.capture();
    return () {
      try {
        return _matches() && snapshot != null &&
            snapshot.matches(DedaAuthRuntime.capture()!);
      } catch (_) { return false; }
    };
  }

  static Future<DedaPrivateDataResult> backup(DedaPrivateDataPayload payload) =>
      _sync.backup(account: uid, original: uid, payload: payload, isCurrent: _intent());
  static Future<DedaPrivateDataResult> restore() =>
      _sync.restore(account: uid, original: uid, isCurrent: _intent());

  // 04/11 uses the same UID journal and revision protocol as settings/maps.
  static const supportLabMode = bool.fromEnvironment('DEDA_STAGE04_SUPPORT_LAB');
  static bool Function() captureSupportIntent() {
    DedaSectionOperationContext.checkCurrent();
    if (!supportLabMode) throw StateError('support-lab-disabled');
    final current=_intent();
    return () {
      try { DedaSectionOperationContext.checkCurrent(); return current(); }
      catch (_) { return false; }
    };
  }
  static Future<User> supportUser() async {
    final current=captureSupportIntent();
    if (!current()) throw const DedaPrivateDataStale();
    final user=FirebaseAuth.instance.currentUser;
    if (user==null || user.uid!=uid) throw const DedaPrivateDataStale();
    return user;
  }
  static Future<DedaPrivateDataRevision> readSupportDraft({bool reload=false}) async {
    final current=captureSupportIntent();
    final result=await _sync.restore(account:uid,original:uid,
      isCurrent:current,discardPending:reload);
    if (!current()) throw const DedaPrivateDataStale();
    if (result.status!=DedaPrivateDataStatus.saved && result.status!=DedaPrivateDataStatus.absent) {
      throw StateError('support-draft-unconfirmed');
    }
    result.revision.validate();
    return result.revision;
  }
  static Future<DedaPrivateDataRevision> saveSupportDraft(
      DedaPrivateDataRevision opening,String? raw,bool Function() openingCurrent) async {
    final current=captureSupportIntent();
    bool valid()=>current() && openingCurrent();
    if (!valid()) throw const DedaPrivateDataStale();
    final result=await _sync.backup(account:uid,original:uid,
      payload:DedaPrivateDataPayload({...?opening.payload?.fields,'contactDraft':raw},uidScoped:true),
      expectedBase:opening,isCurrent:valid);
    if (!valid()) throw const DedaPrivateDataStale();
    if (result.status!=DedaPrivateDataStatus.saved) throw const DedaPrivateDataConflict();
    return result.revision;
  }

  static const settingsLabMode = bool.fromEnvironment('DEDA_STAGE04_SETTINGS_LAB');
  static bool Function() captureSettingsIntent() {
    DedaSectionOperationContext.checkCurrent();
    if (!settingsLabMode) throw StateError('settings-lab-disabled');
    final current=_intent();
    return () {
      try { DedaSectionOperationContext.checkCurrent(); return current(); }
      catch (_) { return false; }
    };
  }
  static Future<DedaPrivateDataRevision> readSettings({bool reload=false}) async {
    final current=captureSettingsIntent();
    final result=await _sync.restore(account:uid,original:uid,
      isCurrent:current,discardPending:reload);
    if(!current()) throw const DedaPrivateDataStale();
    if(result.status!=DedaPrivateDataStatus.saved && result.status!=DedaPrivateDataStatus.absent) {
      throw StateError('settings-source-unconfirmed');
    }
    DedaStage04SettingsData.read(result.revision);
    return result.revision;
  }
  static Future<DedaPrivateDataRevision> saveSetting(DedaPrivateDataRevision opening,
      String key,Object? value,bool Function() openingCurrent) async {
    final current=captureSettingsIntent();
    bool valid()=>current() && openingCurrent();
    if(!valid()) throw const DedaPrivateDataStale();
    final result=await _sync.backup(account:uid,original:uid,
      payload:DedaStage04SettingsData.change(opening,key,value),
      expectedBase:opening,isCurrent:valid);
    if(!valid()) throw const DedaPrivateDataStale();
    if(result.status!=DedaPrivateDataStatus.saved) throw const DedaPrivateDataConflict();
    return result.revision;
  }

  // 04/07 shares the existing UID journal and compare-and-set protocol.
  static const mapLabMode = bool.fromEnvironment('DEDA_STAGE04_MAP_LAB');
  static bool Function() captureMapIntent() {
    DedaSectionOperationContext.checkCurrent();
    if (!mapLabMode) throw StateError('map-lab-disabled');
    // Map events must never fall back to the phone's old reward engine.
    if (!tasksLabMode) throw StateError('map-requires-central-task-engine');
    final current = _intent();
    return () {
      try { DedaSectionOperationContext.checkCurrent(); return current(); }
      catch (_) { return false; }
    };
  }

  static Future<DedaPrivateDataRevision> _mapRevision(bool Function() current) async {
    if (!current()) throw const DedaPrivateDataStale();
    final result = await restore();
    if (!current()) throw const DedaPrivateDataStale();
    if (result.status != DedaPrivateDataStatus.saved &&
        result.status != DedaPrivateDataStatus.absent) {
      throw StateError('map-private-source-unconfirmed');
    }
    result.revision.validate();
    return result.revision;
  }

  static Future<List<String>> readMapPlaces(String field) async {
    final current = captureMapIntent();
    final revision = await _mapRevision(current);
    return DedaStage04MapPrivateData.records(revision, field);
  }

  static Future<bool> changeMapPlace(String raw,
      {required String Function(String) keyOf, bool toggleFavorite = false,
      bool? favorite}) {
    final current = captureMapIntent();
    final operation = _mapFieldLane.then((_) async {
      final revision = await _mapRevision(current);
      final change = DedaStage04MapPrivateData.place(revision, raw,
        keyOf: keyOf, toggleFavorite: toggleFavorite, favorite: favorite);
      final result = await _sync.backup(account: uid, original: uid,
        payload: change.payload, expectedBase: revision, isCurrent: current);
      if (!current()) throw const DedaPrivateDataStale();
      if (result.status != DedaPrivateDataStatus.saved) throw const DedaPrivateDataConflict();
      return change.favorite;
    });
    _mapFieldLane = operation.then<void>((_) {},onError:(Object _, StackTrace __) {});
    return operation;
  }

  static Future<String> readMapPersonalPlaces() async {
    final current = captureMapIntent();
    final revision = await _mapRevision(current);
    return DedaStage04MapPrivateData.personal(revision);
  }

  static Future<DedaPrivateDataRevision> readMapPrivateSnapshot() =>
      _mapRevision(captureMapIntent());

  /// Explicit reload after an unconfirmed edit: retain its local archive and
  /// adopt the server revision. Ordinary reads never discard pending edits.
  static Future<void> reloadMapPrivateData() async {
    final current = captureMapIntent();
    final result = await _sync.restore(account:uid,original:uid,
      isCurrent:current,discardPending:true);
    if (!current()) throw const DedaPrivateDataStale();
    if (result.status != DedaPrivateDataStatus.saved && result.status != DedaPrivateDataStatus.absent) {
      throw StateError('map-reload-unconfirmed');
    }
  }

  static Future<DedaPrivateDataRevision> saveMapPersonalPlaces(
      DedaPrivateDataRevision opening, String raw,
      bool Function() openingStillCurrent) async {
    final current = captureMapIntent();
    bool valid() => current() && openingStillCurrent();
    if (!valid()) throw const DedaPrivateDataStale();
    DedaStage04MapPrivateData.personal(opening);
    DedaStage04MapPrivateData.validatePersonal(raw);
    final payload = DedaPrivateDataPayload({
      ...DedaStage04MapPrivateData._fields(opening), 'personalPlaces':raw,
    },uidScoped:true);
    final result = await _sync.backup(account: uid,original: uid,
      payload:payload,expectedBase:opening,isCurrent:valid);
    if (!valid()) throw const DedaPrivateDataStale();
    if (result.status != DedaPrivateDataStatus.saved) {
      throw const DedaPrivateDataConflict();
    }
    return result.revision;
  }

  static Future<void> _mapFieldLane = Future<void>.value();
  static void _mapField(String key) {
    if (!DedaPrivateDataPayload.uidMapPrivateKeys.contains(key)) {
      throw const FormatException('map-private-field');
    }
  }
  static Future<String?> readMapPrivateField(String key) async {
    _mapField(key);
    final revision = await _mapRevision(captureMapIntent());
    final value = revision.payload?.fields[key];
    if (value != null && value is! String) throw const FormatException('map-private-field-value');
    return value as String?;
  }

  static Future<bool> writeMapPrivateField(String key, String? value) {
    _mapField(key);
    final current = captureMapIntent();
    final result = _mapFieldLane.then((_) async {
      final opening = await _mapRevision(current);
      final saved = await _sync.backup(account:uid,original:uid,
        payload:DedaStage04MapPrivateData.field(opening,key,value),
        expectedBase:opening,isCurrent:current);
      if (!current()) throw const DedaPrivateDataStale();
      if (saved.status != DedaPrivateDataStatus.saved) throw const DedaPrivateDataConflict();
      return true;
    });
    _mapFieldLane = result.then<void>((_) {},onError:(Object _, StackTrace __) {});
    return result;
  }

  static Future<double> readMapTripProgress() async {
    final raw = await readMapPrivateField('map:tripProgress');
    return DedaStage04MapPrivateData.tripMeters(raw,
      DedaStage04LeagueRead.day(DateTime.now().toUtc()));
  }

  static Future<void> writeMapTripProgress(double meters) async {
    if (!meters.isFinite || meters < 0 || meters > 1000) {
      throw const FormatException('map-trip-meters');
    }
    await writeMapPrivateField('map:tripProgress',jsonEncode({
      'dayId':DedaStage04LeagueRead.day(DateTime.now().toUtc()),'meters':meters,
    }));
  }

  /// Server transaction reads all protected views under the same UID.
  /// No write, no partial or cached fallback if a source is unavailable.
  static Future<DedaStage03ProtectedSnapshot> readProtected() async {
    final current = _intent();
    void check() {
      if (!current()) throw const DedaPrivateDataStale();
      _io._check(uid, uid);
    }
    await _io.verifyOwner(uid, uid, check);
    check();
    return _readHomeProjection(Firebase.app(), uid, check);
  }

  /// Isolated opt-in. Read the same existing Home projection for a verified
  /// ordinary Google identity; do not provision it or grant write authority.
  static Future<DedaStage03ProtectedSnapshot> readGoogleHome(
    DedaAuthSnapshot session,
  ) => _withGoogleHomeUid(session, (app, selected, check) =>
    _readHomeProjection(app, selected, check, google: true));

  /// Read settings from the original UID document; no cache fallback or write.
  static Future<DedaPrivateDataRevision> readGoogleHomeSettings(
    DedaAuthSnapshot session,
  ) => _withGoogleHomeUid(session, (app, selected, check) async {
    final db = FirebaseFirestore.instanceFor(app: app);
    final row = await db.doc('deda_lab_uid_private/$selected')
        .get(const GetOptions(source: Source.server))
        .timeout(const Duration(seconds: 15));
    check();
    final result = _decodeRevisionForUid(row, selected);
    DedaStage04SettingsData.read(result);
    return result;
  });

  static Future<T> _withGoogleHomeUid<T>(
    DedaAuthSnapshot session,
    Future<T> Function(FirebaseApp, String, void Function()) read,
  ) async {
    const enabled = bool.fromEnvironment(
      'DEDA_LAB_GOOGLE_HOME_PROJECTION', defaultValue: false,
    );
    final demo = ordinaryDebugControls;
    if (!enabled && !demo) throw StateError('ordinary-google-home-not-enabled');
    final app = Firebase.app();
    if (!demo) DedaStage02LabSingleUid.requireLab(app);
    final auth = FirebaseAuth.instanceFor(app: app);
    final user = auth.currentUser;
    final selected = session.uid;
    if (selected == null || selected == uid || user == null ||
        user.uid != selected || user.isAnonymous) {
      throw const DedaPrivateDataStale();
    }
    void check() {
      DedaAuthRuntime.checkSnapshot(session);
      if (auth.currentUser?.uid != selected) throw const DedaPrivateDataStale();
    }
    check();
    final token = await user.getIdTokenResult(true)
        .timeout(const Duration(seconds: 15));
    check();
    if (token.signInProvider != 'google.com') {
      throw StateError('verified-google-provider-required');
    }
    final result = await read(app, selected, check);
    check();
    return result;
  }

  static Future<DedaStage03ProtectedSnapshot> _readHomeProjection(
    FirebaseApp app, String selected, void Function() check, {bool google = false}
  ) async {
    final db = FirebaseFirestore.instanceFor(app: app);
    final base = db.doc('deda_lab_uid_authority/$selected');
    final result = await db.runTransaction<DedaStage03ProtectedSnapshot>((tx) async {
      check();
      String? originalId;
      if (google) {
        final original = await tx.get(db.doc('deda_google_original_ids/$selected'));
        check();
        final value = original.data()?['publicId'];
        if (!original.exists || original.metadata.isFromCache ||
            original.metadata.hasPendingWrites || value is! String ||
            !RegExp(r'^@DEDA-[A-HJ-NP-Z2-9]{6}$').hasMatch(value)) {
          throw StateError('verified-original-id-required');
        }
        originalId = value;
      }
      final p = await tx.get(base);
      check();
      final i = await tx.get(base.collection('inventory').doc('current'));
      check();
      final a = await tx.get(base.collection('account').doc('current'));
      check();
      for (final row in [p,i,a]) {
        if (!row.exists || row.metadata.isFromCache || row.metadata.hasPendingWrites) {
          throw StateError('protected-server-source-required');
        }
      }
      if (google) {
        return DedaStage03ProtectedSnapshot._decodeForUid(
          selected, originalId, p.data(), i.data(), a.data(),
        );
      }
      return DedaStage03ProtectedSnapshot.decode(expectedUid: selected,
          progress: p.data(), inventory: i.data(), account: a.data());
    }, timeout: const Duration(seconds: 15));
    check();
    return result;
  }

  static const tasksLabMode=bool.fromEnvironment('DEDA_STAGE04_TASKS_LAB');
  static String tasksAccountKey()=>tasksLabMode && _matches()?uid:'';

  static Stream<Map<String, Map<String, dynamic>>>
      watchPublishedTaskDocuments() async* {
    final current = _intent();
    if (tasksAccountKey() != uid) throw const DedaPrivateDataStale();
    final day = DedaStage04LeagueRead.day(DateTime.now().toUtc());
    final collection = FirebaseFirestore.instanceFor(app: Firebase.app())
        .collection('deda_daily_published_task_slots');
    await for (final snapshot in collection
        .where('effectiveDay', isEqualTo: day)
        .snapshots(includeMetadataChanges: true)) {
      if (!current() || day != DedaStage04LeagueRead.day(DateTime.now().toUtc())) {
        throw const DedaPrivateDataStale();
      }
      if (snapshot.metadata.isFromCache || snapshot.metadata.hasPendingWrites) {
        yield const {};
        continue;
      }
      yield {for (final document in snapshot.docs) document.id: document.data()};
    }
  }

  static const taskActionsCandidateEnabled=bool.fromEnvironment('DEDA_STAGE04_TASK_ACTIONS_CANDIDATE');
  static const taskAdsCandidateEnabled=bool.fromEnvironment('DEDA_STAGE04_TASK_ADS_CANDIDATE');

  static String newTaskDiamondAdTarget(){
    if(!tasksLabMode||!taskAdsCandidateEnabled)throw StateError('ad-proof-activation-held');
    _intent();final random=Random.secure();
    return 'diamond_'+List.generate(16,(_)=>random.nextInt(256).toRadixString(16).padLeft(2,'0')).join();
  }

  static String taskAdCommandReference(String action,String target){
    if(!tasksLabMode||!taskActionsCandidateEnabled||!taskAdsCandidateEnabled||
      !['ad_task','ad_diamonds'].contains(action)||!RegExp(r'^[a-z0-9_]{1,96}$').hasMatch(target))throw StateError('ad-proof-activation-held');
    _intent();
    return '${DedaStage04LeagueRead.day(DateTime.now().toUtc())}__${action}__$target';
  }

  /// Submit intent only. The existing protected ledger is never client-written.
  /// An immutable response and fresh server balance are required for success.
  static Future<Map<String,dynamic>> performTaskCommand(String action,String target,
      {int? choice,List<String>? selection}) async {
    if(!tasksLabMode || !taskActionsCandidateEnabled ||
        !['complete','claim','login','quiz_open','answer','ad_task','ad_diamonds'].contains(action) ||
        !RegExp(r'^[a-z0-9_]{1,96}$').hasMatch(target))throw StateError('task-candidate-held');
    if(action.startsWith('ad_')&&!taskAdsCandidateEnabled)throw StateError('ad-proof-activation-held');
    final current=_intent(),day=DedaStage04LeagueRead.day(DateTime.now().toUtc());
    final id='${day}__${action}__$target';
    void check(){
      if(!current() || day!=DedaStage04LeagueRead.day(DateTime.now().toUtc()))throw const DedaPrivateDataStale();
      _io._check(uid,uid);
    }
    await _io.verifyOwner(uid,uid,check);check();
    final db=FirebaseFirestore.instanceFor(app:Firebase.app()),root='deda_lab_uid_authority/$uid';
    final request=db.doc('$root/taskCommands/$id'),response=db.doc('$root/taskResponses/$id');
    final existed=await db.runTransaction<bool>((tx) async {
      check();final old=await tx.get(request);check();
      if(old.metadata.isFromCache || old.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
      if(old.exists){
        final data=old.data();
        if(data?['uid']!=uid || data?['dayId']!=day || data?['action']!=action || data?['target']!=target ||
          (action=='answer'&&data?['choice']!=choice))throw StateError('task-request-already-locked');
        return true;
      }
      tx.set(request,{'format':1,'uid':uid,'dayId':day,'action':action,'target':target,
        'choice':choice,'selection':selection,'createdAt':FieldValue.serverTimestamp()});
      return false;
    },timeout:const Duration(seconds:12));
    check();
    final answer=await response.snapshots(includeMetadataChanges:true)
      .where((row)=>row.exists&&!row.metadata.isFromCache&&!row.metadata.hasPendingWrites)
      .map((row)=>row.data()!).timeout(const Duration(seconds:12)).first;
    check();
    if(answer['format']!=1 || answer['uid']!=uid || answer['commandId']!=id || answer['dayId']!=day ||
        answer['action']!=action || answer['target']!=target || answer['accepted']!=true ||
        answer['awarded'] is! bool || answer['completedNow'] is! bool || answer['pointsDelta'] is! int ||
        (answer['pointsDelta'] as int)<0 || (answer['pointsDelta'] as int)>10 ||
        answer['progressVersion'] is! int || answer['questionIds'] is! List || answer['viewsToday'] is! int ||
        (answer['viewsToday'] as int)<0 || (answer['viewsToday'] as int)>5)throw const FormatException('task-response-proof');
    final fresh=await readProtected();check();
    final profile=DedaStage04ProfileView.fromProtected(fresh);
    if((answer['progressVersion'] as int)>profile.progressRevision)throw const DedaPrivateDataConflict();
    return {...answer,'pointsAwarded':!existed&&answer['awarded']==true,
      'pointsDelta':existed?0:answer['pointsDelta'],'completedNow':!existed&&answer['completedNow']==true,
      'totalPoints':profile.taskPoints,'earnedDiamonds':profile.earnedDiamonds,
      'coins':profile.coins,'xp':profile.xp};
  }

  static Future<List<String>> readQuizSeen() async {
    final current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();}
    await _io.verifyOwner(uid,uid,check);check();
    final row=await FirebaseFirestore.instanceFor(app:Firebase.app()).doc('deda_lab_uid_authority/$uid/quizCycles/current')
      .get(const GetOptions(source:Source.server)).timeout(const Duration(seconds:12));
    check();if(row.metadata.isFromCache||row.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
    if(!row.exists)return <String>[];
    final data=row.data()!,seen=data['seen'];
    if(data.length!=2 || data['uid']!=uid || seen is! List || seen.length>20 ||
      !seen.every((q)=>q is String&&RegExp(r'^[a-z0-9_]{1,96}$').hasMatch(q)) || seen.toSet().length!=seen.length)throw const FormatException('quiz-seen-proof');
    return seen.cast<String>();
  }

  static Future<Map<String,dynamic>?> readDailyQuiz() async {
    if(!tasksLabMode)throw StateError('tasks-lab-disabled');
    final current=_intent(),day=DedaStage04LeagueRead.day(DateTime.now().toUtc());
    void check(){if(!current() || day!=DedaStage04LeagueRead.day(DateTime.now().toUtc()))throw const DedaPrivateDataStale();}
    await _io.verifyOwner(uid,uid,check);check();
    final row=await FirebaseFirestore.instanceFor(app:Firebase.app()).doc('deda_lab_uid_authority/$uid/dailyQuiz/$day')
      .get(const GetOptions(source:Source.server)).timeout(const Duration(seconds:12));
    check();if(row.metadata.isFromCache||row.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
    if(!row.exists)return null;
    final data=row.data()!,ids=data['questionIds'],answers=data['answers'],correct=data['correctIds'];
    if(data.length!=6 || data['format']!=1 || data['uid']!=uid || data['dayId']!=day || ids is! List || ids.length!=5 ||
        !ids.every((q)=>q is String && RegExp(r'^[a-z0-9_]{1,96}$').hasMatch(q)) ||
        ids.map((q)=>(q as String).replaceFirst(RegExp(r'_v[2-5]$'),'')).toSet().length!=5 ||
        answers is! Map || answers.length>5 || !answers.entries.every((e)=>ids.contains(e.key)&&e.value is int&&e.value>=0&&e.value<=3) ||
        correct is! List || correct.toSet().length!=correct.length || !correct.every(answers.containsKey))throw const FormatException('quiz-protected-proof');
    return data;
  }

  static Future<Map<String,dynamic>> openDailyQuiz(List<String> ids) async {
    await performTaskCommand('quiz_open','quiz',selection:ids);
    final quiz=await readDailyQuiz();
    if(quiz==null)throw StateError('quiz-not-confirmed');return quiz;
  }

  /// Source notifications only; every emission re-reads one atomic snapshot.
  /// Cancelling the page cancels all three subscriptions. No polling or writes.
  static Stream<Map<String,dynamic>> watchTaskState(String accountKey) {
    final bool Function() current;
    try {
      current=_intent();
      if(!tasksLabMode || accountKey!=tasksAccountKey())throw StateError('tasks-lab-owner-required');
    } catch(error,trace) {return Stream<Map<String,dynamic>>.error(error,trace);}
    final dayId=DedaStage04LeagueRead.day(DateTime.now().toUtc());
    final subscriptions=<StreamSubscription<dynamic>>[];
    late StreamController<void> signals;
    signals=StreamController<void>(onListen:(){
      final db=FirebaseFirestore.instanceFor(app:Firebase.app()),base='deda_lab_uid_authority/$uid';
      for(final path in [base,'$base/account/current','$base/dailyLogin/$dayId','$base/dailyAwards/$dayId']){
        subscriptions.add(db.doc(path).snapshots(includeMetadataChanges:true).listen((row){
          if(signals.isClosed)return;
          if(!current() || dayId!=DedaStage04LeagueRead.day(DateTime.now().toUtc())){
            signals.addError(const DedaPrivateDataStale());signals.close();return;
          }
          if(!row.metadata.isFromCache && !row.metadata.hasPendingWrites)signals.add(null);
        },onError:(Object error,StackTrace trace){
          if(!signals.isClosed)signals.addError(error,trace);
        }));
      }
    },onCancel:() async {for(final subscription in subscriptions){await subscription.cancel();}});
    return signals.stream.asyncMap((_) async {
      if(!current())throw const DedaPrivateDataStale();
      final result=await readTaskState(accountKey);
      if(!current())throw const DedaPrivateDataStale();
      return result;
    });
  }

  /// Same server transaction for balance, task/league history, login and UID.
  /// Missing authoritative account data fails; missing login means unclaimed.
  static Future<Map<String,dynamic>> readTaskState(String accountKey) async {
    if(!tasksLabMode || accountKey!=tasksAccountKey())throw StateError('tasks-lab-owner-required');
    final current=_intent(), dayId=DedaStage04LeagueRead.day(DateTime.now().toUtc());
    void check(){
      if(!current() || dayId!=DedaStage04LeagueRead.day(DateTime.now().toUtc()))throw const DedaPrivateDataStale();
      _io._check(uid,uid);
    }
    await _io.verifyOwner(uid,uid,check);check();
    final db=FirebaseFirestore.instanceFor(app:Firebase.app()),base=db.doc('deda_lab_uid_authority/$uid');
    final result=await db.runTransaction<Map<String,dynamic>>((tx) async {
      check();
      final progress=await tx.get(base),account=await tx.get(base.collection('account').doc('current')),
        inventory=await tx.get(base.collection('inventory').doc('current')),
        login=await tx.get(base.collection('dailyLogin').doc(dayId)),
        awards=await tx.get(base.collection('dailyAwards').doc(dayId)),
        history=await tx.get(base.collection('taskAwardHistory').doc('current'));
      check();
      for(final row in [progress,account,inventory,login,awards,history]){
        if(row.metadata.isFromCache || row.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
      }
      final profile=DedaStage04ProfileView.fromProtected(DedaStage03ProtectedSnapshot.decode(
        expectedUid:uid,progress:progress.data(),account:account.data(),inventory:inventory.data()));
      return DedaStage04TasksView.fromProfile(profile,dayId:dayId,login:login.data(),dailyAwards:awards.data(),historicalAwards:history.data()).state;
    },timeout:const Duration(seconds:15));
    check();return result;
  }

  /// Stage 04/01 read binding, using the one existing session and storage
  /// transaction. No new collection, notifier, write or implicit login.
  static Future<DedaStage04ProfileRead> readProfile() async {
    if(_ordinarySections){
      final session=DedaAuthRuntime.capture();
      if(session==null || session.uid==null) throw const DedaPrivateDataStale();
      bool current(){
        try {
          DedaSectionOperationContext.checkCurrent();
          DedaAuthRuntime.checkSnapshot(session);
          return _ordinarySections && FirebaseAuth.instance.currentUser?.uid==session.uid;
        } catch (_) { return false; }
      }
      final source=await readGoogleHome(session);
      if(!current()) throw const DedaPrivateDataStale();
      return DedaStage04ProfileRead._(DedaStage04ProfileView.fromProtected(source),current);
    }
    final current = _intent();
    final protected = await readProtected();
    if (!current()) throw const DedaPrivateDataStale();
    final view = DedaStage04ProfileView.fromProtected(protected);
    if (!current()) throw const DedaPrivateDataStale();
    return DedaStage04ProfileRead._(view, current);
  }


  /// 04/02 reads the exact existing account projection. No separate
  /// collection, public-ID login, listener that leaks an old UID, or write.
  static Future<DedaStage04FriendsRead> readFriends() async {
    final profile = await readProfile();
    final opening=profile.requireCurrent();
    if(ordinarySparkFriendControls){
      final db=FirebaseFirestore.instanceFor(app:Firebase.app());
      final graph=await db.collection('deda_friendships')
        .where('members',arrayContains:opening.uid).get(const GetOptions(source:Source.server));
      profile.requireCurrent();
      if(graph.metadata.isFromCache || graph.metadata.hasPendingWrites || graph.docs.length>200){
        throw const DedaPrivateDataConflict();
      }
      final data=<Map<String,dynamic>>[];
      for(final row in graph.docs){
        final value=row.data();
        final stamp=value['requestRevision'];
        if(value['pairKey']!=row.id || stamp is! int || stamp<1)throw const DedaPrivateDataConflict();
        if(value['status']!='removed')data.add(value);
      }
      final friends=DedaStage04FriendsView.fromProfile(opening, canonicalGraph:data);
      profile.requireCurrent();
      return DedaStage04FriendsRead._(profile,friends);
    }
    final friends = DedaStage04FriendsView.fromProfile(opening);
    profile.requireCurrent();
    return DedaStage04FriendsRead._(profile, friends);
  }

  /// Exact one-owner synthetic candidate. No production or general client
  /// authority. The emulator-tested candidate rules are separately required.
  static const friendActionsCandidateEnabled =
      bool.fromEnvironment('DEDA_STAGE04_FRIEND_ACTIONS_CANDIDATE');

  static const _ordinaryButtonsQa = kDebugMode &&
      bool.fromEnvironment('DEDA_LOCAL_GOOGLE_SECTION_BUTTONS_QA');

  static bool get ordinaryDebugControls => _ordinaryButtonsQa && enabled &&
      DedaAuthRuntime.enabled && Firebase.apps.isNotEmpty &&
      Firebase.app().options.projectId=='demo-deda-same-home';

  // Explicitly opt-in and not enabled by the signed workflow. The default
  // build never contacts a new endpoint or relaxes the legacy fixture.
  static const _ordinarySignedButtonsQa =
      bool.fromEnvironment('DEDA_SIGNED_GOOGLE_SECTION_BUTTONS_QA');
  static const _ordinarySignedProject='deda-qa-uid-lab-20261108';
  static const _ordinarySignedCallable='dedaOrdinarySectionCommandV1';

  static bool get ordinarySignedControls => kReleaseMode && _ordinarySignedButtonsQa &&
      enabled && DedaAuthRuntime.enabled && Firebase.apps.isNotEmpty &&
      Firebase.app().options.projectId==_ordinarySignedProject;

  static const _ordinarySparkGiftQa=
      bool.fromEnvironment('DEDA_SIGNED_GOOGLE_SPARK_GIFT_QA');
  static bool get ordinarySparkGiftControls => kReleaseMode && _ordinarySparkGiftQa &&
      enabled && DedaAuthRuntime.enabled && Firebase.apps.isNotEmpty &&
      Firebase.app().options.projectId==_ordinarySignedProject;
  static const _ordinarySparkFriendQa=
      bool.fromEnvironment('DEDA_SIGNED_GOOGLE_SPARK_FRIEND_QA');
  static bool get ordinarySparkFriendControls => kReleaseMode && _ordinarySparkFriendQa &&
      enabled && DedaAuthRuntime.enabled && Firebase.apps.isNotEmpty &&
      Firebase.app().options.projectId==_ordinarySignedProject;
  static const ordinarySparkStoreRequested = kReleaseMode &&
      bool.fromEnvironment('DEDA_SIGNED_GOOGLE_SPARK_STORE_QA');
  static bool get ordinarySparkStoreControls => ordinarySparkStoreRequested &&
      enabled && DedaAuthRuntime.enabled && Firebase.apps.isNotEmpty &&
      Firebase.app().options.projectId==_ordinarySignedProject;
  static bool get _ordinarySections => ordinaryDebugControls || ordinarySignedControls ||
      ordinarySparkGiftControls || ordinarySparkFriendControls || ordinarySparkStoreControls;

  static Future<void>? _ordinarySignedAppCheck;
  static Future<void> _prepareOrdinarySignedAppCheck() async {
    await FirebaseAppCheck.instance.activate(androidProvider:AndroidProvider.playIntegrity);
    final token=await FirebaseAppCheck.instance.getToken();
    if(token==null || token.isEmpty)throw StateError('ordinary-signed-app-check-held');
  }

  /// The signed opt-in can never send a real token to the emulator or to
  /// a configurable URL. The SDK binds Auth and App Check to this same app.
  static Future<Map<String,dynamic>> _sendOrdinarySignedCommand(
      FirebaseApp app, Map<String,Object?> command, void Function() check) async {
    DedaStage02LabSingleUid.requireLab(app);
    if(!ordinarySignedControls)throw StateError('ordinary-signed-section-held');
    final pending=_ordinarySignedAppCheck ??= _prepareOrdinarySignedAppCheck();
    try { await pending; }
    catch (_) {
      if(identical(_ordinarySignedAppCheck,pending))_ordinarySignedAppCheck=null;
      rethrow;
    }
    check();
    final callable=FirebaseFunctions.instanceFor(app:app,region:'us-central1')
        .httpsCallable(_ordinarySignedCallable,
          options:HttpsCallableOptions(timeout:const Duration(seconds:18)));
    check();
    final ready=await callable.call(<String,Object?>{'type':'capabilities'});
    check();
    final capabilities=ready.data;
    if(!isDedaOrdinarySignedSectionReady(capabilities)){
      throw StateError('ordinary-signed-section-authority-not-ready');
    }
    final response=await callable.call(command);
    check();
    if(response.data is! Map)throw const DedaPrivateDataConflict();
    return Map<String,dynamic>.from(response.data as Map);
  }

  /// Debug-only transport to the local QA worker, never to a signed app.
  /// The Firebase token carries the actor; this client never supplies UID,
  /// price, award amount, or authority to the server.
  static Future<Map<String,dynamic>?> _ordinaryButtonCommand(
    Map<String,Object?> command, {String? originalId}
  ) async {
    if(!ordinaryDebugControls && !ordinarySignedControls) return null;
    final app=Firebase.app();
    final signed=ordinarySignedControls;
    if(signed) {
      DedaStage02LabSingleUid.requireLab(app);
    } else if(app.options.projectId!='demo-deda-same-home') {
      throw StateError('ordinary-google-command-project-held');
    }
    final auth=FirebaseAuth.instanceFor(app:app);
    final user=auth.currentUser, session=DedaAuthRuntime.capture();
    if(!DedaAuthRuntime.enabled || user==null || user.isAnonymous ||
        session?.uid!=user.uid) {
      throw const DedaPrivateDataStale();
    }
    void check(){
      DedaSectionOperationContext.checkCurrent();
      DedaAuthRuntime.checkSnapshot(session!);
      if(auth.currentUser?.uid!=user.uid) throw const DedaPrivateDataStale();
    }
    check();
    if(originalId!=null){
      final row=await FirebaseFirestore.instanceFor(app:app)
        .doc('deda_google_original_ids/${user.uid}')
        .get(const GetOptions(source:Source.server));
      check();
      if(row.metadata.isFromCache || row.metadata.hasPendingWrites ||
          row.data()?['publicId']!=originalId) throw const DedaPrivateDataStale();
    }
    if(signed)return _sendOrdinarySignedCommand(app,command,check);
    final token=await user.getIdToken();
    check();
    if(token==null || token.isEmpty) throw const DedaPrivateDataStale();
    final result=await sendDedaOrdinaryDebugCommand(token,command);
    check();
    return result;
  }

  static Future<String> _performOrdinarySparkFriend(String action,String peerUid,
      String peerPublicId,{String? renderedEvent,String? expectedPeerName}) async {
    final opening=await readProfile();
    final own=opening.requireCurrent();
    final pair=(<String>[own.uid,peerUid]..sort()).join('__');
    if(peerUid==own.uid || !RegExp(r'^[A-Za-z0-9_-]{6,128}$').hasMatch(peerUid) ||
        peerUid.contains('__') || !RegExp(r'^@DEDA-[A-HJ-NP-Z2-9]{6}$').hasMatch(peerPublicId)){
      throw const DedaPrivateDataConflict();
    }
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final ref=db.doc('deda_friendships/$pair');
    await db.runTransaction<void>((tx) async {
      final snapshot=await tx.get(ref);
      opening.requireCurrent();
      if(snapshot.metadata.isFromCache || snapshot.metadata.hasPendingWrites){
        throw const DedaPrivateDataConflict();
      }
      final row=snapshot.data();
      if(action=='send') {
        if(row!=null && !const {'removed','rejected'}.contains(row['status'])){
          throw const DedaPrivateDataConflict();
        }
        final revision=row?['requestRevision']??0;
        if(revision is! int || expectedPeerName==null)throw const DedaPrivateDataConflict();
        tx.set(ref,{'pairKey':pair,'members':[own.uid,peerUid],'requesterUid':own.uid,
          'recipientUid':peerUid,'requesterPublicId':own.originalId,'recipientPublicId':peerPublicId,
          'requesterName':own.displayName,'recipientName':expectedPeerName,'status':'pending',
          'requestRevision':revision+1});
      } else {
        if(row==null || renderedEvent!='$pair:${row['requestRevision']}' ||
            !const {'accept','reject','remove'}.contains(action)) throw const DedaPrivateDataConflict();
        tx.update(ref,{'status':action=='remove'?'removed':action=='accept'?'accepted':'rejected'});
      }
    },timeout:const Duration(seconds:15));
    opening.requireCurrent();
    return pair;
  }

  static Future<String> performFriendCandidate(String action,String peerUid,
      String peerPublicId,{String? renderedEvent,String? expectedPeerName}) async {
    if(ordinarySparkFriendControls){
      return _performOrdinarySparkFriend(action,peerUid,peerPublicId,
        renderedEvent:renderedEvent,expectedPeerName:expectedPeerName);
    }
    final event=renderedEvent?.split(':');
    final requestRevision=event?.length==2?int.tryParse(event!.last):null;
    final ordinary=await _ordinaryButtonCommand({
      'type':'friend','action':action,'peerUid':peerUid,'peerPublicId':peerPublicId,
      'requestRevision':requestRevision,
    });
    if(ordinary!=null){
      final pair=(<String>[DedaAuthRuntime.capture()!.uid!,peerUid]..sort()).join('__');
      final row=ordinary['relation'];
      if(action=='remove'?row!=null:row is! Map || row['pairKey']!=pair) {
        throw const DedaPrivateDataConflict();
      }
      return pair;
    }
    if(!friendActionsCandidateEnabled || peerUid!='synthetic-peer-001' ||
        peerPublicId!='@DEDA-QA5678')throw StateError('friends-lab-authority-held');
    final opening=await readFriends(), current=_intent();
    final view=opening.requireCurrent();
    final cmd=view.prepareAction(action,peerUid,peerPublicId,renderedEvent:renderedEvent);
    final pair=cmd['pairKey'] as String;
    void check(){
      if(!current())throw const DedaPrivateDataStale();
      opening.requireCurrent();_io._check(uid,uid);
    }
    await _io.verifyOwner(uid,uid,check);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final base=db.doc('deda_lab_uid_authority/$uid');
    final account=base.collection('account').doc('current');
    final graph=db.collection('deda_friendships').doc(pair);
    await db.runTransaction<void>((tx) async {
      check();
      final a=await tx.get(account),g=await tx.get(graph);
      final p=await tx.get(db.collection('deda_social_profiles').doc(peerPublicId));
      final r=await tx.get(db.collection('deda_share_ids').doc(peerPublicId));
      check();
      for(final s in [a,g,p,r]){
        if(s.metadata.isFromCache || s.metadata.hasPendingWrites)
          throw const DedaPrivateDataConflict();
      }
      final old=a.data(), peer=p.data(), route=r.data();
      if(old==null || old['revision']!=cmd['expectedRevision'] ||
          old['uid']!=uid || old['friends'] is! List ||
          (old['friends'] as List).length>1 || view.originalId!='@DEDA-QA1234' ||
          peer==null || peer['ownerUid']!=peerUid || peer['publicId']!=peerPublicId ||
          peer['displayName'] is! String ||
          (expectedPeerName!=null && peer['displayName']!=expectedPeerName) ||
          route==null || route['ownerUid']!=peerUid ||
          route['publicId']!=peerPublicId || route['kind']!='personal' || route['active']!=true)
        throw const DedaPrivateDataConflict();
      final rows=old['friends'] as List;
      final previous=rows.isEmpty?null:Map<String,dynamic>.from(rows.single as Map);
      if(previous!=null && previous['pairKey']!=pair)
        throw const DedaPrivateDataConflict();
      // Rules repeat full equality to the graph and immutable history.
      if(g.exists!=(previous!=null) || previous?['requestRevision']!=cmd['requestRevision'])
        throw const DedaPrivateDataConflict();
      final revision=view.revision+1;
      Map<String,dynamic>? nextRow;
      if(action=='send'){
        nextRow={'pairKey':pair,'members':[uid,peerUid],'requesterUid':uid,
          'recipientUid':peerUid,'requesterPublicId':view.originalId,
          'recipientPublicId':peerPublicId,'requesterName':opening.requireProfile().displayName,
          'recipientName':peer['displayName'],'status':'pending','requestRevision':revision};
      }else if(action!='remove'){
        nextRow={...previous!,'status':action=='accept'?'accepted':'rejected'};
      }
      final next={...old,'revision':revision,'friends':nextRow==null?[]:[nextRow]};
      check();
      tx.set(account,next);
      tx.set(base.collection('accountSources').doc('current'),next);
      tx.set(base.collection('accountHistory').doc('$revision'),next);
      if(nextRow==null){tx.delete(graph);}else{tx.set(graph,nextRow);}
    },timeout:const Duration(seconds:15));
    check();
    final fresh=await readFriends();check();
    if(fresh.requireCurrent().revision<=view.revision)throw const DedaPrivateDataConflict();
    return pair;
  }

  static const leagueLabMode=bool.fromEnvironment('DEDA_STAGE04_LEAGUE_LAB');
  static String leagueAccountKey()=>leagueLabMode && _matches()?uid:'';

  static Future<DedaStage04LeagueRead> readLeague() async {
    if(!leagueLabMode)throw StateError('league-lab-disabled');
    final p=await readProfile();
    DedaStage04LeagueRead.verifiedWeeks(p.requireCurrent());
    return DedaStage04LeagueRead._(p);
  }

  static const giftsLabMode = bool.fromEnvironment('DEDA_STAGE04_GIFTS_LAB');
  static const giftsInboxLabMode = giftsLabMode || leagueLabMode;
  static const giftsClaimCandidateEnabled =
      bool.fromEnvironment('DEDA_STAGE04_GIFTS_CLAIM_CANDIDATE');
  static const adminGiftWalletLabMode = DedaStage02LabSingleUid.adminLabMode;

  // Original Stage71/74 contracts, enabled only with the existing lab gates.
  static bool get identifierGiftLabReady => giftsLabMode &&
      giftsClaimCandidateEnabled && actionsCandidateEnabled && _matches();

  static void _writeIdentifierGiftInventory(Transaction tx,FirebaseFirestore db,
      DedaStage04ProfileView p,Map<String,dynamic> row) {
    final root=db.doc('deda_lab_uid_authority/${p.uid}');
    final rev=p.inventoryRevision+1;
    final next=<String,dynamic>{...p._source.inventory,'revision':rev,
      'idGifts':[...p.identifierGiftRecords.where((r)=>
        (r as Map)['identifier']!=row['identifier']),row]};
    tx.update(root.collection('inventory').doc('current'),next);
    tx.update(root.collection('inventorySources').doc('current'),next);
    tx.set(root.collection('inventoryHistory').doc('$rev'),next);
  }

  static Future<void> issueIdentifierGiftCandidate(FirebaseFirestore db,
      String id,String color,String recipient) async {
    if (!identifierGiftLabReady || !adminGiftWalletLabMode ||
        db.app.name!=DedaStage02LabSingleUid.adminAppName ||
        !RegExp(r'^@DEDA-[A-Z0-9]{4,12}$').hasMatch(id) ||
        !const {'gold','diamond','royal','pink'}.contains(color)) {
      throw StateError('identifier-gift-issue-held');
    }
    final opening=await openGiftsInbox(recipient);
    final catalog=db.collection('deda_stage71_admin_catalog').doc(id);
    final registry=db.collection('deda_stage71_granted_registry').doc(id);
    await db.runTransaction<void>((tx) async {
      final p=await readGiftInventoryInTransaction(tx,db,opening);
      final c=await tx.get(catalog),g=await tx.get(registry);
      final row=c.data();
      if (p.originalId!=recipient || id==recipient || row==null ||
          row['identifier']!=id || row['group']!='001' || row['status']!='available' ||
          g.exists || p.verifiedIdentifierGifts.containsKey(id)) {
        throw StateError('identifier-gift-issue-conflict');
      }
      final now=Timestamp.fromMillisecondsSinceEpoch(DateTime.now().millisecondsSinceEpoch);
      final grant=<String,dynamic>{'identifier':id,'recipientOriginalId':recipient,
        'group':'001','baseColor':color,'kind':'gifted','grantedByUid':p.uid,'grantedAt':now};
      opening.requireCurrent();
      tx.update(catalog,{'status':'gifted','baseColor':color,
        'recipientOriginalId':recipient,'grantedAt':now});
      tx.set(registry,grant);
      _writeIdentifierGiftInventory(tx,db,p,{'identifier':id,'grant':{
        'uid':p.uid,'identifier':id,'group':'001','baseColor':color,
        'kind':'gifted','grantedMs':now.millisecondsSinceEpoch},'acceptance':null});
    });
    opening.requireCurrent();
    final fresh=(await openGiftsInbox(recipient)).requireCurrent();
    final grant=fresh.verifiedIdentifierGifts[id]?['grant'] as Map?;
    if(grant==null || grant['baseColor']!=color) {
      throw StateError('identifier-gift-issue-readback');
    }
  }

  static Future<void> receiveIdentifierGiftCandidate(
      String original,String id,String group,String color) async {
    if(!identifierGiftLabReady)throw StateError('identifier-gift-claim-held');
    final opening=await openGiftsInbox(original);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final registry=db.collection('deda_stage71_granted_registry').doc(id);
    final receipt=db.collection('deda_stage74_id_gift_receipts').doc(id);
    await db.runTransaction<void>((tx) async {
      final p=await readGiftInventoryInTransaction(tx,db,opening);
      final proof=p.verifiedIdentifierGifts[id];
      final grant=proof?['grant'] as Map?;
      final g=(await tx.get(registry)).data(),r=await tx.get(receipt);
      if (grant==null || g==null || grant['group']!=group ||
          grant['baseColor']!=color || g['identifier']!=id ||
          g['recipientOriginalId']!=original || g['group']!=group ||
          g['baseColor']!=color || g['kind']!='gifted' ||
          (g['grantedAt'] as Timestamp?)?.millisecondsSinceEpoch!=grant['grantedMs']) {
        throw StateError('identifier-gift-receipt-proof');
      }
      if(r.exists) {
        final a=proof?['acceptance'] as Map?,data=r.data();
        if(a==null || data?['identifier']!=id || data?['originalId']!=original ||
            data?['group']!=group ||
            (data?['receivedAt'] as Timestamp?)?.millisecondsSinceEpoch!=a['receivedMs']) {
          throw StateError('identifier-gift-receipt-conflict');
        }
        return;
      }
      if(proof?['acceptance']!=null)throw StateError('identifier-gift-receipt-missing');
      final now=Timestamp.fromMillisecondsSinceEpoch(DateTime.now().millisecondsSinceEpoch);
      opening.requireCurrent();
      tx.set(receipt,{'identifier':id,'originalId':original,'group':group,'receivedAt':now});
      _writeIdentifierGiftInventory(tx,db,p,{'identifier':id,'grant':grant,
        'acceptance':{'uid':p.uid,'identifier':id,'group':group,
          'receivedMs':now.millisecondsSinceEpoch}});
    });
    opening.requireCurrent();
    final fresh=(await openGiftsInbox(original)).requireCurrent();
    if(!fresh.acceptedGiftIds.contains(id))throw StateError('identifier-gift-receipt-readback');
  }


  /// Read the already provisioned administrative wallet for this UID.
  /// The candidate rules recheck the current role and its bound gateway.
  static Future<int> readAdminGiftWallet() async {
    if (!adminGiftWalletLabMode) throw StateError('admin-gift-wallet-lab-disabled');
    final opening = await readProfile();
    final uid = opening.requireCurrent().uid;
    final db = FirebaseFirestore.instanceFor(app: Firebase.app());
    final wallet = await db.collection('deda_admin_diamond_wallets').doc(uid)
        .get(const GetOptions(source: Source.server));
    opening.requireCurrent();
    return _adminGiftWalletBalance(wallet, uid);
  }

  static int _adminGiftWalletBalance(
      DocumentSnapshot<Map<String,dynamic>> wallet, String uid) {
    final data = wallet.data();
    final initial = data?['initialBalance'], balance = data?['balance'];
    if (wallet.metadata.isFromCache || wallet.metadata.hasPendingWrites ||
        data?['adminUid'] != uid || initial is! int ||
        (initial != 1000000 && initial != 100000000) ||
        balance is! int || balance < 0 || balance > initial) {
      throw StateError('admin-gift-wallet-server-proof-failed');
    }
    return balance;
  }

  static Map<String,dynamic> _adminGiftRow(Map<String,dynamic> gift, String uid) => {
    'giftId':gift['giftId'], 'uid':uid, 'sourceType':'admin', 'weekId':null,
    'amount':gift['amount'], 'status':gift['status'],
    'createdMs':(gift['createdAt'] as Timestamp).millisecondsSinceEpoch,
    'receivedMs':(gift['claimedAt'] as Timestamp?)?.millisecondsSinceEpoch,
  };

  static void _writeAdminGiftInventory(Transaction tx, FirebaseFirestore db,
      DedaStage04ProfileView profile, Map<String,dynamic> gift) {
    final root='deda_lab_uid_authority/${profile.uid}';
    final revision=profile.inventoryRevision+1;
    final row=_adminGiftRow(gift,profile.uid);
    if (gift['sourceType']=='weekly_league') {
      final match=RegExp(r'^deda-weekly-(20[0-9]{2}-[0-9]{2}-[0-9]{2})-DEDA-QA1234$')
          .firstMatch(gift['giftId'] as String);
      if (match==null) throw StateError('weekly-gift-key');
      final week=match.group(1)!;
      row['giftId']='deda-weekly-$week-${profile.uid}';
      row['sourceType']='weekly_league';
      row['weekId']=week;
    }
    final next=<String,dynamic>{
      ...profile._source.inventory, 'revision':revision,
      'diamondGifts':[
        ...profile.diamondGiftRecords.where((existing) =>
            (existing as Map)['giftId']!=row['giftId']),
        row,
      ],
    };
    tx.update(db.doc('$root/inventory/current'),next);
    tx.update(db.doc('$root/inventorySources/current'),next);
    tx.set(db.doc('$root/inventoryHistory/$revision'),next);
  }

  /// One synthetic UID. The existing wallet, receipt, audit and inventory
  /// are committed together by the unpublished candidate rules.
  static Future<Map<String,dynamic>> issueAdminGift({
    required FirebaseFirestore db,
    required String giftId, required String targetPublicId, required String adminName,
    required int amount, required String reason,
  }) async {
    if (!adminGiftWalletLabMode || !giftsLabMode || !giftsClaimCandidateEnabled || amount<1 ||
        amount>1000000 || reason.isEmpty || reason.length>220 ||
        !RegExp(r'^[A-Za-z0-9]{20}$').hasMatch(giftId)) {
      throw StateError('admin-gift-issue-held');
    }
    final opening=await openGiftsInbox(targetPublicId);
    final profile=opening.requireCurrent();
    DedaStage02LabSingleUid.requireLab(Firebase.app());
    if (db.app.name!=DedaStage02LabSingleUid.adminAppName) {
      throw StateError('admin-gift-isolated-session-required');
    }
    final wallet=db.collection('deda_admin_diamond_wallets').doc(profile.uid);
    final ref=db.collection('deda_diamond_gifts').doc(giftId);
    final result=await db.runTransaction((tx) async {
      final current=await readGiftInventoryInTransaction(tx,db,opening);
      final existing=await tx.get(ref);
      final before=_adminGiftWalletBalance(await tx.get(wallet),profile.uid);
      if (existing.exists) {
        final prior=verifyAdminDiamondGift(current,giftId,existing.data()!);
        if (prior['adminUid']!=profile.uid || prior['amount']!=amount ||
            prior['reason']!=reason) throw StateError('admin-gift-request-conflict');
        return {...prior,'adminBalance':before};
      }
      if (before<amount) throw StateError('admin-gift-insufficient');
      final gift=<String,dynamic>{
        'giftId':ref.id, 'sourceType':'admin', 'adminUid':profile.uid,
        'adminName':adminName, 'senderLabel':'إدارة DEDA',
        'targetPublicId':targetPublicId, 'targetName':current.displayName,
        'amount':amount, 'reason':reason, 'status':'pending',
        'createdAt':Timestamp.fromMillisecondsSinceEpoch(DateTime.now().millisecondsSinceEpoch),
      };
      opening.requireCurrent();
      tx.update(wallet,{'balance':before-amount,'lastGiftId':ref.id,
        'updatedAt':FieldValue.serverTimestamp()});
      tx.set(ref,gift);
      tx.set(db.collection('admin_audit').doc(ref.id),{
        'action':'diamond_gift_created','adminUid':profile.uid,'adminName':adminName,
        'adminRole':'general_manager','sourceCollection':'deda_diamond_gifts',
        'sourceId':ref.id,'amount':amount,'createdAt':FieldValue.serverTimestamp(),
      });
      _writeAdminGiftInventory(tx,db,current,gift);
      return {...gift,'adminBalance':before-amount};
    });
    opening.requireCurrent();
    return result;
  }

  /// Spark path: the same existing five documents are committed together.
  /// Firestore rules independently verify the pending entitlement and exact
  /// revision/amount. The flag stays off until those exact rules are approved.
  static Future<Map<String,dynamic>> _claimOrdinarySparkGift(
    String originalId,String giftId,
  ) async {
    final opening=await openGiftsInbox(originalId);
    final verified=opening.requireCurrent();
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final root=db.doc('deda_lab_uid_authority/${verified.uid}');
    final inv=root.collection('inventory').doc('current');
    final source=root.collection('inventorySources').doc('current');
    final balance=db.collection('deda_diamond_gift_balances').doc(originalId);
    final receipt=db.collection('deda_diamond_gifts').doc(giftId);
    final week=RegExp(r'^deda-weekly-(20[0-9]{2}-[0-9]{2}-[0-9]{2})-DEDA-[A-Z0-9]{6}$')
      .firstMatch(giftId)?.group(1);
    if(week==null && !RegExp(r'^[A-Za-z0-9]{20}$').hasMatch(giftId)){
      throw StateError('ordinary-gift-id-held');
    }
    final result=await db.runTransaction<Map<String,dynamic>>((tx) async {
      final g=await tx.get(receipt), w=await tx.get(balance), i=await tx.get(inv);
      opening.requireCurrent();
      if([g,w,i].any((row)=>row.metadata.isFromCache || row.metadata.hasPendingWrites) ||
         i.data()?['revision']!=verified.inventoryRevision){
        throw const DedaPrivateDataConflict();
      }
      final originalGift=g.data()??{};
      final gift=week==null?verifyAdminDiamondGift(verified,giftId,originalGift):
        DedaStage04LeagueRead.verifyWeeklyGift(verified,giftId,originalGift);
      final old=w.data();
      final before=old==null?0:old['balance'];
      if(before is! int || before<0 || (old!=null &&
          (old['ownerUid']!=verified.uid || old['publicId']!=originalId))){
        throw const DedaPrivateDataConflict();
      }
      if(gift['status']=='received'){
        if(old==null)throw const DedaPrivateDataConflict();
        return {'giftId':giftId,'amount':gift['amount'],'balance':before,'status':'received'};
      }
      final oldInventory=i.data()!;
      final created=gift['createdAt'] as Timestamp;
      final claimed=Timestamp.fromMillisecondsSinceEpoch(max(
        created.millisecondsSinceEpoch,DateTime.now().millisecondsSinceEpoch-1000));
      final giftKey=week==null?giftId:'deda-weekly-$week-${verified.uid}';
      final rows=List<Map<String,dynamic>>.from(
        (oldInventory['diamondGifts'] as List).map((x)=>Map<String,dynamic>.from(x as Map)));
      final oldRow=rows.singleWhere((row)=>row['giftId']==giftKey);
      rows.remove(oldRow);
      rows.add({...oldRow,'status':'received','receivedMs':claimed.millisecondsSinceEpoch});
      final revision=verified.inventoryRevision+1;
      final next={...oldInventory,'revision':revision,'diamondGifts':rows};
      final amount=gift['amount'] as int;
      opening.requireCurrent();
      tx.update(receipt,{'status':'received','claimedAt':claimed});
      final update={'balance':before+amount,'lastClaimGiftId':giftId,
        'updatedAt':FieldValue.serverTimestamp()};
      if(old==null){
        tx.set(balance,{...update,'publicId':originalId,'ownerUid':verified.uid,
          'createdAt':FieldValue.serverTimestamp()});
      }else{
        tx.update(balance,update);
      }
      tx.set(inv,next);tx.set(source,next);
      tx.set(root.collection('inventoryHistory').doc('$revision'),next);
      return {'giftId':giftId,'amount':amount,'balance':before+amount,'status':'received'};
    },timeout:const Duration(seconds:15));
    opening.requireCurrent();
    return result;
  }

  /// The original Hadaya button uses this exact admin receipt path.
  /// Weekly gifts keep their existing verified claim path.
  static Future<Map<String,dynamic>?> claimAdminGift(
      String originalId,String giftId) async {
    if(ordinarySparkGiftControls)return _claimOrdinarySparkGift(originalId,giftId);
    final week=RegExp(r'^deda-weekly-(20[0-9]{2}-[0-9]{2}-[0-9]{2})-DEDA-[A-Z0-9]{6}$')
      .firstMatch(giftId)?.group(1);
    final ordinary=await _ordinaryButtonCommand({'type':'claim-gift',
      'giftId':giftId,'weekId':week},originalId:originalId);
    if(ordinary!=null){
      if(ordinary['giftId']!=giftId || ordinary['balance'] is! int ||
          ordinary['amount'] is! int || ordinary['status']!='received') {
        throw const DedaPrivateDataConflict();
      }
      return ordinary;
    }
    final weekly=RegExp(r'^deda-weekly-20[0-9]{2}-[0-9]{2}-[0-9]{2}-DEDA-QA1234$').hasMatch(giftId);
    if (weekly ? !giftsInboxLabMode : (!adminGiftWalletLabMode || !giftsLabMode ||
        !RegExp(r'^[A-Za-z0-9]{20}$').hasMatch(giftId))) return null;
    final opening=await openGiftsInbox(originalId);
    final profile=opening.requireCurrent();
    if (!weekly && !profile.diamondGiftRecords.any((row) =>
        row is Map && row['sourceType']=='admin' && row['giftId']==giftId)) return null;
    if (weekly ? !leagueGiftClaimCandidateEnabled : !giftsClaimCandidateEnabled) {
      throw StateError('gift-claim-held');
    }
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final ref=db.collection('deda_diamond_gifts').doc(giftId);
    final balance=db.collection('deda_diamond_gift_balances').doc(originalId);
    final result=await db.runTransaction((tx) async {
      final current=await readGiftInventoryInTransaction(tx,db,opening);
      final snap=await tx.get(ref), balanceSnap=await tx.get(balance);
      final gift=weekly ? DedaStage04LeagueRead.verifyWeeklyGift(current,giftId,snap.data()??{})
          : verifyAdminDiamondGift(current,giftId,snap.data()??{});
      if (gift['status']!='pending') throw StateError('gift-already-claimed');
      final previous = balanceSnap.exists ? (balanceSnap.data()?['balance']) : 0;
      if (previous is! int || previous<0 || (balanceSnap.exists && balanceSnap.data()?['publicId']!=originalId)) throw StateError('gift-balance-unverified');
      final amount=gift['amount'] as int;
      final claimed=<String,dynamic>{...gift,'status':'received',
        'claimedAt':Timestamp.fromMillisecondsSinceEpoch(DateTime.now().millisecondsSinceEpoch)};
      opening.requireCurrent();
      tx.update(ref,{'status':claimed['status'],'claimedAt':claimed['claimedAt']});
      final update={'balance':previous+amount,'lastClaimGiftId':giftId,
        'updatedAt':FieldValue.serverTimestamp()};
      if (balanceSnap.exists) {
        tx.update(balance,update);
      } else {
        tx.set(balance,{...update,'publicId':originalId,'createdAt':FieldValue.serverTimestamp()});
      }
      _writeAdminGiftInventory(tx,db,current,claimed);
      return {'giftId':giftId,'amount':amount,'balance':previous+amount,'status':'received'};
    });
    opening.requireCurrent();
    return result;
  }

  static Future<DedaStage04ProfileRead> openGiftsInbox([String? originalId]) async {
    if (!giftsInboxLabMode) throw StateError('gifts-lab-disabled');
    final opening = await readProfile();
    if (originalId != null && opening.requireCurrent().originalId != originalId) {
      throw StateError('gift-owner-required');
    }
    return opening;
  }

  /// Observe only the existing protected inventory of the verified owner.
  /// Consumers re-read the current projection, with the same session guard.
  static Stream<int> watchGiftsInventory(DedaStage04ProfileRead opening) async* {
    final profile = opening.requireCurrent();
    final db = FirebaseFirestore.instanceFor(app: Firebase.app());
    await for (final snapshot in db.doc('deda_lab_uid_authority/${profile.uid}/inventory/current')
        .snapshots(includeMetadataChanges: true)) {
      opening.requireCurrent();
      if (snapshot.metadata.isFromCache || snapshot.metadata.hasPendingWrites) continue;
      final revision = snapshot.data()?['revision'];
      if (revision is! int || revision < 1) throw StateError('gift-inventory-missing');
      yield revision;
    }
  }

  /// Match an existing administrative gift to its protected inventory row.
  /// Preserve the original sender, reason and receipt for the existing card.
  static Map<String, dynamic> verifyAdminDiamondGift(
      DedaStage04ProfileView owner, String giftId, Map<String, dynamic> gift) {
    final rows = owner.diamondGiftRecords.where((row) =>
        row is Map && row['giftId'] == giftId).toList();
    if (rows.length != 1) throw StateError('admin-gift-proof-missing-or-duplicate');
    final row = rows.single as Map;
    final created = gift['createdAt'], claimed = gift['claimedAt'];
    final amount = row['amount'], status = row['status'];
    if (!RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(giftId) ||
        row['uid'] != owner.uid || row['sourceType'] != 'admin' ||
        row['weekId'] != null || gift['sourceType'] != 'admin' ||
        gift['giftId'] != giftId || gift['targetPublicId'] != owner.originalId ||
        amount is! int || amount < 1 || amount > 1000000 || gift['amount'] != amount ||
        gift['status'] != status || created is! Timestamp ||
        created.millisecondsSinceEpoch != row['createdMs'] ||
        (status == 'pending' ? claimed != null || row['receivedMs'] != null :
          status != 'received' || claimed is! Timestamp ||
          claimed.millisecondsSinceEpoch != row['receivedMs'] ||
          claimed.millisecondsSinceEpoch < created.millisecondsSinceEpoch)) {
      throw StateError('admin-gift-original-receipt-conflict');
    }
    return Map<String, dynamic>.unmodifiable(gift);
  }

  // Candidate only; default closed. No change to financial rules or issuer.
  static const leagueGiftClaimCandidateEnabled =
      bool.fromEnvironment('DEDA_STAGE04_LEAGUE_GIFT_CLAIM_CANDIDATE');

  /// Original gift list, scoped to the protected original ID, never a phone
  /// alias. Both administrative and weekly rows require the original
  /// receipt and UID inventory proof.
  static Stream<List<Map<String,dynamic>>> watchLeagueGiftCandidate(String originalId) async* {
    if(_ordinarySections){
      yield* _watchOrdinaryGiftReceipts(originalId);
      return;
    }
    final opening = await openGiftsInbox(originalId), p = opening.requireCurrent();
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final ownerGifts = db.collection('deda_diamond_gifts')
        .where('targetPublicId', isEqualTo: originalId);
    final source = giftsLabMode
        ? ownerGifts.where('sourceType', whereIn: const ['weekly_league','admin'])
        : ownerGifts.where('sourceType', isEqualTo: 'weekly_league');
    // The worker writes the original receipt before its protected projection.
    // In both modes, use the protected revision to refresh the original list.
    final snapshots = watchGiftsInventory(opening).distinct().asyncMap(
        (_) => source.get(const GetOptions(source: Source.server)));
    await for (final snap in snapshots) {
      opening.requireCurrent();
      if (snap.metadata.isFromCache || snap.metadata.hasPendingWrites) continue;
      final current = await openGiftsInbox(originalId), fresh = current.requireCurrent();
      opening.requireCurrent();
      if (fresh.uid != p.uid) throw const DedaPrivateDataStale();
      try {
        yield _giftRows(fresh, snap);
      } catch (error, trace) {
        yield* Stream<List<Map<String, dynamic>>>.error(error, trace);
      }
    }
  }

  static Stream<List<Map<String,dynamic>>> _watchOrdinaryGiftReceipts(String originalId) async* {
    final opening=await openGiftsInbox(originalId);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    await for(final _ in watchGiftsInventory(opening).distinct()){
      final fresh=(await openGiftsInbox(originalId)).requireCurrent();
      opening.requireCurrent();
      final gifts=<Map<String,dynamic>>[];
      for(final raw in fresh.diamondGiftRecords){
        if(raw is! Map) throw const FormatException('ordinary-gift-record');
        final weekly=raw['sourceType']=='weekly_league';
        final id=weekly?'deda-weekly-${raw['weekId']}-${originalId.substring(1)}':raw['giftId'];
        if(id is! String || !RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(id)){
          throw const FormatException('ordinary-gift-id');
        }
        final doc=await db.doc('deda_diamond_gifts/$id').get(const GetOptions(source:Source.server));
        opening.requireCurrent();
        final data=doc.data();
        if(data==null || doc.metadata.isFromCache || doc.metadata.hasPendingWrites){
          throw const DedaPrivateDataConflict();
        }
        gifts.add(weekly?DedaStage04LeagueRead.verifyWeeklyGift(fresh,id,data):
          verifyAdminDiamondGift(fresh,id,data));
      }
      opening.requireCurrent();
      yield List.unmodifiable(gifts.reversed);
    }
  }

  static List<Map<String, dynamic>> _giftRows(
      DedaStage04ProfileView owner, QuerySnapshot<Map<String, dynamic>> snap) {
    final rows = <Map<String, dynamic>>[], seen = <String>{};
    final originalId = owner.originalId;
    for (final row in snap.docs) {
      final data = row.data();
      if (data['giftId'] != row.id || data['targetPublicId'] != originalId || !seen.add(row.id)) {
        throw StateError('gift-row-conflict');
      }
      rows.add(data['sourceType'] == 'weekly_league'
          ? DedaStage04LeagueRead.verifyWeeklyGift(owner, row.id, data)
          : verifyAdminDiamondGift(owner, row.id, data));
    }
    for (final raw in owner.diamondGiftRecords) {
      if (raw is! Map) throw const FormatException('gift-protected-row');
      final String? receiptId;
      if (raw['sourceType'] == 'weekly_league') {
        receiptId = 'deda-weekly-${raw['weekId']}-${originalId.substring(1)}';
      } else if (giftsLabMode && raw['sourceType'] == 'admin' && raw['giftId'] is String) {
        receiptId = raw['giftId'] as String;
      } else if (giftsLabMode) {
        throw const FormatException('gift-protected-row');
      } else {
        receiptId = null;
      }
      if (receiptId != null && !seen.contains(receiptId)) {
        throw StateError('gift-original-receipt-missing');
      }
    }
    int time(Map<String, dynamic> gift) {
      final date = gift['createdAt'];
      return date is Timestamp ? date.millisecondsSinceEpoch : 0;
    }
    rows.sort((a, b) => time(b).compareTo(time(a)));
    return List.unmodifiable(rows);
  }

  static Future<DedaStage04ProfileRead> openLeagueGiftClaim(String originalId) async {
    if (!(giftsInboxLabMode && leagueGiftClaimCandidateEnabled) &&
        !(giftsLabMode && giftsClaimCandidateEnabled)) {
      throw StateError('gift-claim-held');
    }
    return openGiftsInbox(originalId);
  }

  /// Called inside the EXISTING claim transaction before any wallet write.
  /// Verify the same protected account and inventory revisions on each retry.
  static Future<void> verifyLeagueGiftClaim(
      Transaction tx,FirebaseFirestore db,DedaStage04ProfileRead opening,
      String originalId,String giftId,Map<String,dynamic> gift) async {
    final old=opening.requireCurrent();
    final weekly = gift['sourceType'] == 'weekly_league';
    if ((weekly ? !(giftsInboxLabMode && leagueGiftClaimCandidateEnabled)
                : !(giftsLabMode && giftsClaimCandidateEnabled)) ||
        old.originalId != originalId || gift['status'] != 'pending') {
      throw StateError('gift-claim-held');
    }
    final fresh = await readGiftInventoryInTransaction(tx, db, opening);
    if (weekly) {
      DedaStage04LeagueRead.verifyWeeklyGift(fresh, giftId, gift);
    } else {
      verifyAdminDiamondGift(fresh, giftId, gift);
    }
  }

  static Future<DedaStage04ProfileView> readGiftInventoryInTransaction(
      Transaction tx, FirebaseFirestore db, DedaStage04ProfileRead opening) async {
    final old = opening.requireCurrent();
    final base=db.doc('deda_lab_uid_authority/$uid');
    final account=await tx.get(base.collection('account').doc('current'));
    final inventory=await tx.get(base.collection('inventory').doc('current'));
    opening.requireCurrent();
    if(!account.exists || !inventory.exists || account.metadata.isFromCache ||
        inventory.metadata.isFromCache || account.metadata.hasPendingWrites ||
        inventory.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
    final fresh=DedaStage04ProfileView.fromProtected(DedaStage03ProtectedSnapshot.decode(
      expectedUid:uid,progress:old._source.progress,account:account.data(),inventory:inventory.data()));
    if(fresh.originalId!=old.originalId || fresh.accountRevision!=old.accountRevision ||
        fresh.inventoryRevision!=old.inventoryRevision)throw const DedaPrivateDataConflict();
    opening.requireCurrent();
    return fresh;
  }

  /// Confirm existing evidence only; no legacy phone journal or XP issuance.
  static Future<bool> confirmLeagueClaim(String key,String taskId) async {
    if(!leagueLabMode || key!=leagueAccountKey())return false;
    try{
      final now=DateTime.now().toUtc(), clock=DedaWeeklyLeagueClock.at(now);
      if(!clock.canAccumulate)return false;
      final read=await readLeague(),live=DateTime.now().toUtc();
      return DedaWeeklyLeagueClock.at(live).canAccumulate &&
          DedaStage04LeagueRead.weekId(live)==DedaStage04LeagueRead.weekId(now) &&
          DedaStage04LeagueRead.day(live)==DedaStage04LeagueRead.day(now) &&
          read.claims(DedaStage04LeagueRead.weekId(now))
            .contains(DedaStage04LeagueRead.day(now)+'|'+taskId);
    }catch(_){return false;}
  }

  /// Direct read-only residual sources in the unpublished synthetic candidate.
  /// No wallet issuance or writes; default closed.
  static const walletCandidateEnabled =
      bool.fromEnvironment('DEDA_STAGE04_PROFILE_WALLET_CANDIDATE');

  /// Read the candidate view and the three protected documents in one
  /// transaction, never substituting a phone balance or historical gifts.
  /// The opening view must still match. No wallet mutation or permission grant.
  static Future<DedaStage04PersonalWallet> readWalletCandidate(
      DedaStage04ProfileRead opening) async {
    if (!walletCandidateEnabled) {
      throw StateError('profile-wallet-candidate-disabled');
    }
    final current = _intent();
    final old = opening.requireCurrent();
    void check() {
      if (!current()) throw const DedaPrivateDataStale();
      opening.requireCurrent();
      _io._check(uid, uid);
    }
    await _io.verifyOwner(uid, uid, check);
    check();
    final db = FirebaseFirestore.instanceFor(app: Firebase.app());
    final base = db.doc('deda_lab_uid_authority/$uid');
    final result = await db.runTransaction<DedaStage04PersonalWallet>((tx) async {
      check();
      final p = await tx.get(base);
      final i = await tx.get(base.collection('inventory').doc('current'));
      final a = await tx.get(base.collection('account').doc('current'));
      final gift=await tx.get(db.collection('deda_diamond_gift_balances').doc(old.originalId));
      final personal=await tx.get(db.collection('deda_gm_personal_diamond_wallets').doc(uid));
      check();
      if(gift.metadata.isFromCache || gift.metadata.hasPendingWrites ||
          personal.metadata.isFromCache || personal.metadata.hasPendingWrites) {
        throw const DedaPrivateDataConflict();
      }
      for (final row in [p,i,a]) {
        if (!row.exists || row.metadata.isFromCache || row.metadata.hasPendingWrites) {
          throw StateError('profile-wallet-server-source-required');
        }
      }
      final fresh = DedaStage04ProfileView.fromProtected(
          DedaStage03ProtectedSnapshot.decode(expectedUid: uid,
            progress: p.data(), inventory: i.data(), account: a.data()));
      return DedaStage04PersonalWallet.fromSources(old,fresh,gift.data(),personal.data());
    }, timeout: const Duration(seconds: 15));
    check();
    return result;
  }

  /// Default-off, exact synthetic lab candidate. Requires the separately
  /// emulator-tested Spark rules; never publish those rules to production.
  static const actionsCandidateEnabled =
      bool.fromEnvironment('DEDA_STAGE04_PROFILE_ACTIONS_CANDIDATE');

  static Future<DedaStage04TierState> readPointTierCandidate(
      DedaStage04ProfileRead opening) async {
    if (!actionsCandidateEnabled) throw StateError('profile-actions-disabled');
    final old=opening.requireCurrent(), current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();_io._check(uid,uid);}
    await _io.verifyOwner(uid,uid,check);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final base=db.doc('deda_lab_uid_authority/$uid');
    final result=await db.runTransaction<DedaStage04TierState>((tx) async {
      check();
      final p=await tx.get(base);
      if(!p.exists || p.metadata.isFromCache || p.metadata.hasPendingWrites ||
         p.data()?['version']!=old.progressRevision)throw const DedaPrivateDataConflict();
      final reserved=<int>{},claimed=<int>{};
      int? previous, finalPoints;
      for(final t in DedaStage04TierState.keys.keys){
        for(final claim in [false,true]){
          if(claim && t==25000)continue;
          final s=await tx.get(base.collection('events').doc(DedaStage04TierState.key(t,claim)));
          check();
          if(s.metadata.isFromCache || s.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
          if(s.exists){
            DedaStage04TierState.verifyMarker(s.data()!,uid,t,claim,old.progressRevision);
            if(claim && !reserved.contains(t) || !claim && previous!=null && !claimed.contains(previous)) {
              throw const FormatException('point-tier-sequence-invalid');
            }
            if(t==25000)finalPoints=DedaStage04TierState.terminalPoints(s.data()!,uid,old.progressRevision);
            (claim?claimed:reserved).add(t);
          }
        }
        previous=t;
      }
      return DedaStage04TierState(Set.unmodifiable(reserved),Set.unmodifiable(claimed),finalPoints:finalPoints);
    });
    check();return result;
  }

  static Future<void> performPointTierCandidate(DedaStage04ProfileRead opening,int threshold,bool claim) async {
    if (!actionsCandidateEnabled) throw StateError('profile-actions-disabled');
    final old=opening.requireCurrent(),current=_intent();
    final k=DedaStage04TierState.key(threshold,claim),r=DedaStage04TierState.receipt(uid,threshold,claim);
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();_io._check(uid,uid);}
    await _io.verifyOwner(uid,uid,check);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app()), base=db.doc('deda_lab_uid_authority/$uid');
    final ref=base.collection('events').doc(k);
    await db.runTransaction<void>((tx) async {
      check();
      final p=await tx.get(base), e=await tx.get(ref);
      check();
      if(!p.exists || p.metadata.isFromCache || p.metadata.hasPendingWrites ||
          e.metadata.isFromCache || e.metadata.hasPendingWrites ||
          p.data()?['version']!=old.progressRevision || e.exists)throw const DedaPrivateDataConflict();
      final data=p.data()!, balances=Map<String,dynamic>.from(data['balances'] as Map);
      final delta=(r['delta'] as Map)['points'] as int;
      final nextPoints=(balances['points'] as int)+delta;
      if(nextPoints<0 || nextPoints>9007199254740990)throw const DedaPrivateDataConflict();
      final nextVersion=old.progressRevision+1;
      balances['points']=nextPoints;
      tx.set(base,{...data,'version':nextVersion,'balances':balances});
      tx.set(base.collection('receipts').doc(k),Map<String,dynamic>.from(r));
      tx.set(ref,{'format':1,'accountKey':uid,'eventKey':k,'receipt':r,'receiptId':k,
        'appliedVersion':nextVersion,'afterBalances':balances,'createdAt':FieldValue.serverTimestamp()});
    });
    check();
    final fresh=await readProfile();
    final history=await readPointTierCandidate(fresh);
    check();
    if(!(claim?history.claimed:history.reserved).contains(threshold))throw const DedaPrivateDataConflict();
  }

  // Fixed candidate only; no phone route, admin reply or payout.
  static DocumentReference<Map<String,dynamic>> _prizeRef(FirebaseFirestore db) =>
      db.collection('prize_winner_requests').doc('prize_v1_$uid');
  static Map<String,dynamic>? _readPrizeRow(DocumentSnapshot<Map<String,dynamic>> row) {
    if(row.metadata.isFromCache || row.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
    if(!row.exists)return null;
    final d=row.data()!;
    if(d['ownerUid']!=uid || d['accountKey']!=uid || d['cycleId']!='prize_v1' ||
        d['rewardCode']!=DedaStage04TierState.syntheticPrizeCode ||
        !const {'new','reviewing','needs_info','approved','prize_sent','rejected','delivered'}.contains(d['status']) ||
        d['phone']!='' || d['finalReservedPoints']!=25000 ||
        d['adminMessage'] is! String || d['prizeDetails'] is! String || d['userReply'] is! String ||
        (const {'prize_sent','delivered'}.contains(d['status']) && (d['prizeDetails'] as String).isEmpty)) {
      throw const FormatException('profile-prize-request-unproven');
    }
    return d;
  }
  static Stream<Map<String,dynamic>?> watchPrizeCandidate(DedaStage04ProfileRead opening) =>
      Stream<Map<String,dynamic>?>.multi((controller) {
        // Every attachment re-verifies its owner and server state, including
        // a card flipped away and then back. Cancel the old listener.
        final subscription=_watchPrizeCandidate(opening).listen(
          controller.add,onError:controller.addError,onDone:controller.close);
        controller.onCancel=subscription.cancel;
      },isBroadcast:true);
  static Stream<Map<String,dynamic>?> _watchPrizeCandidate(DedaStage04ProfileRead opening) async* {
    if(!actionsCandidateEnabled)throw StateError('profile-actions-disabled');
    final current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();_io._check(uid,uid);}
    await _io.verifyOwner(uid,uid,check);
    final tiers=await readPointTierCandidate(opening);
    if(!tiers.prizeReady)throw const DedaPrivateDataConflict();
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    bool confirmed=false;
    await for(final row in _prizeRef(db).snapshots(includeMetadataChanges:true)){
      check();
      if(row.metadata.hasPendingWrites)continue;
      if(row.metadata.isFromCache){
        if(confirmed)throw const DedaPrivateDataConflict();
        continue;
      }
      final data=_readPrizeRow(row);
      if(data!=null && data['pointsAtCompletion']!=tiers.finalPoints)throw const DedaPrivateDataConflict();
      confirmed=true;
      yield data;
    }
  }
  static Future<void> submitPrizeCandidate(DedaStage04ProfileRead opening) async {
    if(!actionsCandidateEnabled)throw StateError('profile-actions-disabled');
    final current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();_io._check(uid,uid);}
    await _io.verifyOwner(uid,uid,check);
    final fresh=await readProfile(),view=fresh.requireCurrent();
    final tiers=await readPointTierCandidate(fresh);
    if(!tiers.prizeReady)throw const DedaPrivateDataConflict();
    final db=FirebaseFirestore.instanceFor(app:Firebase.app()),base=db.doc('deda_lab_uid_authority/$uid');
    final ref=_prizeRef(db);
    await db.runTransaction<void>((tx) async {
      check();
      final old=await tx.get(ref);
      final a=await tx.get(base.collection('account').doc('current'));
      final finalEvent=await tx.get(base.collection('events').doc(DedaStage04TierState.key(25000,false)));
      check();
      if(!a.exists || a.metadata.isFromCache || a.metadata.hasPendingWrites ||
          a.data()?['revision']!=view.accountRevision || !finalEvent.exists ||
          finalEvent.metadata.isFromCache || finalEvent.metadata.hasPendingWrites ||
          DedaStage04TierState.terminalPoints(finalEvent.data()!,uid,view.progressRevision)!=tiers.finalPoints) {
        throw const DedaPrivateDataConflict();
      }
      final existing=_readPrizeRow(old);
      if(existing!=null){
        if(existing['pointsAtCompletion']!=tiers.finalPoints)throw const DedaPrivateDataConflict();
        return;
      }
      tx.set(ref,{'ownerUid':uid,'cycleId':'prize_v1','accountKey':uid,
        'name':view.displayName,'phone':'','dedaId':view.originalId,
        'rewardCode':DedaStage04TierState.syntheticPrizeCode,'pointsAtCompletion':tiers.finalPoints,
        'completedThresholds':[5000,10000,15000,20000,25000],'finalReservedPoints':25000,
        'status':'new','adminMessage':'','prizeDetails':'','userReply':'',
        'createdAt':FieldValue.serverTimestamp(),'updatedAt':FieldValue.serverTimestamp()});
    });
    check();
    final saved=_readPrizeRow(await ref.get(const GetOptions(source:Source.server)));
    check();
    if(saved==null || saved['pointsAtCompletion']!=tiers.finalPoints)throw const DedaPrivateDataConflict();
  }

  static Future<void> replyPrizeCandidate(DedaStage04ProfileRead opening,String message) =>
      _updatePrizeCandidate(opening,message:message);
  static Future<void> confirmPrizeCandidate(DedaStage04ProfileRead opening) =>
      _updatePrizeCandidate(opening);
  static Future<void> _updatePrizeCandidate(DedaStage04ProfileRead opening,{String? message}) async {
    if(!actionsCandidateEnabled)throw StateError('profile-actions-disabled');
    final current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();_io._check(uid,uid);}
    await _io.verifyOwner(uid,uid,check);
    final fresh=await readProfile(),tiers=await readPointTierCandidate(fresh);
    if(!tiers.prizeReady)throw const DedaPrivateDataConflict();
    final reply=message?.trim(), target=message==null?'delivered':'reviewing';
    if(reply!=null && (reply.isEmpty || reply.length>600))throw const FormatException('profile-prize-reply-invalid');
    final db=FirebaseFirestore.instanceFor(app:Firebase.app()),ref=_prizeRef(db);
    await db.runTransaction<void>((tx) async {
      check();
      final row=_readPrizeRow(await tx.get(ref));check();
      if(row==null || row['pointsAtCompletion']!=tiers.finalPoints)throw const DedaPrivateDataConflict();
      if(row['status']==target && (reply==null || row['userReply']==reply))return;
      if(row['status']!=(reply==null?'prize_sent':'needs_info'))throw const DedaPrivateDataConflict();
      tx.update(ref,{'status':target,'updatedAt':FieldValue.serverTimestamp(),
        if(reply!=null)...{'userReply':reply,'userReplyAt':FieldValue.serverTimestamp()}
        else ...{'winnerConfirmedAt':FieldValue.serverTimestamp(),'deliveredAt':FieldValue.serverTimestamp()}});
    });
    check();
    final saved=_readPrizeRow(await ref.get(const GetOptions(source:Source.server)));check();
    if(saved==null || saved['status']!=target || saved['pointsAtCompletion']!=tiers.finalPoints ||
        (reply!=null && saved['userReply']!=reply))throw const DedaPrivateDataConflict();
  }

  /// Atomic owner selection, account history and existing public directory.
  /// Rules independently repeat proof of the fixed accepted lab gift.
  static Future<DedaStage04ProfileRead> useIdentifierCandidate(DedaStage04ProfileRead opening,String id) async {
    if(!actionsCandidateEnabled)throw StateError('profile-actions-disabled');
    final old=opening.requireCurrent(),current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();_io._check(uid,uid);}
    await _io.verifyOwner(uid,uid,check);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app()),base=db.doc('deda_lab_uid_authority/$uid');
    final aRef=base.collection('account').doc('current');
    await db.runTransaction<void>((tx) async {
      check();
      final p=await tx.get(base),i=await tx.get(base.collection('inventory').doc('current')),a=await tx.get(aRef);
      check();
      for(final row in [p,i,a]){
        if(!row.exists || row.metadata.isFromCache || row.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
      }
      final fresh=DedaStage04ProfileView.fromProtected(DedaStage03ProtectedSnapshot.decode(
        expectedUid:uid,progress:p.data(),inventory:i.data(),account:a.data()));
      if(fresh.accountRevision!=old.accountRevision || fresh.inventoryRevision!=old.inventoryRevision ||
         fresh.originalId!=old.originalId || id==fresh.activeId)throw const DedaPrivateDataConflict();
      String? color;
      if(id!=fresh.originalId){
        if(!fresh.acceptedGiftIds.contains(id))throw const FormatException('profile-id-not-owned');
        final g=fresh.identifierGiftRecords.singleWhere((x)=>(x as Map)['identifier']==id) as Map;
        color=(g['grant'] as Map)['baseColor'] as String;
      }
      final revision=fresh.accountRevision+1,original=fresh.originalId;
      final row=<String,dynamic>{...fresh._source.account,'revision':revision,
        'profile':{...Map<String,Object?>.from(fresh._profile),'activeId':id,'fixedColor':color}};
      tx.set(aRef,row);
      tx.set(base.collection('accountSources').doc('current'),row);
      tx.set(base.collection('accountHistory').doc('$revision'),row);
      tx.set(db.collection('deda_stage71_active_identifier').doc(original),
        {'originalId':original,'activeId':id,'updatedAt':FieldValue.serverTimestamp()});
      tx.set(db.collection('deda_public_active_aliases').doc(original),
        {'originalId':original,'activeId':id,'baseColor':color,'updatedAt':FieldValue.serverTimestamp()});
      if(id!=original)tx.set(db.collection('deda_public_alias_routes').doc(id),
        {'aliasId':id,'originalId':original,'baseColor':color,'updatedAt':FieldValue.serverTimestamp()});
    });
    check();
    final fresh=await readProfile();check();
    if(fresh.requireCurrent().activeId!=id)throw const DedaPrivateDataConflict();
    return fresh;
  }

  /// Review-only client integration. Default closed; the existing live
  /// laboratory rules do not permit this candidate write. Never call from
  /// the UI until the candidate rules and combined save policy are approved.
  static const nameCandidateEnabled =
      bool.fromEnvironment('DEDA_STAGE04_PROFILE_NAME_CANDIDATE');

  static Future<DedaStage04ProfileRead> saveNameCandidate(
      DedaStage04ProfileRead opening, String name) async {
    if (!nameCandidateEnabled) {
      throw StateError('profile-name-candidate-disabled');
    }
    final current = _intent();
    final old = opening.requireCurrent();
    void check() {
      if (!current()) throw const DedaPrivateDataStale();
      opening.requireCurrent();
      _io._check(uid, uid);
    }
    await _io.verifyOwner(uid, uid, check);
    check();
    final db = FirebaseFirestore.instanceFor(app: Firebase.app());
    final base = db.doc('deda_lab_uid_authority/$uid');
    final account = base.collection('account').doc('current');
    final plan = await db.runTransaction<DedaStage04NameChange>((tx) async {
      check();
      final p = await tx.get(base);
      final i = await tx.get(base.collection('inventory').doc('current'));
      final a = await tx.get(account);
      check();
      for (final row in [p,i,a]) {
        if (!row.exists || row.metadata.isFromCache || row.metadata.hasPendingWrites) {
          throw StateError('protected-server-source-required');
        }
      }
      final fresh = DedaStage04ProfileView.fromProtected(
          DedaStage03ProtectedSnapshot.decode(expectedUid: uid,
            progress: p.data(), inventory: i.data(), account: a.data()));
      final change = DedaStage04NameChange.prepare(old, fresh, name);
      check();
      final data = Map<String,dynamic>.from(change.account);
      tx.set(account, data);
      tx.set(base.collection('accountSources').doc('current'), data);
      tx.set(base.collection('accountHistory').doc('${change.revision}'), data);
      return change;
    });
    // A failed acknowledgement is not a confirmed save. No automatic
    // second write or rollback; a caller must reopen the server revision.
    check();
    final readback = await readProfile();
    check();
    if (!plan.confirmedBy(readback.requireCurrent())) {
      throw const DedaPrivateDataConflict();
    }
    return readback;
  }

  /// The original editor uses these two existing guarded writers only.
  /// Candidate remains default-off and no live rules are changed here.
  static Future<DedaStage04ProfileSaveOutcome> saveProfileCandidate(
      DedaStage04AppearanceRead opening, String name,
      DedaStage04Appearance selection) async {
    if (!nameCandidateEnabled) throw StateError('profile-name-candidate-disabled');
    final old = opening.requireCurrent();
    return DedaStage04ProfileSaveOutcome.run(
      nameChanged: name != old.displayName,
      appearanceChanged: opening.selection?.encode() != selection.encode(),
      saveName: () async {
        await saveNameCandidate(opening._profile, name);
      },
      saveAppearance: () async {
        opening.requireCurrent();
        final result = await saveAppearance(opening, selection);
        return result.status == DedaPrivateDataStatus.saved;
      },
    );
  }

  /// Restore existing private data, retaining every field and its revision.
  /// Absence of a selection is not a saved default.
  static Future<DedaStage04AppearanceRead> readAppearance(DedaStage04ProfileRead profile) async {
    final initial=profile.requireCurrent();
    final spark=ordinarySparkStoreControls;
    final session=spark ? DedaAuthRuntime.capture() : null;
    bool sparkCurrent() {
      try { DedaAuthRuntime.checkSnapshot(session); profile.requireCurrent();
        return session?.uid==initial.uid; } catch (_) { return false; }
    }
    final current=spark?sparkCurrent:_intent();
    if(!current())throw const DedaPrivateDataStale();
    final restored=spark?await (await openGoogleJournal(session!)).restore():await restore();
    if (!current()) throw const DedaPrivateDataStale();
    final view = profile.requireCurrent();
    if(spark && restored.status==DedaPrivateDataStatus.absent){
      return DedaStage04AppearanceRead._(profile,restored.revision,null);
    }
    if (restored.status != DedaPrivateDataStatus.saved || restored.revision.payload == null) {
      throw StateError('profile-appearance-private-source-held');
    }
    final fields = restored.revision.payload!.fields;
    final selection = fields.containsKey(DedaStage04Appearance.key)
        ? DedaStage04Appearance.decode(fields[DedaStage04Appearance.key]) : null;
    if (selection?.paid == true) selection!.requireOwned(view.verifiedPaidFrameIds);
    return DedaStage04AppearanceRead._(profile,restored.revision,selection);
  }

  /// Only a display selection may change; no protected document is written.
  /// Recheck paid entitlement from the server at save time, then use the
  /// opening revision, the original UID journal and its existing receipts.
  static Future<DedaPrivateDataResult> saveAppearance(
      DedaStage04AppearanceRead opening, DedaStage04Appearance selection) async {
    final initial=opening.requireCurrent();
    final spark=ordinarySparkStoreControls;
    final session=spark?DedaAuthRuntime.capture():null;
    bool sparkCurrent(){
      try { DedaAuthRuntime.checkSnapshot(session); opening.requireCurrent();
        return session?.uid==initial.uid; } catch (_) { return false; }
    }
    final current=spark?sparkCurrent:_intent();
    final fresh = await readProfile();
    final view = fresh.requireCurrent();
    if (!current() || opening.requireCurrent().uid != view.uid) {
      throw const DedaPrivateDataStale();
    }
    if (selection.paid) selection.requireOwned(view.verifiedPaidFrameIds);
    // Previously saved legacy choices can be kept; do not create new legacy
    // avatar/background choices that the original picker no longer offers.
    if ((selection.avatar > 5 && selection.avatar != opening.selection?.avatar) ||
        (selection.background >= 3 && selection.background <= 5 &&
         selection.background != opening.selection?.background) ||
        (!selection.paid && selection.frameStyle((_)=>null) < 3 &&
         selection.frame != opening.selection?.frame)) {
      throw const FormatException('profile-legacy-choice-not-selected');
    }
    final payload = DedaPrivateDataPayload({
      ...?opening._revision.payload?.fields,
      DedaStage04Appearance.key: selection.encode(),
    },uidScoped:true);
    if(spark){
      final journal=await openGoogleJournal(session!);
      return journal.backup(payload,opening._revision,routeCurrent:(){
        if(!current())return false;
        try {fresh.requireCurrent(); return true;} catch (_) {return false;}
      });
    }
    return _sync.backup(account:uid, original:uid, payload:payload,
        expectedBase:opening._revision, isCurrent:() {
      if (!current()) return false;
      try { opening.requireCurrent(); fresh.requireCurrent(); return true; }
      catch (_) { return false; }
    });
  }

  // 04/04: reuse the single account guard and existing private journal.
  // No legacy phone, new wallet, ownership or UID.
  static const storeLabMode = bool.fromEnvironment('DEDA_STAGE04_STORE_LAB');

  // Default off. The protected exact approval is produced by the same
  // synthetic checkout engine in emulator QA. It never accepts a client
  // proposed balance, price, ownership or write list. No production fallback.
  static const storeCheckoutCandidateEnabled = storeLabMode &&
      bool.fromEnvironment('DEDA_STAGE04_STORE_CHECKOUT_CANDIDATE');
  // Separately gated; the exact existing approval route remains available
  // for its earlier emulator regression. No fallback on direct failure.
  static const storeDirectCandidateEnabled = storeCheckoutCandidateEnabled &&
      bool.fromEnvironment('DEDA_STAGE04_STORE_DIRECT_CANDIDATE');

  // Refresh the existing derived wallet from authoritative documents only.
  // No debit here: price and ownership still commit in the checkout transaction.
  static Future<int> _refreshStoreWalletCandidate(String originalId) async {
    if(!storeDirectCandidateEnabled)throw StateError('store-direct-disabled');
    final opening=await readStoreProfile(originalId),current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();}
    await _io.verifyOwner(uid,uid,check);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final root=db.doc('deda_lab_uid_authority/$uid');
    final wallet=root.collection('wallet').doc('current');
    final result=await db.runTransaction<int>((tx) async {
      check();
      final p=await tx.get(root),i=await tx.get(root.collection('inventory').doc('current')),
        a=await tx.get(root.collection('account').doc('current'));
      final g=await tx.get(db.doc('deda_diamond_gift_balances/$originalId'));
      final m=await tx.get(db.doc('deda_gm_personal_diamond_wallets/$uid'));
      final prior=await tx.get(wallet);
      check();
      for(final row in [p,i,a,g,m,prior]){
        if(row.metadata.isFromCache||row.metadata.hasPendingWrites)throw const DedaPrivateDataConflict();
      }
      if(!p.exists||!i.exists||!a.exists||!g.exists)throw const DedaPrivateDataConflict();
      final fresh=DedaStage04ProfileView.fromProtected(DedaStage03ProtectedSnapshot.decode(
        expectedUid:uid,progress:p.data(),inventory:i.data(),account:a.data()));
      final verified=DedaStage04PersonalWallet.fromSources(
        opening.requireCurrent(),fresh,g.data(),m.data());
      final next=<String,dynamic>{'format':1,'uid':uid,'complete':true,
        'sourceKind':'synthetic-lab-wallet-v1','progressVersion':fresh.progressRevision,
        'inventoryRevision':fresh.inventoryRevision,'accountRevision':fresh.accountRevision,
        'originalId':fresh.originalId,'giftResidual':verified.giftResidual,
        'managerPersonal':verified.managerPersonal,'hasManagerPersonal':verified.hasManagerPersonal};
      final old=prior.data();
      if(old!=null && (old['uid']!=uid||old['originalId']!=originalId||
          old['sourceKind']!='synthetic-lab-wallet-v1'))throw const DedaPrivateDataConflict();
      if(old==null||old.length!=next.length||!next.entries.every((e)=>old[e.key]==e.value)){
        check();
        tx.set(wallet,next);
      }
      return verified.visibleDiamonds;
    });
    check();
    return result;
  }

  // Read the original sources with the captured Google session. The
  // derived wallet is only refreshed from those sources under Spark rules.
  static Future<int> _refreshOrdinarySparkStoreWallet(String originalId) async {
    final opening=await readStoreProfile(originalId), owner=opening.requireCurrent();
    final app=Firebase.app();
    DedaStage02LabSingleUid.requireLab(app);
    final db=FirebaseFirestore.instanceFor(app:app);
    final base=db.doc('deda_lab_uid_authority/${owner.uid}');
    final wallet=base.collection('wallet').doc('current');
    return db.runTransaction<int>((tx) async {
      final progress=await tx.get(base);
      final inventory=await tx.get(base.collection('inventory').doc('current'));
      final account=await tx.get(base.collection('account').doc('current'));
      final gift=await tx.get(db.doc('deda_diamond_gift_balances/$originalId'));
      final prior=await tx.get(wallet);
      opening.requireCurrent();
      if([progress,inventory,account,gift,prior].any((doc)=>
          doc.metadata.isFromCache || doc.metadata.hasPendingWrites) ||
          gift.data()?['ownerUid']!=owner.uid) throw const DedaPrivateDataConflict();
      final fresh=DedaStage04ProfileView.fromProtected(DedaStage03ProtectedSnapshot._decodeForUid(
        owner.uid,originalId,progress.data(),inventory.data(),account.data()));
      final value=DedaStage04PersonalWallet.fromSources(owner,fresh,gift.data(),null);
      final next=<String,dynamic>{'format':1,'uid':owner.uid,'complete':true,
        'sourceKind':'synthetic-lab-wallet-v1','originalId':originalId,
        'progressVersion':fresh.progressRevision,'inventoryRevision':fresh.inventoryRevision,
        'accountRevision':fresh.accountRevision,'giftResidual':value.giftResidual,
        'managerPersonal':0,'hasManagerPersonal':false};
      final old=prior.data();
      if(old!=null && (old['uid']!=owner.uid||old['originalId']!=originalId||
          old['sourceKind']!=next['sourceKind']))throw const DedaPrivateDataConflict();
      if(old==null || old.length!=next.length || !next.entries.every((e)=>old[e.key]==e.value)){
        opening.requireCurrent();
        tx.set(wallet,next);
      }
      return value.visibleDiamonds;
    },timeout:const Duration(seconds:15));
  }

  static Future<void> _purchaseOrdinarySparkFrame(String originalId,String frameId) async {
    if(!DedaStage04StoreDirectRows.eventKeys.containsKey(frameId)){
      throw ArgumentError('unknown-paid-frame');
    }
    final opening=await readStoreProfile(originalId), owner=opening.requireCurrent();
    if(owner.verifiedPaidFrameIds.contains(frameId))return; // Repeated tap is not a debit.
    await _refreshOrdinarySparkStoreWallet(originalId);
    opening.requireCurrent();
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final base=db.doc('deda_lab_uid_authority/${owner.uid}');
    await db.runTransaction<void>((tx) async {
      final p=await tx.get(base);
      final i=await tx.get(base.collection('inventory').doc('current'));
      final a=await tx.get(base.collection('account').doc('current'));
      final w=await tx.get(base.collection('wallet').doc('current'));
      final gift=await tx.get(db.doc('deda_diamond_gift_balances/$originalId'));
      final native=await tx.get(db.doc('deda_native_account_cosmetics/$originalId'));
      opening.requireCurrent();
      if([p,i,a,w,gift,native].any((doc)=>!doc.exists || doc.metadata.isFromCache ||
          doc.metadata.hasPendingWrites))throw const DedaPrivateDataConflict();
      final fresh=DedaStage04ProfileView.fromProtected(DedaStage03ProtectedSnapshot._decodeForUid(
        owner.uid,originalId,p.data(),i.data(),a.data()));
      if(fresh.verifiedPaidFrameIds.contains(frameId))return;
      final writes=DedaStage04StoreDirectRows.prepare(profile:fresh,frameId:frameId,
        walletRow:w.data()!,gift:gift.data()!,personal:null,native:native.data()!,
        createdMs:DateTime.now().millisecondsSinceEpoch,ordinarySpark:true);
      opening.requireCurrent();
      for(final entry in writes.entries){tx.set(db.doc(entry.key),entry.value);}
    },timeout:const Duration(seconds:15));
    opening.requireCurrent();
    final confirmed=(await readStoreProfile(originalId)).requireCurrent();
    opening.requireCurrent();
    if(!confirmed.verifiedPaidFrameIds.contains(frameId)){
      throw StateError('store-purchase-not-confirmed');
    }
  }

  static Future<int> readStorePurchaseBalance(String originalId) async {
    if(ordinarySparkStoreRequested){
      if(!ordinarySparkStoreControls)throw StateError('store-spark-scope-held');
      return _refreshOrdinarySparkStoreWallet(originalId);
    }
    if(ordinaryDebugControls || ordinarySignedControls){
      final ordinary=await _ordinaryButtonCommand({'type':'wallet-balance'},originalId:originalId);
      final balance=ordinary?['balance'];
      if(balance is! int || balance<0) throw const DedaPrivateDataConflict();
      return balance;
    }
    if (!storeCheckoutCandidateEnabled) {
      throw StateError('store-central-spend-authority-held');
    }
    if(storeDirectCandidateEnabled)return _refreshStoreWalletCandidate(originalId);
    final opening=await readStoreProfile(originalId),current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();}
    await _io.verifyOwner(uid,uid,check);
    final ref=FirebaseFirestore.instanceFor(app:Firebase.app())
        .doc('deda_lab_uid_authority/$uid/wallet/current');
    final row=await ref.get(const GetOptions(source:Source.server));
    check();
    if(!row.exists || row.metadata.isFromCache || row.metadata.hasPendingWrites) {
      throw StateError('store-wallet-source-held');
    }
    final view=opening.requireCurrent();
    final wallet=DedaStage04PersonalWallet.decode(row.data()!,view);
    return wallet.hasManagerPersonal ? wallet.managerPersonal :
      wallet.earnedResidual+wallet.giftResidual;
  }

  static Future<void> performStoreCheckoutCandidate(String originalId,String frameId) async {
    if(ordinarySparkStoreRequested){
      if(!ordinarySparkStoreControls)throw StateError('store-spark-scope-held');
      return _purchaseOrdinarySparkFrame(originalId,frameId);
    }
    final ordinary=await _ordinaryButtonCommand({'type':'buy-frame','frameId':frameId},
      originalId:originalId);
    if(ordinary!=null){
      if(ordinary['frameId']!=frameId || ordinary['replayed'] is! bool){
        throw const DedaPrivateDataConflict();
      }
      return;
    }
    if (!storeCheckoutCandidateEnabled) {
      throw StateError('store-central-spend-authority-held');
    }
    if(!RegExp(r'^FRAME_(03|0[5-9]|1[0-6])$').hasMatch(frameId)) {
      throw ArgumentError('unknown-paid-frame');
    }
    if(storeDirectCandidateEnabled)await _refreshStoreWalletCandidate(originalId);
    final opening=await readStoreProfile(originalId), current=_intent();
    void check(){if(!current())throw const DedaPrivateDataStale();opening.requireCurrent();}
    await _io.verifyOwner(uid,uid,check);
    final db=FirebaseFirestore.instanceFor(app:Firebase.app());
    final base=db.doc('deda_lab_uid_authority/$uid');
    await db.runTransaction<void>((tx) async {
      check();
      final p=await tx.get(base);
      final i=await tx.get(base.collection('inventory').doc('current'));
      final a=await tx.get(base.collection('account').doc('current'));
      check();
      for(final row in [p,i,a]){
        if(!row.exists || row.metadata.isFromCache || row.metadata.hasPendingWrites) {
          throw const DedaPrivateDataConflict();
        }
      }
      final fresh=DedaStage04ProfileView.fromProtected(
        DedaStage03ProtectedSnapshot.decode(expectedUid:uid,
          progress:p.data(),inventory:i.data(),account:a.data()));
      if(fresh.originalId!=originalId)throw const DedaPrivateDataStale();
      if(fresh.verifiedPaidFrameIds.contains(frameId))return;
      if(storeDirectCandidateEnabled){
        final w=await tx.get(base.collection('wallet').doc('current'));
        final gift=await tx.get(db.doc('deda_diamond_gift_balances/$originalId'));
        final native=await tx.get(db.doc('deda_native_account_cosmetics/$originalId'));
        check();
        for(final row in [w,gift,native]){
          if(!row.exists||row.metadata.isFromCache||row.metadata.hasPendingWrites) {
            throw const DedaPrivateDataConflict();
          }
        }
        final wallet=DedaStage04PersonalWallet.decode(w.data()!,fresh);
        Map<String,dynamic>? personal;
        if(wallet.hasManagerPersonal){
          final m=await tx.get(db.doc('deda_gm_personal_diamond_wallets/$uid'));
          check();
          if(!m.exists||m.metadata.isFromCache||m.metadata.hasPendingWrites) {
            throw const DedaPrivateDataConflict();
          }
          personal=m.data()!;
        }
        final writes=DedaStage04StoreDirectRows.prepare(profile:fresh,frameId:frameId,
          walletRow:w.data()!,gift:gift.data()!,personal:personal,native:native.data()!,
          createdMs:DateTime.now().millisecondsSinceEpoch);
        check();
        for(final entry in writes.entries){tx.set(db.doc(entry.key),entry.value);}
        return;
      }
      final plan=await tx.get(base.collection('storeCheckoutPlans').doc(frameId));
      check();
      if(!plan.exists || plan.metadata.isFromCache || plan.metadata.hasPendingWrites) {
        throw StateError('store-exact-approval-held');
      }
      final approved=plan.data()!;
      if(approved.length!=9 || approved['format']!=1 || approved['uid']!=uid ||
          approved['originalId']!=originalId || approved['frameId']!=frameId ||
          approved['cost']!=1000 || approved['progressRevision']!=fresh.progressRevision ||
          approved['inventoryRevision']!=fresh.inventoryRevision ||
          approved['accountRevision']!=fresh.accountRevision || approved['rows'] is! List) {
        throw const DedaPrivateDataConflict();
      }
      final rows=approved['rows'] as List;
      final root=base.path,revision=fresh.inventoryRevision+1;
      final mandatory=<String>{
        '$root/inventory/current','$root/inventorySources/current',
        '$root/inventoryHistory/$revision','$root/wallet/current',
        '$root/framePurchases/$frameId',
        'deda_lab_frame_receipts/$originalId/frames/$frameId',
        'deda_lab_owned_frames/$originalId/frames/$frameId',
        'deda_native_account_cosmetics/$originalId',
      };
      final allowed=<String>{...mandatory,root,
        'deda_diamond_gift_balances/$originalId',
        'deda_gm_personal_diamond_wallets/$uid'};
      final seen=<String>{},writes=<String,Map<String,dynamic>>{};
      final eventKeys=<String>{},receiptKeys=<String>{};
      if(rows.length<9 || rows.length>12)throw const FormatException('store-plan-size');
      for(final row in rows){
        if(row is! Map || row.length!=3 || !row.containsKey('before') ||
            row['p'] is! String || row['after'] is! Map) {
          throw const FormatException('store-plan-row');
        }
        final path=row['p'] as String;
        if(!seen.add(path))throw const FormatException('store-plan-duplicate');
        final data=Map<String,dynamic>.from(row['after'] as Map);
        if(!allowed.contains(path)){
          final event=RegExp('^$root/events/([a-f0-9]{64})\$').firstMatch(path);
          final receipt=RegExp('^$root/receipts/([a-f0-9]{64})\$').firstMatch(path);
          if(event!=null){eventKeys.add(event.group(1)!);}
          else if(receipt!=null){receiptKeys.add(receipt.group(1)!);}
          else {throw const FormatException('store-plan-path');}
        }
        writes[path]=data;
      }
      if(!seen.containsAll(mandatory) || eventKeys.length!=receiptKeys.length ||
          !eventKeys.containsAll(receiptKeys) || eventKeys.length>1 ||
          (seen.contains(root)!=eventKeys.isNotEmpty)) {
        throw const FormatException('store-plan-incomplete');
      }
      final audit=writes['$root/framePurchases/$frameId']!;
      if(audit['uid']!=uid || audit['originalId']!=originalId ||
          audit['frameId']!=frameId || audit['cost']!=1000) {
        throw const FormatException('store-plan-audit');
      }
      check();
      // The separately emulator-tested exact before/after rules enforce every
      // target document and the all-or-nothing ring. This is not a generic
      // writer: only the protected approval for this frame may be submitted.
      for(final entry in writes.entries){tx.set(db.doc(entry.key),entry.value);}
    });
    check();
    final confirmed=await readStoreProfile(originalId);
    check();
    if(!confirmed.requireCurrent().verifiedPaidFrameIds.contains(frameId)) {
      throw StateError('store-purchase-not-confirmed');
    }
  }

  static Future<DedaStage04ProfileRead> readStoreProfile(String originalId) async {
    if (!storeLabMode) throw StateError('store-lab-disabled');
    final p = await readProfile();
    if (p.requireCurrent().originalId != originalId) {
      throw const DedaPrivateDataStale();
    }
    return p;
  }

  static Future<DedaStage04AppearanceRead> readStoreFreeCard(String originalId) async {
    final p = await readStoreProfile(originalId);
    return readAppearance(p);
  }

  static Future<DedaPrivateDataResult> saveStoreFreeCard(
      DedaStage04AppearanceRead opening,String originalId,String choice) async {
    if (!storeLabMode || opening.requireCurrent().originalId != originalId) {
      throw const DedaPrivateDataStale();
    }
    final current = _intent();
    final fresh = await readStoreProfile(originalId);
    if (!current() || fresh.requireCurrent().uid != opening.requireCurrent().uid) {
      throw const DedaPrivateDataStale();
    }
    final payload = DedaStage04FreeCardChoice.apply(opening._revision.payload!,choice);
    return _sync.backup(account:uid,original:uid,payload:payload,
      expectedBase:opening._revision,isCurrent:(){
        if (!current()) return false;
        try { opening.requireCurrent(); fresh.requireCurrent(); return true; }
        catch (_) { return false; }
      });
  }

  /// Both lists share the same existing UID private journal. Never convert
  /// a missing or malformed list into an empty list.
  static Future<DedaStage04PlacesRead> readProfilePlaces(
      DedaStage04ProfileRead profile, String Function(String) keyOf) async {
    profile.requireCurrent();
    final current=_intent(), result=await restore();
    if(!current()) throw const DedaPrivateDataStale();
    profile.requireCurrent();
    if(result.status!=DedaPrivateDataStatus.saved) {
      throw StateError('stage04-profile-places-not-confirmed');
    }
    return DedaStage04PlacesRead._(profile,DedaStage04PlaceData.fromRevision(result.revision,keyOf));
  }

  /// Original user-initiated private action, guarded by the opening
  /// revision. No monetary, role, map or authoritative document is written.
  static Future<DedaPrivateDataResult> saveProfilePlace(
      DedaStage04PlacesRead opening, String raw, String Function(String) keyOf,
      {bool? favorite, bool recordRecent=false}) async {
    final current=_intent(), data=opening.requireCurrent();
    final payload=data.prepare(raw,keyOf:keyOf,favorite:favorite,recordRecent:recordRecent);
    bool valid(){
      if(!current()) return false;
      try { opening.requireCurrent(); return true; } catch(_) { return false; }
    }
    if(!valid()) throw const DedaPrivateDataStale();
    // The existing compare-and-set path also handles identical payloads.
    return _sync.backup(account:uid,original:uid,payload:payload,
      expectedBase:data.revision,isCurrent:valid);
  }

  void _check(String account, [String? original]) {
    final ordinary = _ordinaryJournal;
    if (ordinary != null) {
      DedaSectionOperationContext.checkCurrent();
      DedaAuthRuntime.checkSnapshot(ordinary);
      final current = FirebaseAuth.instance.currentUser;
      if (current == null || current.isAnonymous ||
          current.uid != ordinary.uid || account != ordinary.uid ||
          (original != null && original != ordinary.uid)) {
        throw const DedaPrivateDataStale();
      }
      return;
    }
    if (!_matches() || account != uid || (original != null && original != uid)) {
      throw const DedaPrivateDataStale();
    }
  }

  String _key(String account) => 'deda_stage03_lab_uid_journal_v1_$account';
  DocumentReference<Map<String, dynamic>> _head(String account) {
    _check(account);
    return FirebaseFirestore.instanceFor(app: Firebase.app())
        .doc('deda_lab_uid_private/$account');
  }

  @override
  String newMutationId() {
    final rng = Random.secure();
    return List.generate(24, (_) => rng.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  }
  @override
  Future<String?> readJournal(String account) async {
    _check(account);
    final prefs = await SharedPreferences.getInstance();
    _check(account);
    return prefs.getString(_key(account));
  }
  @override
  Future<void> writeJournal(String account, String text) async {
    _check(account);
    final prefs = await SharedPreferences.getInstance();
    _check(account);
    if (!await prefs.setString(_key(account), text)) throw StateError('journal-write-failed');
    _check(account);
  }
  @override
  Future<void> preserveJournal(String account, String text) async {
    _check(account);
    final prefs = await SharedPreferences.getInstance();
    _check(account);
    if (!await prefs.setString('${_key(account)}_archive_${newMutationId()}', text)) {
      throw StateError('journal-preserve-failed');
    }
    _check(account);
  }
  @override
  Future<void> verifyOwner(String account, String original, void Function() check) async {
    check(); _check(account, original);
    final ordinary = _ordinaryJournal;
    if (ordinary != null) {
      final home = await readGoogleHome(ordinary);
      check(); _check(account, original);
      if (home.uid != account) throw const DedaPrivateDataStale();
      return;
    }
    final snapshot = await DedaStage02LabSingleUid.verifyServer(expectedUid: uid);
    check(); _check(account, original);
    DedaAuthRuntime.checkSnapshot(snapshot);
  }

  DedaPrivateDataRevision _decode(DocumentSnapshot<Map<String, dynamic>> snap) =>
      _decodeRevisionForUid(snap, _ordinaryJournal?.uid ?? uid);

  static DedaPrivateDataRevision _decodeRevisionForUid(
    DocumentSnapshot<Map<String, dynamic>> snap, String expectedUid,
  ) {
    if (snap.metadata.isFromCache || snap.metadata.hasPendingWrites) {
      throw StateError('server-revision-required');
    }
    if (!snap.exists) return const DedaPrivateDataRevision(0, null, null);
    final d = snap.data();
    const fields = {'format','uid','version','mutationId','payload','updatedAt'};
    if (d == null || d.length != fields.length || !fields.every(d.containsKey) ||
        d['format'] != 1 || d['uid'] != expectedUid || d['version'] is! int ||
        d['mutationId'] is! String || d['payload'] is! String || d['updatedAt'] is! Timestamp) {
      throw const FormatException('invalid-lab-revision');
    }
    final revision = DedaPrivateDataRevision(d['version'] as int,
      d['mutationId'] as String, DedaPrivateDataPayload.decode(d['payload'] as String, uidScoped: true));
    revision.validate();
    return revision;
  }
  @override
  Future<DedaPrivateDataRevision> readServer(String account, String original, void Function() check) async {
    check(); _check(account, original);
    final snap = await _head(account).get(const GetOptions(source: Source.server))
        .timeout(const Duration(seconds: 15));
    check(); _check(account, original);
    return _decode(snap);
  }
  @override
  Future<DedaPrivateDataRevision> compareAndSet(String account, String original,
      int baseVersion, String mutationId, DedaPrivateDataPayload payload, void Function() check) async {
    check(); _check(account, original);
    final ref = _head(account);
    final receipt = ref.collection('versions').doc(mutationId);
    final db = FirebaseFirestore.instanceFor(app: Firebase.app());
    await db.runTransaction<void>((tx) async {
      check(); _check(account, original);
      final old = _decode(await tx.get(ref));
      check(); _check(account, original);
      if (old.mutationId == mutationId) {
        if (old.payload?.encode() != payload.encode()) throw const FormatException('replay-mismatch');
        return;
      }
      if (old.version != baseVersion) throw const DedaPrivateDataConflict();
      final prior = await tx.get(receipt);
      check(); _check(account, original);
      if (prior.exists) throw const DedaPrivateDataConflict();
      final data = <String,dynamic>{'format': 1, 'uid': account, 'version': baseVersion+1,
        'mutationId': mutationId, 'payload': payload.encode(), 'updatedAt': FieldValue.serverTimestamp()};
      tx.set(ref,data); tx.set(receipt,data);
    });
    // No outer timeout/retry of a mutation. Read actual committed revision.
    check(); _check(account, original);
    return readServer(account, original, check);
  }
}



/// Existing private journal with a scoped lease. This does not admit a user
/// to purchases, task rewards, game scores, ownership or administration.
class DedaStage03GoogleJournal {
  DedaStage03GoogleJournal._(this._session, this._io);
  final DedaAuthSnapshot _session;
  final DedaStage03LabStorage _io;
  late final _sync = DedaPrivateDataSync.uidScoped(_io);
  String get _uid => _session.uid!;

  bool get isCurrent {
    try {
      _io._check(_uid, _uid);
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<DedaPrivateDataResult> restore() => _sync.restore(
    account: _uid, original: _uid, isCurrent: () => isCurrent,
  );

  Future<DedaPrivateDataResult> backup(
    DedaPrivateDataPayload payload, DedaPrivateDataRevision opening, {
    bool Function()? routeCurrent,
  }) => _sync.backup(
    account: _uid, original: _uid, payload: payload,
    expectedBase: opening, isCurrent: () => isCurrent && (routeCurrent?.call() ?? true),
  );
}


/// A health response only admits the candidate protocol, never a UID or
/// permission. The configured lab callable must still enforce each command.
bool isDedaOrdinarySignedSectionReady(Object? raw) {
  if(raw is! Map || raw.length!=4 || raw['format']!=1 ||
      raw['projectId']!='deda-qa-uid-lab-20261108' ||
      raw['mode']!='ordinary-google-protected' || raw['commands'] is! List){
    return false;
  }
  final commands=raw['commands'] as List;
  const exact={'friend','wallet-balance','buy-frame','claim-gift'};
  return commands.length==exact.length && exact.every(commands.contains);
}

/// Fixed loopback only. The server must be started explicitly alongside
/// the isolated Auth/Firestore emulators. No retry or cross-origin redirect.
Future<Map<String,dynamic>> sendDedaOrdinaryDebugCommand(
  String token, Map<String,Object?> command,
) async {
  if(!kDebugMode) throw StateError('ordinary-google-qa-debug-only');
  final client=HttpClient();
  client.findProxy=(_)=>'DIRECT';
  client.connectionTimeout=const Duration(seconds:4);
  try {
    final request=await client.postUrl(Uri.parse('http://127.0.0.1:8764/section-command'));
    request.followRedirects=false;
    request.headers.set(HttpHeaders.authorizationHeader,'Bearer $token');
    request.headers.contentType=ContentType.json;
    request.write(jsonEncode(command));
    final response=await request.close().timeout(const Duration(seconds:18));
    final bytes=<int>[];
    await for(final chunk in response.timeout(const Duration(seconds:4))){
      bytes.addAll(chunk);
      if(bytes.length>12000)throw const DedaPrivateDataConflict();
    }
    if(response.statusCode!=200)throw StateError('ordinary-google-command-held');
    final decoded=jsonDecode(utf8.decode(bytes));
    if(decoded is! Map<String,dynamic>)throw const DedaPrivateDataConflict();
    return decoded;
  } finally { client.close(force:true); }
}
