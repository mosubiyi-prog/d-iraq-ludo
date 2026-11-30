import 'dart:async';
import 'dart:convert';
import 'deda_step2_local_places_settings_evidence.dart';

/// Original navigation choices in the existing UID journal, never permissions
/// or role data. Defaults apply only when no navigation preferences exist yet.
class DedaStage04SettingsData {
  static const defaults = <String,Object?>{
    'deda_voice_enabled_v1':true, 'deda_speech_rate_v1':0.45,
    'deda_default_travel_mode_v1':'car', 'deda_default_map_style_v1':'normal',
  };
  static void validate(String key,Object? value) {
    final valid = switch(key) {
      'deda_voice_enabled_v1' => value is bool,
      'deda_speech_rate_v1' => value is double && value.isFinite && value >= 0.35 && value <= 0.65,
      'deda_default_travel_mode_v1' => const {'walking','motorcycle','car','truck'}.contains(value),
      'deda_default_map_style_v1' => const {'normal','satellite','hybrid'}.contains(value),
      'deda_language_v1' => const {'ar','en'}.contains(value),
      _ => false,
    };
    if (!valid) throw const FormatException('settings-original-choice-required');
  }
  static Map<String,Object?> read(DedaPrivateDataRevision revision) {
    revision.validate();
    final fields=revision.payload?.fields ?? const <String,Object?>{};
    final count=defaults.keys.where(fields.containsKey).length;
    if (count!=0 && count!=defaults.length) throw const FormatException('settings-partial-record');
    final result=<String,Object?>{...defaults,'deda_language_v1':'ar',
      for(final key in DedaPrivateDataPayload.uidPreferenceKeys)
        if(fields.containsKey(key)) key:fields[key]};
    // Earlier UID journals preserved legacy display values byte-for-byte.
    // Convert only recognized display preferences at the UI read boundary;
    // never change the archived record, owner, or authority.
    final rate=result['deda_speech_rate_v1'];
    if (rate is double && rate.isFinite && rate>=0.1 && rate<=2.0) {
      result['deda_speech_rate_v1']=rate.clamp(0.35,0.65).toDouble();
    }
    if (result['deda_default_travel_mode_v1']=='driving') {
      result['deda_default_travel_mode_v1']='car';
    }
    for(final entry in result.entries) { validate(entry.key,entry.value); }
    return Map.unmodifiable(result);
  }
  static DedaPrivateDataPayload change(DedaPrivateDataRevision opening,String key,Object? value) {
    validate(key,value);
    final display=read(opening);
    return DedaPrivateDataPayload({
      ...display,...?opening.payload?.fields,key:value,
    },uidScoped:true);
  }
}

/// An owner-selected cosmetic preference, not a grant or a public profile.
/// The caller must verify a paid frame against the separate protected inventory.
class DedaStage04Appearance {
  DedaStage04Appearance({required this.avatar, required this.frame,
      required this.background}) {
    if (avatar < 0 || avatar > 8 || background < 0 || background > 8 ||
        !RegExp(r'^(free_[0-5]|FRAME_(03|0[5-9]|1[0-6]))$').hasMatch(frame)) {
      throw const FormatException('invalid-profile-appearance');
    }
  }
  static const key = 'profileAppearance';
  final int avatar, background;
  final String frame;
  bool get paid => frame.startsWith('FRAME_');
  String encode() => jsonEncode({'avatar':avatar,'frame':frame,'background':background});
  static DedaStage04Appearance decode(Object? raw) {
    if (raw is! String) throw const FormatException('invalid-profile-appearance');
    final d = jsonDecode(raw);
    if (d is! Map || d.length != 3 || d['avatar'] is! int ||
        d['frame'] is! String || d['background'] is! int) {
      throw const FormatException('invalid-profile-appearance');
    }
    return DedaStage04Appearance(avatar:d['avatar'] as int,
        frame:d['frame'] as String, background:d['background'] as int);
  }
  void requireOwned(Set<String> verified) {
    if (paid && !verified.contains(frame)) {
      throw const FormatException('unowned-profile-frame');
    }
  }
  int frameStyle(String? Function(int) paidIdAt) {
    if (!paid) return int.parse(frame.substring(5));
    for (var style=6; style<=18; style++) {
      if (paidIdAt(style)==frame) return style;
    }
    throw const FormatException('missing-original-frame-style');
  }
  static DedaStage04Appearance fromStyles({required int avatar, required int frameStyle,
      required int background, required String? Function(int) paidIdAt}) {
    final id = frameStyle >= 0 && frameStyle <= 5 ? 'free_$frameStyle'
        : frameStyle >= 6 && frameStyle <= 18 ? paidIdAt(frameStyle) : null;
    if (id == null) throw const FormatException('missing-original-frame-style');
    return DedaStage04Appearance(avatar:avatar,frame:id,background:background);
  }
}

