import 'dart:async';
import 'dart:convert';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'deda_private_data_sync.dart';
import 'deda_private_data_bridge.dart';
import 'deda_protected_section_entry.dart';
import 'deda_section_state.dart';
import 'deda_stage03_lab_uid_storage_2026_11_25.dart';
import 'main.dart' show DedaPreferences, dedaText;

/// Existing draft text is central; an image path is a device attachment only.
/// It must never select a coincidentally matching file on a different device.
class DedaStage04SupportDraft {
  static Map<String,dynamic> decode(String raw) {
    final data=jsonDecode(raw);
    if(data is! Map<String,dynamic> ||
       !const {'company','problem','case','photo'}.contains(data['type']) ||
       data['message'] is! String || data['name'] is! String || data['phone'] is! String ||
       data['savedAt'] is! String || DateTime.tryParse(data['savedAt'] as String)==null) {
      throw const FormatException('invalid-support-draft');
    }
    return data;
  }
  static String central(String raw) {
    final data=decode(raw);
    return jsonEncode({for(final key in ['type','name','phone','message','savedAt']) key:data[key]});
  }
}

mixin DedaStage04SupportLifetime<T extends StatefulWidget>
    on State<T>, DedaSectionState<T> {
  bool Function()? _supportLease;
  StreamSubscription<User?>? _supportAuth;
  DedaPrivateDataRevision? _supportOpening;
  bool _supportReady=false, _supportError=false;
  late final bool supportUidMode;
  static const _key='deda_contact_draft_v1';
  String get _attachmentKey=>'$_key:uid:${DedaStage03LabStorage.uid}:attachments';

  @override
  bool get dedaSectionCurrent=>super.dedaSectionCurrent &&
    (!supportUidMode || (dedaProtectedSectionEntryEnabled && _supportLease?.call()==true));

  @override
  void initState() {
    // Initialize before super: the existing section mixin may inspect current.
    supportUidMode=DedaStage03LabStorage.supportLabMode && DedaPreferences.isLoggedIn;
    super.initState();
    if(!supportUidMode) return;
    try {
      _supportLease=DedaStage03LabStorage.captureSupportIntent();
      if(Firebase.apps.isNotEmpty) {
        _supportAuth=FirebaseAuth.instance.authStateChanges().listen((_) {
          if(_supportLease?.call()!=true) DedaSectionAccountChanges.changed();
        },onError:(Object _) {
          _supportLease=null; DedaSectionAccountChanges.changed();
        },onDone:() {
          _supportLease=null; DedaSectionAccountChanges.changed();
        });
      }
    } catch (_) { _supportLease=null; }
  }

  void _failed() {
    _supportOpening=null;
    if(dedaSectionCurrent) setState(() { _supportError=true; _supportReady=false; });
  }

  Future<String?> supportReadDraft(SharedPreferences prefs,{bool reload=false}) async {
    if(!supportUidMode) return DedaPrivateDataBridge.readString(prefs,_key);
    try {
      final opening=await DedaStage03LabStorage.readSupportDraft(reload:reload);
      if(!dedaSectionCurrent) throw const DedaPrivateDataStale();
      final raw=opening.payload?.fields['contactDraft'] as String?;
      final data=raw==null ? null : DedaStage04SupportDraft.decode(raw);
      // Keep only paths for this draft's save stamp. Unrelated settings edits
      // may advance the shared revision without changing this saved draft.
      final local=prefs.getString(_attachmentKey);
      if(data!=null && local!=null) {
        try {
          final cache=jsonDecode(local);
          if(cache is Map && cache['savedAt']==data['savedAt'] && cache['paths'] is List) {
            data['imagePaths']=cache['paths'];
          }
        } catch (_) { /* A corrupt device image cache cannot replace account text. */ }
      }
      _supportOpening=opening;
      if(dedaSectionCurrent) setState(() { _supportReady=true; _supportError=false; });
      return data==null ? null : jsonEncode(data);
    } catch (_) { _failed(); rethrow; }
  }

  Future<bool> supportWriteDraft(SharedPreferences prefs,String key,Object? value) async {
    if(!supportUidMode) return DedaPrivateDataBridge.write(prefs,key,value);
    try {
      final opening=_supportOpening;
      if(key!=_key || opening==null || !dedaSectionCurrent || !_supportReady || _supportError) {
        throw const DedaPrivateDataStale();
      }
      if(value!=null && value is! String) throw const FormatException('support-draft-string');
      final raw=value as String?;
      final central=raw==null ? null : DedaStage04SupportDraft.central(raw);
      final saved=await DedaStage03LabStorage.saveSupportDraft(opening,central,()=>dedaSectionCurrent);
      if(!dedaSectionCurrent) throw const DedaPrivateDataStale();
      _supportOpening=saved;
      // No name, phone, or message is duplicated as a fallback source.
      final paths=raw==null ? const [] : DedaStage04SupportDraft.decode(raw)['imagePaths'] ?? const [];
      if(!await prefs.setString(_attachmentKey,jsonEncode({
          'savedAt':central==null ? null : DedaStage04SupportDraft.decode(central)['savedAt'],
          'paths':paths}))) {
        throw StateError('support-attachment-cache-unconfirmed');
      }
      if(!dedaSectionCurrent) throw const DedaPrivateDataStale();
      return true;
    } catch (_) { _failed(); rethrow; }
  }

  Widget? supportHoldView(Future<void> Function() reload) {
    if(!supportUidMode) return null;
    if(!dedaSectionCurrent) return dedaSectionExpiredView();
    if(_supportReady && !_supportError) return null;
    return Scaffold(appBar:AppBar(title:Text(dedaText('التواصل مع الشركة','Contact company'))),
      body:Center(child:_supportError ? Column(mainAxisSize:MainAxisSize.min,children:[
        Text(dedaText('تعذر تأكيد مسودة الحساب. أعد التحميل.','Account draft is unconfirmed. Reload.')),
        TextButton(onPressed:()async {
          try {
            final prefs=await SharedPreferences.getInstance();
            await supportReadDraft(prefs,reload:true);
            if(dedaSectionCurrent) await reload();
          } catch (_) { _failed(); }
        },child:Text(dedaText('إعادة التحميل','Reload'))),
      ]) : const CircularProgressIndicator()));
  }

  Widget supportPrivateView(WidgetBuilder builder)=>DedaSectionBoundary(builder:(context) {
    if(!supportUidMode) return builder(context);
    return StreamBuilder<User?>(stream:FirebaseAuth.instance.authStateChanges(),builder:(context,auth) {
      if(auth.hasError || auth.connectionState==ConnectionState.done || !dedaSectionCurrent) {
        return dedaSectionExpiredView();
      }
      return builder(context);
    });
  });

  @override
  void dispose() {
    _supportLease=null;
    dedaCancelSectionResource(()=>_supportAuth?.cancel());
    _supportAuth=null;
    super.dispose();
  }
}
