import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:d_iraq_ludo/main.dart';

void main() {
  for (final size in [const Size(400,800),const Size(1200,800)]) {
    testWidgets('assistant refuses missing approved UID at $size', (tester) async {
      tester.view.physicalSize=size;
      tester.view.devicePixelRatio=1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      DedaPreferences.isLoggedIn=true;
      await tester.pumpWidget(const MaterialApp(home:HomePage(userName:'QA')));
      await tester.pump();
      // Invoke the same public launch method wired to both original layouts,
      // even though the root settings guard has withheld the home controls.
      final dynamic state=tester.state(find.byType(HomePage));
      state.openDedaAssistant();
      await tester.pump();
      expect(find.byType(BottomSheet),findsNothing);
      expect(find.text('مساعد DEDA'),findsNothing);
      expect(tester.takeException(),isNull);
      await tester.pumpWidget(const SizedBox());
      DedaPreferences.isLoggedIn=false;
    });
  }
}