/// Four existing free decorative cards. This preference never grants an ID,
/// paid item, money or administrative rights.
class DedaStage04FreeCardChoice {
  static const key = 'storeFreeCardChoice';
  static const styles = {'gold','diamond','royal','pink'};
  static String decode(Object? value) {
    if (value is! String || !styles.contains(value)) {
      throw const FormatException('invalid-free-card-choice');
    }
    return value;
  }
  static DedaPrivateDataPayload apply(DedaPrivateDataPayload old,String choice) =>
      DedaPrivateDataPayload({...old.fields,key:decode(choice)},uidScoped:true);
}

/// Nonfinancial records only. Native JSON text and malformed legacy entries
/// remain byte-for-byte intact; no wallet, role, ID ownership or reward enters.
class DedaPrivateDataPayload {
  DedaPrivateDataPayload(Map<String, Object?> fields, {bool uidScoped = false})
      : fields = Map<String, Object?>.unmodifiable({
          for (final entry in (jsonDecode(jsonEncode(fields)) as Map<String, dynamic>).entries)
            entry.key: entry.value is List ? List<Object?>.unmodifiable(entry.value as List) : entry.value,
        }) {
    for (final entry in this.fields.entries) {
      if (!validKey(entry.key, uidScoped: uidScoped)) throw const FormatException('unsupported-private-data-key');
      final value = entry.value;
      if (entry.key == DedaStage04FreeCardChoice.key) {
        DedaStage04FreeCardChoice.decode(value);
        continue;
      }
      if (entry.key == DedaStage04Appearance.key) {
        DedaStage04Appearance.decode(value);
        continue;
      }
      if (uidPreferenceKeys.contains(entry.key)) {
        if (value != null && DedaStep2LocalPlacesSettingsReader.inspectRawValue(entry.key, value) !=
            DedaStep2LocalSourceStatus.capturedUntrusted) {
          throw const FormatException('invalid-uid-display-preference');
        }
        continue;
      }
      final list = const {'favorites', 'recent', 'quizSeen'}.contains(entry.key) || entry.key.startsWith('quiz:ids:');
      final boolean = entry.key.startsWith('quiz:completed:');
      if (value != null && (list ? !(value is List && value.every((v) => v is String))
          : boolean ? value is! bool : value is! String)) {
        throw const FormatException('invalid-private-data-value');
      }
    }
    if (utf8.encode(encode()).length > 200000) {
      throw const FormatException('private-data-too-large');
    }
  }
  final Map<String, Object?> fields;
  // Existing display-only preferences; no roles, permissions, device secrets,
  // location permission, ownership, or monetary data. Legacy scopes stay closed.
  static const uidPreferenceKeys = <String>{
    'deda_language_v1', 'deda_voice_enabled_v1', 'deda_speech_rate_v1',
    'deda_default_travel_mode_v1', 'deda_default_map_style_v1',
  };
  // Private map drafts and progress only. None is evidence of published-place
  // ownership, an admin role, a completed task, or a financial entitlement.
  static const uidMapPrivateKeys = <String>{
    'map:ownerDraft', 'map:ownerPlaceId', 'map:ownerPendingEditId',
    'map:ownerSubmittedSnapshot', 'map:ownerTheme', 'map:tripProgress',
  };
  static bool validKey(String key, {bool uidScoped = false}) =>
      (uidScoped && (uidPreferenceKeys.contains(key) || uidMapPrivateKeys.contains(key) || key == DedaStage04Appearance.key || key == DedaStage04FreeCardChoice.key)) ||
      const {'favorites', 'recent', 'personalPlaces', 'contactDraft', 'quizSeen'}.contains(key) ||
      RegExp(r'^quiz:(ids|progress|completed):[0-9]{4}-[0-9]{2}-[0-9]{2}$').hasMatch(key);
  String encode() {
    final names = fields.keys.toList()..sort();
    return jsonEncode({for (final key in names) key: fields[key]});
  }
  static DedaPrivateDataPayload decode(String text, {bool uidScoped = false}) {
    final value = jsonDecode(text);
    if (value is! Map<String, dynamic>) throw const FormatException('invalid-private-data-payload');
    return DedaPrivateDataPayload(value, uidScoped: uidScoped);
  }
}

