import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/l10n/app_localizations.dart';

/// Phone-sized logical surface (360x800 at 1.0 pixel ratio).
void usePhoneSurface(WidgetTester tester) {
  tester.view.physicalSize = const Size(360, 800);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
}

/// Pumps [child] inside a MaterialApp with the l10n delegates and [locale].
/// [wrapApp] wraps the MaterialApp itself (e.g. providers visible to every
/// route).
Future<void> pumpApp(
  WidgetTester tester,
  Widget child, {
  Locale locale = const Locale('en'),
  Widget Function(Widget app)? wrapApp,
}) async {
  usePhoneSurface(tester);
  final app = MaterialApp(
    locale: locale,
    supportedLocales: AppLocalizations.supportedLocales,
    localizationsDelegates: const [
      AppLocalizations.delegate,
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: child,
  );
  await tester.pumpWidget(wrapApp == null ? app : wrapApp(app));
  await tester.pumpAndSettle();
}

/// Tall phone surface so lazily built list items are all on screen.
Future<void> useTallSurface(WidgetTester tester, [double height = 2400]) async {
  tester.view.physicalSize = Size(360, height);
  await tester.pumpAndSettle();
}

/// Taps the flow's Next button [times] times (guided record flow).
Future<void> flowNext(WidgetTester tester, [int times = 1]) async {
  for (var i = 0; i < times; i++) {
    final f = find.byKey(const ValueKey('flow-next'));
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }
}

Future<void> flowBack(WidgetTester tester) async {
  final f = find.byKey(const ValueKey('flow-back'));
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}
