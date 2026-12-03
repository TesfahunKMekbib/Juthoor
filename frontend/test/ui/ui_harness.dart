import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/l10n/app_localizations.dart';
import 'package:juthoor/models/activity_models.dart';
import 'package:juthoor/screens/activity_status_screen.dart';
import 'package:juthoor/screens/home_screen.dart';
import 'package:juthoor/screens/impact_screen.dart';
import 'package:juthoor/screens/record_activity_screen.dart';
import 'package:juthoor/services/activity_api.dart';
import 'package:juthoor/services/device_services.dart';
import 'package:juthoor/theme/app_theme.dart';
import 'package:provider/provider.dart';

import '../fakes/fake_activity_api.dart';

const phoneSize = Size(360, 800);
const mobileShotSize = Size(390, 844);
const desktopSize = Size(1440, 900);

/// A screen under test: how to build it and what to do after it is shown.
class UiScreen {
  const UiScreen(this.build, {this.after, this.pushed = false});
  final Widget Function() build;

  /// Shown as a pushed route over a blank page, so the back button shows.
  final bool pushed;
  final Future<void> Function(WidgetTester tester, Locale locale)? after;
}

/// Activities covering every visible status, for lists and counts.
List<ActivityView> sampleActivities() => [
      viewFor(plantingType(), id: 'a1', status: ActivityStatus.accepted),
      viewFor(cleanupType(),
          id: 'a2', status: ActivityStatus.returnedForCorrection),
      viewFor(plantingType(), id: 'a3', status: ActivityStatus.rejected),
      viewFor(cleanupType(), id: 'a4', status: ActivityStatus.submitted),
    ];

/// Screens exercised by the layout tests and the screenshot tool.
Map<String, UiScreen> uiScreens() => {
      'home': UiScreen(() => const HomeShell()),
      'activities': UiScreen(
        () => const HomeShell(),
        after: (tester, locale) async {
          final l10n = lookupAppLocalizations(locale);
          // Bottom bar label or rail label, whichever the window shows.
          await tester.tap(find.text(l10n.tabActivities).first);
          await tester.pumpAndSettle();
        },
      ),
      'record': UiScreen(() => const RecordActivityScreen(), pushed: true),
      'status_accepted': UiScreen(
          () => ActivityStatusScreen(
                activityId: 'a1',
                initial: sampleActivities()[0],
              ),
          pushed: true),
      'status_returned': UiScreen(
          () => ActivityStatusScreen(
                activityId: 'a2',
                initial: viewFor(cleanupType(),
                    id: 'a2',
                    status: ActivityStatus.returnedForCorrection,
                    reason: 'verification.descriptionMismatch'),
              ),
          pushed: true),
      'status_rejected': UiScreen(
          () => ActivityStatusScreen(
                activityId: 'a3',
                initial: viewFor(plantingType(),
                    id: 'a3',
                    status: ActivityStatus.rejected,
                    reason: 'verification.suspectedManipulation'),
              ),
          pushed: true),
      'impact': UiScreen(() => const Scaffold(body: ImpactScreen())),
    };

bool _fontsLoaded = false;

/// Loads the bundled fonts (and the Material icon font) so that tests and
/// screenshots draw real glyphs instead of the test font's boxes.
Future<void> loadAppFonts() async {
  if (_fontsLoaded) return;
  Future<void> load(String family, List<String> assets) async {
    final loader = FontLoader(family);
    for (final a in assets) {
      loader.addFont(rootBundle.load(a));
    }
    await loader.load();
  }

  const weights = ['Regular', 'Medium', 'SemiBold', 'Bold'];
  await load(
      'NotoSans', [for (final w in weights) 'assets/fonts/NotoSans-$w.ttf']);
  await load('NotoSansArabic',
      [for (final w in weights) 'assets/fonts/NotoSansArabic-$w.ttf']);
  await load('MaterialIcons', ['fonts/MaterialIcons-Regular.otf']);
  _fontsLoaded = true;
}

/// Pumps [builder] in the app theme at [size], [locale] and [textScale].
Future<void> pumpUi(
  WidgetTester tester,
  Widget Function() builder, {
  required Size size,
  required Locale locale,
  double textScale = 1.0,
  double pixelRatio = 1.0,
  Brightness brightness = Brightness.light,
  GlobalKey? boundaryKey,
  bool pushed = false,
}) async {
  await tester.runAsync(loadAppFonts);
  tester.view.physicalSize = size * pixelRatio;
  tester.view.devicePixelRatio = pixelRatio;
  addTearDown(tester.view.reset);
  final navKey = GlobalKey<NavigatorState>();
  final fakes = Fakes();
  fakes.api.activities = sampleActivities();
  await tester.pumpWidget(
    MultiProvider(
      providers: [
        Provider<ActivityApi>.value(value: fakes.api),
        Provider<LocationProvider>.value(value: fakes.location),
        Provider<PhotoPicker>.value(value: fakes.photos),
      ],
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        locale: locale,
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        theme: AppTheme.light(),
        darkTheme: AppTheme.dark(),
        themeMode:
            brightness == Brightness.dark ? ThemeMode.dark : ThemeMode.light,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: TextScaler.linear(textScale)),
          child: RepaintBoundary(key: boundaryKey, child: child),
        ),
        navigatorKey: navKey,
        home: pushed ? const Scaffold(body: SizedBox()) : builder(),
      ),
    ),
  );
  await tester.pumpAndSettle();
  if (pushed) {
    unawaited(navKey.currentState!
        .push(MaterialPageRoute<void>(builder: (_) => builder())));
    await tester.pumpAndSettle();
  }
}

/// Renders the [boundaryKey] subtree to a PNG at [path].
Future<void> savePng(
  WidgetTester tester,
  GlobalKey boundaryKey,
  String path, {
  double pixelRatio = 2,
}) async {
  await tester.runAsync(() async {
    final boundary = boundaryKey.currentContext!.findRenderObject()!
        as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: pixelRatio);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File(path)..createSync(recursive: true);
    file.writeAsBytesSync(data!.buffer.asUint8List());
  });
}
