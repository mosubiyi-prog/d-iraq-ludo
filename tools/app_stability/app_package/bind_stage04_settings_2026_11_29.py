"""04/09: bind existing settings to the existing protected UID journal only."""
import argparse
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'tools/app_stability'))
from bind_stage2_tasks_quiz_2026_11_24 import one, region
from bind_auth_runtime import body_range
from bind_stage2_settings_2026_11_24 import SETTERS, MARK as PREVIOUS
MARK='DEDA_STAGE04_SETTINGS_CENTRAL_UID'

PREFERENCES='''
  // DEDA_STAGE04_SETTINGS_CENTRAL_UID
  static DedaPrivateDataRevision? _settingsUidOpening;
  static bool Function()? _settingsUidLease;
  static void _applyUidSettings(DedaPrivateDataRevision opening) {
    final fields=DedaStage04SettingsData.read(opening);
    navigationVoiceEnabled=fields['deda_voice_enabled_v1'] as bool;
    speechRate=fields['deda_speech_rate_v1'] as double;
    defaultTravelMode=DedaTravelMode.values.byName(fields['deda_default_travel_mode_v1'] as String);
    defaultMapStyle=DedaMapStyle.values.byName(fields['deda_default_map_style_v1'] as String);
    DedaLanguageState.current=fields['deda_language_v1']=='en' ? DedaLanguage.en : DedaLanguage.ar;
  }
  static Future<void> loadUidSettings({bool reload=false}) async {
    final current=DedaStage03LabStorage.captureSettingsIntent();
    _settingsUidOpening=null;
    final opening=await DedaStage03LabStorage.readSettings(reload:reload);
    if(!current()) throw const DedaPrivateDataStale();
    _applyUidSettings(opening);
    _settingsUidOpening=opening; _settingsUidLease=current;
  }
  static Future<void> _saveUidSetting(String key,Object? value) async {
    DedaStage04SettingsData.validate(key,value);
    final current=DedaStage03LabStorage.captureSettingsIntent();
    final previous=_navigationSettingsTail;
    final release=Completer<void>(); _navigationSettingsTail=release.future;
    try {
      await previous;
      final opening=_settingsUidOpening, lease=_settingsUidLease;
      if(opening==null || lease==null || !current() || !lease()) {
        throw const DedaPrivateDataStale();
      }
      final saved=await DedaStage03LabStorage.saveSetting(opening,key,value,
        ()=>current() && lease());
      if(!current() || !lease()) throw const DedaPrivateDataStale();
      _applyUidSettings(saved); _settingsUidOpening=saved;
    } catch (_) {
      _settingsUidOpening=null;
      rethrow;
    } finally { release.complete(); }
  }
'''

def patch_preferences(body):
    if PREVIOUS not in body or MARK in body:raise ValueError('SETTINGS_UID_REQUIRES_EXISTING_SERIAL_LANE')
    for name,param,field,value,method,key,stored in SETTERS:
        old='  static Future<void> '+name+'('+param+') =>\n'
        body=one(body,old,old+
          '      DedaStage03LabStorage.settingsLabMode\n'
          "        ? _saveUidSetting("+key+', '+stored+')\n'
          '        :\n','settings-central-setter:'+name)
    old='  static Future<void> setLanguage(DedaLanguage language) async {'
    body=one(body,old,old+'''
    if (DedaStage03LabStorage.settingsLabMode && isLoggedIn) {
      return _saveUidSetting(DedaLanguageState.prefsKey,language==DedaLanguage.en?'en':'ar');
    }''','settings-central-language-existing-setter')
    return one(body,'  static Future<void> _navigationSettingsTail = Future<void>.value();',
      PREFERENCES+'\n  static Future<void> _navigationSettingsTail = Future<void>.value();','settings-reuse-journal')

UI='''
  bool Function()? _settingsUidLease;
  bool _settingsUidReady=false, _settingsUidError=false, _settingsUidBusy=false;
  Future<void> _loadUidSettings({bool reload=false}) async {
    if(_settingsUidBusy) return;
    _settingsUidBusy=true;
    try {
      final lease=DedaStage03LabStorage.captureSettingsIntent();
      _settingsUidLease=lease;
      await DedaPreferences.loadUidSettings(reload:reload);
      if(mounted && lease()) setState(() {
        _settingsUidReady=true; _settingsUidError=false; _settingsSpeechPreview=null;
      });
    } catch (_) {
      if(mounted) setState(() { _settingsUidReady=false; _settingsUidError=true; });
    } finally { _settingsUidBusy=false; }
  }
'''

