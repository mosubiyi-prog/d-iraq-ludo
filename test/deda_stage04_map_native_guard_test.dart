import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:d_iraq_ludo/main.dart';

void main() {
  for (final page in <Widget>[
    const MapReadyPage(), const PersonalPlacesPage(),
    const OwnerPlacePage(), const DedaMakaniPage(),
    const DedaShareLocationPage(), const DedaReceivedLocationsPage(),
  ]) {
    testWidgets('map entry ${page.runtimeType} refuses missing UID before GPS or data',
        (tester) async {
      await tester.pumpWidget(MaterialApp(home:page));
      await tester.pump();
      expect(find.textContaining('تغيّر الحساب'),findsOneWidget);
      expect(find.byType(CircularProgressIndicator),findsNothing);
      expect(tester.takeException(),isNull);
      await tester.pumpWidget(const SizedBox());
    });
  }
}
