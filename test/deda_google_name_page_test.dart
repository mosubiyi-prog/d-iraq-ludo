import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/deda_google_account_session.dart';
import '../lib/deda_google_first_entry.dart';

void main() {
  test('name is not a credential or an empty profile default', () {
    expect(isValidDedaOnboardingName('  سالم  '), isTrue);
    expect(isValidDedaOnboardingName(' س '), isFalse);
    expect(isValidDedaOnboardingName('سا\nلم'), isFalse);
    expect(isValidDedaOnboardingName(List.filled(61, 'س').join()), isFalse);
  });

  testWidgets('asks only for name and submits once after validation',
      (tester) async {
    final pending = Completer<DedaGoogleHomeIdentity>();
    var calls = 0;
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () => Navigator.of(context).push<DedaGoogleHomeIdentity>(
              MaterialPageRoute(
                builder: (_) => DedaGoogleNamePage(
                  isArabic: true,
                  save: (name) {
                    calls++;
                    expect(name, 'سالم');
                    return pending.future;
                  },
                ),
              ),
            ),
            child: const Text('start'),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('start'));
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsOneWidget);
    expect(find.text('الاسم'), findsOneWidget);
    await tester.tap(find.text('متابعة'));
    await tester.pumpAndSettle();
    expect(calls, 0);

    await tester.enterText(find.byType(TextField), '  سالم  ');
    await tester.tap(find.text('متابعة'));
    await tester.pump();
    expect(tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull);
    expect(calls, 1);

    pending.complete(
        const DedaGoogleHomeIdentity('uid-a', '@DEDA-J3T5P8', 'سالم'));
    await tester.pumpAndSettle();
    expect(find.text('start'), findsOneWidget);
  });
}
