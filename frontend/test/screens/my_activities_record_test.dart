import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/l10n/app_localizations.dart';
import 'package:juthoor/screens/my_activities_screen.dart';
import 'package:juthoor/screens/record_activity_screen.dart';

import '../fakes/fake_activity_api.dart';

void main() {
  for (final code in ['en', 'ar']) {
    testWidgets('Activities has the Record an activity button [$code]',
        (tester) async {
      final f = Fakes();
      await pumpWithFakes(tester, const MyActivitiesScreen(), f,
          locale: Locale(code));
      await tester.pumpAndSettle();
      final l = lookupAppLocalizations(Locale(code));
      expect(find.text(l.recordActivityButton), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('record-activity-button')));
      await tester.pumpAndSettle();
      expect(find.byType(RecordActivityScreen), findsOneWidget);
      Navigator.of(tester.element(find.byType(RecordActivityScreen))).pop();
      await tester.pumpAndSettle();
      expect(find.byType(MyActivitiesScreen), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
