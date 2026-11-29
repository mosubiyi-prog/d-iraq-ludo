import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:d_iraq_ludo/main.dart';
import 'package:d_iraq_ludo/deda_stage04_support_lifetime_2026_11_29.dart';
import 'package:d_iraq_ludo/deda_stage03_lab_uid_storage_2026_11_25.dart';
// Match the existing fixture's library URI so Io implements the same type.
import '../lib/deda_private_data_sync.dart';
import 'deda_private_data_sync_test.dart' as fixture;

void main() {
  test('two devices restore account draft and reject stale overwrite of map/settings',()async {
    const uid='supportSyntheticOwnerUid29';
    final server=fixture.Server();
    final first=DedaPrivateDataSync.uidScoped(fixture.Io(server,1));
    final second=DedaPrivateDataSync.uidScoped(fixture.Io(server,2));
    final initial=DedaPrivateDataPayload({'contactDraft':'first draft','personalPlaces':'[]'},uidScoped:true);
    final saved=await first.backup(account:uid,original:uid,payload:initial,isCurrent:()=>true);
    final opening=await second.restore(account:uid,original:uid,isCurrent:()=>true);
    expect(opening.revision.payload!.fields['contactDraft'],'first draft');
    final changed=DedaPrivateDataPayload({...initial.fields,'contactDraft':'second device draft'},uidScoped:true);
    expect((await second.backup(account:uid,original:uid,payload:changed,
      expectedBase:opening.revision,isCurrent:()=>true)).status,DedaPrivateDataStatus.saved);
    expect((await first.backup(account:uid,original:uid,
      payload:DedaPrivateDataPayload({...initial.fields,'contactDraft':'stale edit'},uidScoped:true),
      expectedBase:saved.revision,isCurrent:()=>true)).status,DedaPrivateDataStatus.conflict);
    expect(server.values[uid]!.payload!.fields['contactDraft'],'second device draft');
    expect(server.values[uid]!.payload!.fields['personalPlaces'],'[]');
  });
  test('central draft excludes every device image path',() {
    final raw=jsonEncode({'type':'photo','name':'test','phone':'test','message':'hello',
      'savedAt':'2026-11-29T00:00:00Z','imagePaths':['/device/private/photo.jpg'],
      'imagePath':'/legacy/photo.jpg','adminRole':'manager'});
    final saved=jsonDecode(DedaStage04SupportDraft.central(raw)) as Map;
    expect(saved.keys.toSet(),{'type','name','phone','message','savedAt'});
    expect(saved.toString(),isNot(contains('/device/')));
    expect(()=>DedaStage04SupportDraft.central('{}'),throwsFormatException);
  });
  test('support cannot prepare a user or read drafts without approved UID',()async {
    await expectLater(DedaStage03LabStorage.supportUser(),throwsStateError);
    await expectLater(DedaStage03LabStorage.readSupportDraft(),throwsStateError);
  });
  for(final size in [const Size(400,800),const Size(1200,800)]) {
    testWidgets('account support hides private controls without approved UID at $size',(tester)async {
      SharedPreferences.setMockInitialValues({'deda_contact_draft_v1':'{"message":"foreign draft"}'});
      tester.view.physicalSize=size;
      tester.view.devicePixelRatio=1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      DedaPreferences.isLoggedIn=true;
      await tester.pumpWidget(const MaterialApp(home:DedaContactPage()));
      await tester.pump();
      expect(find.byType(TextFormField),findsNothing);
      expect(find.text('foreign draft'),findsNothing);
      expect(find.textContaining('تغيّر الحساب'),findsOneWidget);
      expect(tester.takeException(),isNull);
      await tester.pumpWidget(const SizedBox());
      DedaPreferences.isLoggedIn=false;
    });
  }
}
