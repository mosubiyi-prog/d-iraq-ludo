import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:d_iraq_ludo/main.dart';
void main() {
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
