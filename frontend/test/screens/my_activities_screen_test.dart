import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/models/activity_models.dart';
import 'package:juthoor/screens/activity_status_screen.dart';
import 'package:juthoor/screens/home_screen.dart';
import 'package:juthoor/screens/my_activities_screen.dart';
import 'package:juthoor/services/api_exception.dart';

import '../fakes/fake_activity_api.dart';
import '../helpers/pump_app.dart';

void main() {
  testWidgets('lists own submissions and opens one (FR-017)', (tester) async {
    final f = Fakes();
    f.api.activities = [
      viewFor(plantingType(), id: 'a2', status: ActivityStatus.accepted),
      viewFor(cleanupType(), id: 'a1'),
    ];
    await pumpWithFakes(tester, const MyActivitiesScreen(), f);
    await useTallSurface(tester);
    expect(find.text('My activities'), findsOneWidget);
    expect(find.text('Tree planting'), findsOneWidget);
    expect(find.text('Beach clean-up'), findsOneWidget);
    // One status chip per card.
    expect(find.byType(StatusChip), findsNWidgets(2));

    await tester.tap(find.text('Beach clean-up'));
    await tester.pumpAndSettle();
    expect(find.byType(ActivityStatusScreen), findsOneWidget);
  });

  testWidgets('shows overview counts from the real list (FR-017)',
      (tester) async {
    final f = Fakes();
    f.api.activities = [
      viewFor(plantingType(), id: 'a1', status: ActivityStatus.accepted),
      viewFor(plantingType(), id: 'a2', status: ActivityStatus.accepted),
      viewFor(cleanupType(), id: 'a3'),
      viewFor(cleanupType(),
          id: 'a4', status: ActivityStatus.pendingTechnicalProcessing),
      viewFor(cleanupType(), id: 'a5', status: ActivityStatus.rejected),
    ];
    final handle = tester.ensureSemantics();
    await pumpWithFakes(tester, const MyActivitiesScreen(), f);
    await useTallSurface(tester);
    expect(find.bySemanticsLabel('Total: 5'), findsOneWidget);
    expect(find.bySemanticsLabel('Accepted: 2'), findsOneWidget);
    // Submitted plus pending processing.
    expect(find.bySemanticsLabel('Pending: 2'), findsOneWidget);
    expect(find.bySemanticsLabel('Returned for correction: 0'), findsOneWidget);
    expect(find.bySemanticsLabel('Rejected: 1'), findsOneWidget);
    handle.dispose();
  });

  testWidgets('status filter and search narrow the list on the client',
      (tester) async {
    final f = Fakes();
    f.api.activities = [
      viewFor(plantingType(), id: 'a1', status: ActivityStatus.accepted),
      viewFor(cleanupType(), id: 'a2', status: ActivityStatus.rejected),
    ];
    await pumpWithFakes(tester, const MyActivitiesScreen(), f);
    await useTallSurface(tester);

    await tester.tap(find.text('Rejected \u00b7 1'));
    await tester.pumpAndSettle();
    expect(find.text('Beach clean-up'), findsOneWidget);
    expect(find.text('Tree planting'), findsNothing);

    await tester.tap(find.text('All \u00b7 2'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'tree');
    await tester.pumpAndSettle();
    expect(find.text('Tree planting'), findsOneWidget);
    expect(find.text('Beach clean-up'), findsNothing);

    await tester.enterText(find.byType(TextField), 'zzz');
    await tester.pumpAndSettle();
    expect(find.text('No activities match'), findsOneWidget);
  });
  
  testWidgets('clear filters resets the search and status filter (FR-016)',
      (tester) async {
    final f = Fakes();
    f.api.activities = [
      viewFor(plantingType(), id: 'a1', status: ActivityStatus.accepted),
      viewFor(cleanupType(), id: 'a2', status: ActivityStatus.rejected),
    ];
    await pumpWithFakes(tester, const MyActivitiesScreen(), f);
    await useTallSurface(tester);

    await tester.tap(find.text('Rejected \u00b7 1'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'tree');
    await tester.pumpAndSettle();
    expect(find.text('No activities match'), findsOneWidget);

    await tester.tap(find.text('Clear filters'));
    await tester.pumpAndSettle();
    expect(find.text('No activities match'), findsNothing);
    expect(find.text('Tree planting'), findsOneWidget);
    expect(find.text('Beach clean-up'), findsOneWidget);
    expect(find.text('Showing 2 activities'), findsOneWidget);
  });
 
 
  testWidgets('shows an empty state', (tester) async {
    await pumpWithFakes(tester, const MyActivitiesScreen(), Fakes());
    expect(find.text('You have not submitted any activities yet.'),
        findsOneWidget);
  });

  testWidgets('renders in Arabic RTL without overflow (NFR-017)',
      (tester) async {
    final f = Fakes();
    f.api.activities = [viewFor(plantingType())];
    await pumpWithFakes(tester, const MyActivitiesScreen(), f,
        locale: const Locale('ar'));
    await useTallSurface(tester);
    expect(tester.takeException(), isNull);
    expect(find.text('أنشطتي'), findsOneWidget);
    expect(find.text('زراعة الأشجار'), findsOneWidget);
    expect(Directionality.of(tester.element(find.byType(Scaffold).first)),
        TextDirection.rtl);
  });

  testWidgets('header Activities link shows my activities', (tester) async {
    final f = Fakes();
    f.api.activities = [viewFor(plantingType())];
    await pumpWithFakes(tester, const HomeShell(), f);
    // Phone width: the links live in the menu sheet.
    await tester.tap(find.byTooltip('Menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(
        of: find.byType(BottomSheet), matching: find.text('Activities')));
    await tester.pumpAndSettle();
    await useTallSurface(tester);
    expect(find.byType(MyActivitiesScreen), findsOneWidget);
    expect(find.text('Tree planting'), findsOneWidget);
  });

  testWidgets('shows a network error with retry', (tester) async {
    final f = Fakes(api: _FailingList());
    await pumpWithFakes(tester, const MyActivitiesScreen(), f);
    expect(find.textContaining('Cannot reach the server'), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
  });
}

class _FailingList extends FakeActivityApi {
  @override
  Future<List<ActivityView>> listActivities() async =>
      throw const ApiException(status: 0, code: ApiException.networkCode);
}
