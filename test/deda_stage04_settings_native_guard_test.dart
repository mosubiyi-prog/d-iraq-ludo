import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:d_iraq_ludo/main.dart';
import 'package:d_iraq_ludo/deda_private_data_sync.dart';
void main() {
  test('older verified UID settings render without rewriting the journal', () {
    final payload=DedaPrivateDataPayload({
      'deda_language_v1':'ar',
      'deda_voice_enabled_v1':false,
      'deda_speech_rate_v1':1.2,
      'deda_default_travel_mode_v1':'driving',
      'deda_default_map_style_v1':'normal',
    },uidScoped:true);
    final opening=DedaPrivateDataRevision(3,List.filled(48,'a').join(),payload);
    final before=payload.encode();
    final display=DedaStage04SettingsData.read(opening);
    expect(display['deda_speech_rate_v1'],0.65);
    expect(display['deda_default_travel_mode_v1'],'car');
    expect(payload.encode(),before);
    final next=DedaStage04SettingsData.change(opening,'deda_voice_enabled_v1',true);
    expect(next.fields['deda_speech_rate_v1'],1.2);
    expect(next.fields['deda_default_travel_mode_v1'],'driving');
    expect(next.fields['deda_voice_enabled_v1'],true);
    expect(()=>DedaStage04SettingsData.validate('deda_speech_rate_v1',1.2),throwsFormatException);
    expect(()=>DedaStage04SettingsData.validate('deda_default_travel_mode_v1','driving'),throwsFormatException);
  });
  testWidgets('UID settings refuses unapproved identity before controls or admin lookup',(tester)async{
    await tester.pumpWidget(const MaterialApp(home:DedaSettingsPage()));
    await tester.pump();
    expect(find.textContaining('تغيّر الحساب'),findsOneWidget);
    expect(find.byType(Switch),findsNothing);
    expect(find.byType(Slider),findsNothing);
    expect(tester.takeException(),isNull);
    await tester.pumpWidget(const SizedBox());
  });
  test('UID preference setters cannot fall back to phone storage without identity',()async{
    for(final action in <Future<void> Function()>[
      ()=>DedaPreferences.setVoiceEnabled(false),
      ()=>DedaPreferences.setSpeechRate(0.45),
      ()=>DedaPreferences.setDefaultTravelMode(DedaTravelMode.car),
      ()=>DedaPreferences.setDefaultMapStyle(DedaMapStyle.normal),
    ]) { await expectLater(action(),throwsStateError); }
  });
  test('signed-out login language remains a local display choice without account authority',()async{
    SharedPreferences.setMockInitialValues({});
    DedaPreferences.isLoggedIn=false;
    await DedaPreferences.setLanguage(DedaLanguage.en);
    expect(DedaLanguageState.current,DedaLanguage.en);
    DedaPreferences.isLoggedIn=true;
    await expectLater(DedaPreferences.setLanguage(DedaLanguage.ar),throwsStateError);
    DedaPreferences.isLoggedIn=false;
  });
}
