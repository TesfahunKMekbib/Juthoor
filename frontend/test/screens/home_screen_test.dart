import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/models/activity_models.dart';
import 'package:juthoor/screens/activity_status_screen.dart';
import 'package:juthoor/screens/home_screen.dart';
import 'package:juthoor/screens/my_activities_screen.dart';
import 'package:juthoor/services/api_exception.dart';

import 'package:juthoor/widgets/activity_cards.dart';
import 'package:juthoor/widgets/motion.dart';
import 'package:juthoor/widgets/record_activity_form.dart';
import 'package:juthoor/widgets/record_flow_widgets.dart';

import '../fakes/fake_activity_api.dart';
import '../helpers/pump_app.dart';
import 'record_activity_screen_test.dart' show tapVisible;

class _FailingList extends FakeActivityApi {
  @override
  Future<List<ActivityView>> listActivities() async =>
      throw const ApiException(status: 0, code: ApiException.networkCode);
}

void main() {
  const cases = {
    'en': ('Home', 'Plant. Clean up. Record it.'),
    'ar': ('الرئيسية', 'ازرع. نظّف. وثّق.'),
  };

  for (final entry in cases.entries) {
    testWidgets('HomeShell renders without overflow in ${entry.key} (NFR-016)',
        (tester) async {
      await pumpWithFakes(tester, const HomeShell(), Fakes(),
          locale: Locale(entry.key));
      await useTallSurface(tester, 9000);
      expect(tester.takeException(), isNull);
      expect(find.text(entry.value.$2), findsOneWidget);
    });
  }

  testWidgets('HomeShell is RTL in Arabic (NFR-017)', (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes(),
        locale: const Locale('ar'));
    tester.takeException();
    final dir = Directionality.of(tester.element(find.byType(HomePage)));
    expect(dir, TextDirection.rtl);
  });

  testWidgets('has every section of the home page', (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    await useTallSurface(tester, 9000);
    for (final t in [
      'Your activity at a glance',
      'What you can record',
      'Recent activities',
      'How it works',
      'Record the activity',
      'Add photos and details',
      'Automatic review',
      'Track its status',
      'Step 1',
      'Step 4',
      '\u00a9 2026 Juthoor',
    ]) {
      expect(find.text(t), findsOneWidget, reason: t);
    }
    // The record section starts folded up.
    expect(find.byType(RecordActivityForm), findsNothing);
    expect(find.text('Start recording'), findsOneWidget);
  });

  testWidgets('shows recent activities and counts from real data (FR-017)',
      (tester) async {
    final f = Fakes();
    f.api.activities = [
      viewFor(plantingType(), id: 'a1', status: ActivityStatus.accepted),
      viewFor(cleanupType(), id: 'a2', status: ActivityStatus.rejected),
    ];
    final handle = tester.ensureSemantics();
    await pumpWithFakes(tester, const HomeShell(), f);
    await useTallSurface(tester, 9000);
    expect(find.byType(ActivityCard), findsNWidgets(2));
    expect(find.byType(StatusChip), findsNWidgets(2));
    expect(find.bySemanticsLabel('Total: 2'), findsOneWidget);
    expect(find.bySemanticsLabel('Accepted: 1'), findsOneWidget);
    expect(find.bySemanticsLabel('Rejected: 1'), findsOneWidget);
    expect(find.bySemanticsLabel('Pending: 0'), findsOneWidget);
    handle.dispose();
  });

  testWidgets('shows recent activities in Arabic', (tester) async {
    final f = Fakes();
    f.api.activities = [viewFor(plantingType())];
    await pumpWithFakes(tester, const HomeShell(), f,
        locale: const Locale('ar'));
    await useTallSurface(tester, 9000);
    expect(tester.takeException(), isNull);
    expect(find.text('الأنشطة الأخيرة'), findsOneWidget);
    expect(find.byType(ActivityCard), findsOneWidget);
  });

  testWidgets('category cards come from the supported activity types',
      (tester) async {
    final handle = tester.ensureSemantics();
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    await useTallSurface(tester, 9000);
    expect(find.bySemanticsLabel('Planting. Record this'), findsOneWidget);
    expect(find.bySemanticsLabel('Clean-up. Record this'), findsOneWidget);
    for (final hidden in ['Recycling', 'Water', 'Energy', 'Waste reduction']) {
      expect(find.text(hidden), findsNothing, reason: hidden);
    }
    handle.dispose();
  });

  for (final code in ['en', 'ar']) {
    testWidgets('shows no fictional or unfinished-feature content [$code]',
        (tester) async {
      final f = Fakes();
      await pumpWithFakes(tester, const HomeShell(), f, locale: Locale(code));
      await useTallSurface(tester, 9000);
      for (final s in [
        'Rashid',
        'راشد',
        '1,585',
        'Level 3',
        'streak',
        'badges',
        'Metro',
        'Ghaf',
        'Recommended',
        'kg CO2',
        'estimate',
        'challenge',
        'points',
        'Impact',
      ]) {
        expect(find.textContaining(s), findsNothing, reason: s);
      }
    });
  }

  testWidgets('empty state explains there is nothing yet', (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    await useTallSurface(tester, 9000);
    expect(find.text('No activities yet'), findsOneWidget);
    expect(find.byType(ActivityCard), findsNothing);
  });

  testWidgets('empty state in Arabic', (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes(),
        locale: const Locale('ar'));
    await useTallSurface(tester, 9000);
    expect(find.text('لا توجد أنشطة بعد'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('error state offers retry that reloads', (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes(api: _FailingList()));
    await useTallSurface(tester, 9000);
    expect(find.textContaining('Cannot reach the server'), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Cannot reach the server'), findsOneWidget);
  });

  testWidgets('tapping a recent activity opens its status screen',
      (tester) async {
    final f = Fakes();
    f.api.activities = [viewFor(plantingType())];
    await pumpWithFakes(tester, const HomeShell(), f);
    await useTallSurface(tester, 9000);
    await tester.tap(find.byType(ActivityCard));
    await tester.pumpAndSettle();
    expect(find.byType(ActivityStatusScreen), findsOneWidget);
  });

  testWidgets('View all opens the Activities page', (tester) async {
    final f = Fakes();
    f.api.activities = [viewFor(plantingType())];
    await pumpWithFakes(tester, const HomeShell(), f);
    await useTallSurface(tester, 9000);
    await tester.tap(find.text('View all'));
    await tester.pumpAndSettle();
    expect(find.byType(MyActivitiesScreen), findsOneWidget);
    expect(find.byType(HomePage), findsNothing);
  });

  testWidgets('Explore activities opens the Activities page', (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    await tester.tap(find.text('Explore activities'));
    await tester.pumpAndSettle();
    expect(find.byType(MyActivitiesScreen), findsOneWidget);
  });

  testWidgets('the hero button opens the record section and scrolls to it',
      (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    expect(find.byType(RecordActivityForm), findsNothing);
    await tester.tap(find.widgetWithText(FilledButton, 'Record an activity'));
    await tester.pumpAndSettle();
    final form = find.byType(RecordActivityForm);
    expect(form, findsOneWidget);
    final top = tester.getTopLeft(form).dy;
    expect(top, greaterThan(0));
    expect(top, lessThan(600));
  });

  testWidgets('tapping the collapsed card opens it; Close folds it up again',
      (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    final card = find.ancestor(
        of: find.text('Start recording'), matching: find.byType(LiftCard));
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();
    // Tap the card itself, not its button.
    await tester.tapAt(tester.getTopLeft(card) + const Offset(12, 12));
    await tester.pumpAndSettle();
    expect(find.byType(RecordActivityForm), findsOneWidget);
    await tester.tap(find.text('Close'));
    await tester.pumpAndSettle();
    expect(find.byType(RecordActivityForm), findsNothing);
    expect(find.text('Start recording'), findsOneWidget);
  });

  testWidgets('a half-filled form is kept while the section is folded up',
      (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    await tapVisible(tester, find.text('Start recording'));
    final field = find.byKey(const ValueKey('field-description'));
    await tester.ensureVisible(field);
    await tester.enterText(field, 'Half way there');
    await tester.pump();
    await tapVisible(tester, find.text('Close'));
    expect(find.byType(RecordActivityForm), findsNothing);
    await tapVisible(tester, find.text('Start recording'));
    expect(
        tester
            .widget<TextField>(find.byKey(const ValueKey('field-description')))
            .controller!
            .text,
        'Half way there');
  });

  testWidgets('a category card opens the section with that category chosen',
      (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    await useTallSurface(tester, 9000);
    await tester.tap(find.bySemanticsLabel(RegExp('^Clean-up. ')).first,
        warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.byType(RecordActivityForm), findsOneWidget);
    final tile = tester
        .widget<CategoryTile>(find.widgetWithText(CategoryTile, 'Clean-up'));
    expect(tile.selected, isTrue);
  });

  testWidgets('no side navigation at any size; phone has a menu sheet',
      (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    expect(find.byType(NavigationRail), findsNothing);
    expect(find.byType(NavigationBar), findsNothing);
    expect(find.byType(Drawer), findsNothing);
    await tester.tap(find.byTooltip('Menu'));
    await tester.pumpAndSettle();
    final sheet = find.byType(BottomSheet);
    expect(find.descendant(of: sheet, matching: find.text('Home')),
        findsOneWidget);
    expect(find.descendant(of: sheet, matching: find.text('Activities')),
        findsOneWidget);
    for (final gone in ['Impact', 'Assistant', 'Profile']) {
      expect(find.text(gone), findsNothing, reason: gone);
    }
  });

  testWidgets('wide windows show the links in a horizontal header',
      (tester) async {
    await pumpWithFakes(tester, const HomeShell(), Fakes());
    tester.view.physicalSize = const Size(1440, 900);
    await tester.pumpAndSettle();
    expect(find.byType(NavigationRail), findsNothing);
    expect(find.byTooltip('Menu'), findsNothing);
    expect(find.text('Activities'), findsWidgets);
  });
}