class DedaPrivateDataRevision {
  const DedaPrivateDataRevision(this.version, this.mutationId, this.payload);
  final int version;
  final String? mutationId;
  final DedaPrivateDataPayload? payload;
  void validate() {
    if (version < 0 || version > 9007199254740990 ||
        (version == 0 && (mutationId != null || payload != null)) ||
        (version > 0 && (payload == null || mutationId == null ||
          !RegExp(r'^[a-f0-9]{48}$').hasMatch(mutationId!)))) {
      throw const FormatException('invalid-private-data-revision');
    }
  }
}
class DedaPrivateDataConflict implements Exception { const DedaPrivateDataConflict(); }
class DedaPrivateDataStale implements Exception { const DedaPrivateDataStale(); }
enum DedaPrivateDataStatus { saved, pending, conflict, absent }
class DedaPrivateDataResult {
  const DedaPrivateDataResult(this.status, this.revision);
  final DedaPrivateDataStatus status;
  final DedaPrivateDataRevision revision;
}
abstract class DedaPrivateDataIo {
  Future<String?> readJournal(String account);
  Future<void> writeJournal(String account, String text);
  Future<void> preserveJournal(String account, String text);
  Future<void> verifyOwner(String account, String original, void Function() check);
  Future<DedaPrivateDataRevision> readServer(String account, String original, void Function() check);
  Future<DedaPrivateDataRevision> compareAndSet(String account, String original,
      int baseVersion, String mutationId, DedaPrivateDataPayload payload, void Function() check);
  String newMutationId();
}

class _PrivateJournal {
  _PrivateJournal(this.base, {this.pendingId, this.pending});
  DedaPrivateDataRevision base;
  String? pendingId;
  DedaPrivateDataPayload? pending;
  String encode(String account, String original) => jsonEncode({
    'format': 1, 'account': account, 'original': original,
    'version': base.version, 'mutationId': base.mutationId, 'payload': base.payload?.encode(),
    'pendingId': pendingId, 'pending': pending?.encode(),
  });
  static _PrivateJournal decode(String text, String account, String original, {required bool uidScoped}) {
    final d = jsonDecode(text);
    const keys = {'format', 'account', 'original', 'version', 'mutationId', 'payload', 'pendingId', 'pending'};
    if (d is! Map || d.length != keys.length || !keys.every(d.containsKey) ||
        d['format'] != 1 || d['account'] != account || d['original'] != original ||
        d['version'] is! int || (d['mutationId'] != null && d['mutationId'] is! String) ||
        (d['payload'] != null && d['payload'] is! String) ||
        (d['pending'] != null && d['pending'] is! String) ||
        ((d['pending'] == null) != (d['pendingId'] == null)) ||
        (d['pendingId'] != null && (d['pendingId'] is! String ||
          !RegExp(r'^[a-f0-9]{48}$').hasMatch(d['pendingId'] as String)))) {
      throw const FormatException('invalid-private-data-journal');
    }
    final base = DedaPrivateDataRevision(d['version'] as int, d['mutationId'] as String?,
        d['payload'] == null ? null : DedaPrivateDataPayload.decode(d['payload'] as String, uidScoped: uidScoped));
    base.validate();
    return _PrivateJournal(base, pendingId: d['pendingId'] as String?,
        pending: d['pending'] == null ? null : DedaPrivateDataPayload.decode(d['pending'] as String, uidScoped: uidScoped));
  }
}