def patch_ui(body):
    if 'DEDA_STAGE2_SETTINGS_ORIGINAL_CONTROL_GUARD' not in body:raise ValueError('SETTINGS_UID_PREVIOUS_UI_REQUIRED')
    body=one(body,'  bool get _settingsCurrent => dedaSectionCurrent && DedaPreferences.isLoggedIn;',
      UI+'''  bool get _settingsCurrent => dedaSectionCurrent && DedaPreferences.isLoggedIn &&
    (!DedaStage03LabStorage.settingsLabMode || _settingsUidLease?.call()==true);''','settings-current-uid')
    body=one(body,'    super.initState();','''    super.initState();
    if(DedaStage03LabStorage.settingsLabMode) {
      try { _settingsUidLease=DedaStage03LabStorage.captureSettingsIntent(); }
      catch (_) { _settingsUidError=true; return; }
      unawaited(_loadUidSettings());
    }''','settings-init-before-original-network')
    body=one(body,'  Future<void> _saveSettingsChoice(Future<void> Function() save) async {\n    if (!_settingsCurrent || _settingsLogoutPending) return;',
      '''  Future<void> _saveSettingsChoice(Future<void> Function() save) async {
    if (!_settingsCurrent || _settingsLogoutPending ||
        (DedaStage03LabStorage.settingsLabMode && (!_settingsUidReady || _settingsUidError))) return;''','settings-no-edit-without-confirmed-read')
    a,z,_,_=body_range(body,'_saveSettingsChoice')
    part=one(body[a:z],'        setState(() {});',
      '''        setState(() {
          if(DedaStage03LabStorage.settingsLabMode) {
            _settingsUidReady=false; _settingsUidError=true;
          }
        });''','settings-no-false-save')
    body=body[:a]+part+body[z:]
    body=one(body,'    final generation = ++_settingsAdminGeneration;',
      '''    final generation = ++_settingsAdminGeneration;
    if(DedaStage03LabStorage.settingsLabMode) {
      await _refreshAdminEntryVisibilityOriginal(generation);
      return;
    }''','settings-no-historical-session-rescue')
    body=one(body,'    _settingsAdminOpening = true;',
      '''    if(DedaStage03LabStorage.settingsLabMode && !dedaIsolatedAdminIdentityEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(dedaText(
        'بوابة الإدارة المحمية تُستكمل ضمن ربط الإدارة.',
        'Protected admin access is completed with the admin integration.'))));
      return;
    }
    _settingsAdminOpening = true;''','settings-preserve-user-session-admin-hold')
    body=one(body,'  Widget build(BuildContext context) {',
      '''  Widget build(BuildContext context) {
    if(DedaStage03LabStorage.settingsLabMode) {
      if(_settingsUidLease?.call()!=true) return dedaSectionExpiredView();
      if(!_settingsUidReady || _settingsUidError) return Scaffold(
        appBar:AppBar(title:Text(dedaText('الضبط','Settings'))),
        body:Center(child:_settingsUidError ? Column(mainAxisSize:MainAxisSize.min,children:[
          Text(dedaText('تعذر تأكيد إعدادات الحساب. أعد التحميل.',
            'Account settings are unconfirmed. Reload.')),
          TextButton(onPressed:()=>_loadUidSettings(reload:true),
            child:Text(dedaText('إعادة التحميل','Reload'))),
        ]) : const CircularProgressIndicator()));
    }''','settings-reload-before-controls')
    return body

HOME='''
  bool _settingsHomeReady=false, _settingsHomeError=false;
  bool Function()? _settingsHomeLease;
  Future<void> _loadSettingsBeforeSections({bool reload=false}) async {
    try {
      final lease=DedaStage03LabStorage.captureSettingsIntent();
      _settingsHomeLease=lease;
      await DedaPreferences.loadUidSettings(reload:reload);
      if(mounted && lease()) setState(() { _settingsHomeReady=true; _settingsHomeError=false; });
    } catch (_) {
      if(mounted) setState(() { _settingsHomeReady=false; _settingsHomeError=true; });
    }
  }
'''

def patch_home(body):
    at=body.index('{')+1
    body=body[:at]+HOME+body[at:]
    body=one(body,'    super.initState();','''    super.initState();
    if(DedaStage03LabStorage.settingsLabMode) unawaited(_loadSettingsBeforeSections());''','settings-before-home-entry')
    return one(body,'  Widget build(BuildContext context) {','''  Widget build(BuildContext context) {
    if(DedaStage03LabStorage.settingsLabMode &&
        (!_settingsHomeReady || _settingsHomeLease?.call()!=true)) {
      return Scaffold(body:Center(child:_settingsHomeError ? Column(
        mainAxisSize:MainAxisSize.min,children:[
          Text(dedaText('تعذر تأكيد إعدادات الحساب. أعد المحاولة.',
            'Account settings could not be confirmed. Retry.')),
          TextButton(onPressed:()=>_loadSettingsBeforeSections(reload:true),
            child:Text(dedaText('إعادة التحميل','Reload'))),
        ]) : const CircularProgressIndicator()));
    }''','settings-no-phone-values-before-sections')

def patch_main(source):
    if MARK in source:raise ValueError('SETTINGS_UID_ALREADY_BOUND')
    for imp in ["import 'deda_stage03_lab_uid_storage_2026_11_25.dart';",
                "import 'deda_private_data_sync.dart';"]:
        if imp not in source:raise ValueError('SETTINGS_UID_EXISTING_STORAGE_REQUIRED')
    source=region(source,'class DedaPreferences ','\nclass ',patch_preferences)
    source=region(source,'class _DedaSettingsPageState ','\nclass ',patch_ui)
    return region(source,'class _HomePageState ','\nclass ',patch_home)

def bind(project):
    project=Path(project).resolve()
    if project==ROOT or ROOT in project.parents or project in ROOT.parents:raise ValueError('SETTINGS_DISPOSABLE_REQUIRED')
    path=project/'lib/main.dart'
    result=patch_main(path.read_text())
    path.write_text(result)
    # Stage04 storage is copied by earlier binders from this same source head.
    print('PASS_STAGE04_SETTINGS_FIVE_ORIGINAL_PREFERENCES_SAME_UID_JOURNAL_NO_LEGACY_RESCUE')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('project',type=Path);bind(p.parse_args().project)
