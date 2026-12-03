import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/l10n/app_localizations.dart';
import 'package:juthoor/screens/activity_status_screen.dart';
import 'package:juthoor/screens/home_screen.dart';
import 'package:juthoor/screens/login_screen.dart';
import 'package:juthoor/screens/record_activity_screen.dart';

import '../helpers/pump_app.dart' show flowNext;
import 'ui_harness.dart';

/// Regression: no "overflowed by N pixels" (or any layout exception) on any
/// page, scrolled to the very bottom, at desktop, tablet and phone sizes, in
/// light and dark themes, at text scale 1.0 and 1.3 (NFR-015, NFR-016).
/// A 2 px overflow once showed at the foot of the Activities page.
const _sizes = {
  '1900x1030': Size(1900, 1030),
  '1440x900': Size(1440, 900),
  '1280x720': Size(1280, 720),
  '768x1024': Size(768, 1024),
  '390x844': Size(390, 844),
};

/// Scrolls the page's main vertical scrollable to its end.
Future<void> _scrollToEnd(WidgetTester tester) async {
  final scrollables = find.byType(Scrollable);
  for (var i = 0; i < scrollables.evaluate().length; i++) {
    final state = tester.state<ScrollableState>(scrollables.at(i));
    if (state.axisDirection != AxisDirection.down) continue;
    final p = state.position;
    if (p.maxScrollExtent > 0) p.jumpTo(p.maxScrollExtent);
  }
  await tester.pumpAndSettle();
}

Future<void> _openActivities(WidgetTester tester, Locale locale) async {
  final l10n = lookupAppLocalizations(locale);
  final menu = find.byTooltip(l10n.menuLabel);
  if (menu.evaluate().isNotEmpty) {
    await tester.tap(menu);
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(
        of: find.byType(BottomSheet), matching: find.text(l10n.tabActivities)));
  } else {
    await tester.tap(find.text(l10n.tabActivities).first);
  }
  await tester.pumpAndSettle();
}

Future<void> _startRecording(WidgetTester t, Locale l) async {
  final start = find.text(lookupAppLocalizations(l).startRecording);
  await t.ensureVisible(start);
  await t.pumpAndSettle();
  await t.tap(start);
  await t.pumpAndSettle();
}

typedef _Scenario = Future<void> Function(WidgetTester t, Locale l);

void main() {
  final scenarios = <String, (Widget Function(), bool, _Scenario?)>{
    'home folded': (() => const HomeShell(), false, null),
    'home step 1': (
      () => const HomeShell(),
      false,
      (t, l) async {
        await _startRecording(t, l);
      }
    ),
    'home step 2': (
      () => const HomeShell(),
      false,
      (t, l) async {
        await _startRecording(t, l);
        await flowNext(t);
      }
    ),
    'home step 3': (
      () => const HomeShell(),
      false,
      (t, l) async {
        await _startRecording(t, l);
        await flowNext(t, 2);
      }
    ),
    'activities': (() => const HomeShell(), false, _openActivities),
    'record page': (() => const RecordActivityScreen(), true, null),
    'status page': (
      () => ActivityStatusScreen(
          activityId: 'a1', initial: sampleActivities().first),
      true,
      null
    ),
    'login': (() => const LoginScreen(), false, null),
  };

  const variants = [
    (Brightness.light, Locale('en')),
    (Brightness.dark, Locale('en')),
    (Brightness.light, Locale('ar')),
  ];

  for (final sc in scenarios.entries) {
    for (final size in _sizes.entries) {
      for (final v in variants) {
        for (final scale in [1.0, 1.3]) {
          testWidgets(
              '${sc.key}: no overflow at ${size.key}, ${v.$1.name}, '
              '${v.$2.languageCode}, text x$scale', (tester) async {
            final (build, pushed, setup) = sc.value;
            await pumpUi(tester, build,
                size: size.value,
                locale: v.$2,
                brightness: v.$1,
                textScale: scale,
                pushed: pushed,
                signedIn: sc.key != 'login');
            // Opened from the home page (pushed pages are already shown).
            if (setup != null) await setup(tester, v.$2);
            expect(tester.takeException(), isNull, reason: 'before scrolling');
            await _scrollToEnd(tester);
            expect(tester.takeException(), isNull, reason: 'at the bottom');
          });
        }
      }
    }
  }
}