/// One journal and lane per account. A failed response retains the same request
/// ID. An old handset cannot overwrite a newer revision or resurrect deletions.
/// This class never applies records to native preferences; the caller must first
/// obtain a verified restore and preserve existing local records separately.
class DedaPrivateDataSync {
  DedaPrivateDataSync(this.io) : _uidScope = false;
  /// Opt-in for a proven UID owner; the IO must independently enforce Auth.
  /// The legacy phone/original-ID callers retain their exact existing behavior.
  DedaPrivateDataSync.uidScoped(this.io) : _uidScope = true;
  final bool _uidScope;
  final DedaPrivateDataIo io;
  final Map<String, Future<void>> _lanes = {};
  Future<T> _run<T>(String account, String original, bool Function() current,
      Future<T> Function(void Function() check) action) async {
    final valid = _uidScope
        ? RegExp(r'^[A-Za-z0-9_-]{20,128}$').hasMatch(account) && original == account
        : RegExp(r'^[0-9]+$').hasMatch(account) &&
          RegExp(r'^@DEDA-[A-Z0-9]{6}$').hasMatch(original);
    if (!valid) {
      throw ArgumentError('invalid-private-data-account');
    }
    void check() { if (!current()) throw const DedaPrivateDataStale(); }
    check();
    final before = _lanes[account], complete = Completer<void>();
    _lanes[account] = complete.future;
    try {
      if (before != null) await before;
      check();
      return await action(check);
    } finally {
      complete.complete();
      if (identical(_lanes[account], complete.future)) _lanes.remove(account);
    }
  }
  Future<_PrivateJournal> _journal(String account, String original, void Function() check) async {
    final text = await io.readJournal(account); check();
    return text == null ? _PrivateJournal(const DedaPrivateDataRevision(0, null, null))
        : _PrivateJournal.decode(text, account, original, uidScoped: _uidScope);
  }
  Future<void> _save(String account, String original, _PrivateJournal journal,
      void Function() check) async {
    check(); final text = journal.encode(account, original);
    _PrivateJournal.decode(text, account, original, uidScoped: _uidScope);
    await io.writeJournal(account, text); check();
  }
  Future<DedaPrivateDataResult> backup({required String account, required String original,
      required DedaPrivateDataPayload payload, required bool Function() isCurrent,
      DedaPrivateDataRevision? expectedBase}) =>
    _run(account, original, isCurrent, (check) async {
      final journal = await _journal(account, original, check);
      // A screen opened at revision N cannot replace fields from a later
      // revision, even if another save on this device advanced the journal.
      if (expectedBase != null) {
        if (!_uidScope) throw ArgumentError('expected-base-requires-uid');
        expectedBase.validate();
        if (journal.base.version != expectedBase.version ||
            journal.base.mutationId != expectedBase.mutationId ||
            journal.base.payload?.encode() != expectedBase.payload?.encode()) {
          return DedaPrivateDataResult(DedaPrivateDataStatus.conflict, journal.base);
        }
      }
      // Recheck scope before recording any local intent, including constructed payloads.
      DedaPrivateDataPayload.decode(payload.encode(), uidScoped: _uidScope);
      // Do not create a new request ID for an unchanged uncertain save.
      // In UID mode never replace an unresolved mutation with another one.
      // Explicit restore/reconciliation retains the earlier local journal.
      if (_uidScope && journal.pending != null &&
          journal.pending!.encode() != payload.encode()) {
        return DedaPrivateDataResult(DedaPrivateDataStatus.conflict, journal.base);
      }
      if (journal.pending?.encode() != payload.encode()) {
        if (journal.pending != null) {
          await io.preserveJournal(account, journal.encode(account, original)); check();
        }
        journal.pending = payload; journal.pendingId = io.newMutationId();
        await _save(account, original, journal, check);
      }
      try {
        await io.verifyOwner(account, original, check); check();
        final remote = await io.readServer(account, original, check); check(); remote.validate();
        if (remote.mutationId == journal.pendingId) {
          if (remote.payload?.encode() != journal.pending!.encode()) {
            throw const FormatException('private-data-replay-conflict');
          }
          journal.base = remote; journal.pending = null; journal.pendingId = null;
          await _save(account, original, journal, check);
          return DedaPrivateDataResult(DedaPrivateDataStatus.saved, remote);
        }
        if (remote.version != journal.base.version ||
            remote.mutationId != journal.base.mutationId ||
            remote.payload?.encode() != journal.base.payload?.encode()) {
          return DedaPrivateDataResult(DedaPrivateDataStatus.conflict, remote);
        }
        final next = await io.compareAndSet(account, original, journal.base.version,
            journal.pendingId!, journal.pending!, check); check(); next.validate();
        if (next.version != journal.base.version + 1 || next.mutationId != journal.pendingId ||
            next.payload?.encode() != journal.pending!.encode()) {
          throw const FormatException('private-data-write-not-confirmed');
        }
        journal.base = next; journal.pendingId = null; journal.pending = null;
        await _save(account, original, journal, check);
        return DedaPrivateDataResult(DedaPrivateDataStatus.saved, next);
      } on DedaPrivateDataConflict {
        check(); return DedaPrivateDataResult(DedaPrivateDataStatus.conflict, journal.base);
      } on DedaPrivateDataStale { rethrow; }
      on FormatException { rethrow; }
      catch (_) {
        check(); return DedaPrivateDataResult(DedaPrivateDataStatus.pending, journal.base);
      }
    });
  Future<DedaPrivateDataResult> restore({required String account, required String original,
      required bool Function() isCurrent, bool discardPending = false}) =>
    _run(account, original, isCurrent, (check) async {
      final journal = await _journal(account, original, check);
      await io.verifyOwner(account, original, check); check();
      final remote = await io.readServer(account, original, check); check(); remote.validate();
      if (remote.version == 0) {
        if (_uidScope && journal.base.version > 0) {
          throw const FormatException('private-data-server-regressed');
        }
        if (_uidScope && journal.pending != null) {
          if (!discardPending) return DedaPrivateDataResult(DedaPrivateDataStatus.conflict,remote);
          await io.preserveJournal(account,journal.encode(account,original)); check();
          journal.base = remote; journal.pending = null; journal.pendingId = null;
          await _save(account,original,journal,check);
        }
        return DedaPrivateDataResult(DedaPrivateDataStatus.absent, remote);
      }
      DedaPrivateDataPayload.decode(remote.payload!.encode(), uidScoped: _uidScope);
      if (remote.version < journal.base.version || (remote.version == journal.base.version &&
          (remote.mutationId != journal.base.mutationId ||
            remote.payload?.encode() != journal.base.payload?.encode()))) {
        throw const FormatException('private-data-server-regressed');
      }
      if (journal.pending != null && !discardPending) {
        return DedaPrivateDataResult(DedaPrivateDataStatus.conflict, remote);
      }
      // Even a deliberate replacement retains the previous local intent.
      await io.preserveJournal(account, journal.encode(account, original)); check();
      journal.base = remote; journal.pending = null; journal.pendingId = null;
      await _save(account, original, journal, check);
      return DedaPrivateDataResult(DedaPrivateDataStatus.saved, remote);
    });
}
