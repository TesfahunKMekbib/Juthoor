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
import 'package:juthoor/screens/login_screen.dart';
import 'package:juthoor/auth/auth_controller.dart';
import 'package:juthoor/screens/record_activity_screen.dart';
import 'package:juthoor/services/activity_api.dart';
import 'package:juthoor/services/device_services.dart';
import 'package:juthoor/theme/app_theme.dart';
import 'package:juthoor/widgets/activity_cards.dart';
import '../helpers/pump_app.dart' show flowNext;
import 'package:juthoor/widgets/site_footer.dart';
import 'package:juthoor/widgets/site_header.dart';
import 'package:provider/provider.dart';

import '../fakes/fake_activity_api.dart';

const phoneSize = Size(360, 800);
const mobileShotSize = Size(390, 844);
const desktopSize = Size(1440, 900);

/// A screen under test: how to build it and what to do after it is shown.
class UiScreen {
  const UiScreen(this.build,
      {this.after,
      this.pushed = false,
      this.fullPage = false,
      this.signedIn = true});
  final Widget Function() build;

  /// Shown as a pushed route over a blank page, so the back button shows.
  final bool pushed;

  /// Screenshots capture the whole scrolling page, not just the viewport.
  final bool fullPage;

  /// False for screens shown before sign-in.
  final bool signedIn;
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

/// One type per supported category, with the API's localized descriptions,
/// so layouts and screenshots show every category the live API returns.
List<ActivityType> allCategoryTypes() {
  ActivityType t(String id, String cat, String en, String ar, String den,
          String dar, String unit) =>
      ActivityType(
        id: id,
        code: id.toUpperCase(),
        category: cat,
        name: Bilingual(en: en, ar: ar),
        description: Bilingual(en: den, ar: dar),
        formFields: const [],
        amount: AmountRule(unit: unit, min: 1, max: 100),
        photoRules: const PhotoRules(minPhotos: 1, maxPhotos: 1),
      );
  return [
    plantingType(),
    t(
        't-recycle',
        'recycling',
        'Recycling',
        'إعادة التدوير',
        'Take sorted materials to a recycling point.',
        'تسليم مواد مفروزة إلى نقطة إعادة تدوير.',
        'kg'),
    t(
        't-waste',
        'waste',
        'Waste reduction',
        'تقليل النفايات',
        'Avoid, reuse or compost waste.',
        'تجنب النفايات أو إعادة استخدامها أو تحويلها إلى سماد.',
        'kg'),
    t(
        't-water',
        'water',
        'Water conservation',
        'ترشيد المياه',
        'Reduce water use; record the meter before and after.',
        'تقليل استهلاك المياه مع تسجيل قراءة العداد قبل وبعد.',
        'liters'),
    t(
        't-energy',
        'energy',
        'Energy conservation',
        'ترشيد الطاقة',
        'Reduce electricity use; record the meter before and after.',
        'تقليل استهلاك الكهرباء مع تسجيل قراءة العداد قبل وبعد.',
        'kWh'),
    cleanupType(),
    t(
        't-other',
        'other',
        'Other activity',
        'نشاط آخر',
        'Any other environmental action you describe.',
        'أي إجراء بيئي آخر تصفه.',
        'items'),
  ];
}

/// Screens exercised by the layout tests and the screenshot tool.
Map<String, UiScreen> uiScreens() => {
      'login': UiScreen(() => const LoginScreen(), signedIn: false),
      'home': UiScreen(() => const HomeShell(), fullPage: true),
      'activities': UiScreen(
        () => const HomeShell(),
        fullPage: true,
        after: (tester, locale) async {
          final l10n = lookupAppLocalizations(locale);
          if (find.byTooltip(l10n.menuLabel).evaluate().isNotEmpty) {
            await tester.tap(find.byTooltip(l10n.menuLabel));
            await tester.pumpAndSettle();
            await tester.tap(find.descendant(
                of: find.byType(BottomSheet),
                matching: find.text(l10n.tabActivities)));
          } else {
            await tester.tap(find.descendant(
                of: find.byType(SiteHeader),
                matching: find.text(l10n.tabActivities)));
          }
          await tester.pumpAndSettle();
        },
      ),
      'home_open': UiScreen(
        () => const HomeShell(),
        fullPage: true,
        after: (tester, locale) async {
          final start =
              find.text(lookupAppLocalizations(locale).startRecording);
          await tester.ensureVisible(start);
          await tester.pumpAndSettle();
          await tester.tap(start);
          await tester.pumpAndSettle();
        },
      ),
      'record_step1': UiScreen(() => const RecordActivityScreen(),
          pushed: true, fullPage: true),
      'record_step2': UiScreen(() => const RecordActivityScreen(),
          pushed: true,
          fullPage: true,
          after: (tester, locale) => flowNext(tester)),
      'record_step3': UiScreen(() => const RecordActivityScreen(),
          pushed: true,
          fullPage: true,
          after: (tester, locale) => flowNext(tester, 2)),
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
  await load('NotoSerif', [
    for (final w in ['SemiBold', 'Bold']) 'assets/fonts/NotoSerif-$w.ttf'
  ]);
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
  bool signedIn = true,
}) async {
  await tester.runAsync(loadAppFonts);
  tester.view.physicalSize = size * pixelRatio;
  tester.view.devicePixelRatio = pixelRatio;
  addTearDown(tester.view.reset);
  final navKey = GlobalKey<NavigatorState>();
  final fakes = Fakes();
  fakes.api.types = allCategoryTypes();
  fakes.api.activities = sampleActivities();
  await tester.pumpWidget(
    MultiProvider(
      providers: [
        ChangeNotifierProvider<AuthController>(
            create: (_) => AuthController(initiallySignedIn: signedIn)),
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

/// Resizes the surface to the full height of the scrolling page (up to the
/// footer's bottom edge) so a screenshot shows every section.
Future<void> fitToPage(WidgetTester tester, Size size,
    {double pixelRatio = 1, double probeHeight = 9000}) async {
  tester.view.physicalSize = Size(size.width, probeHeight) * pixelRatio;
  await tester.pumpAndSettle();
  final footer = find.byType(SiteFooter);
  if (footer.evaluate().isEmpty) {
    // No footer: grow the surface by the scrollable's remaining extent.
    for (var pass = 0; pass < 2; pass++) {
      tester.view.physicalSize = Size(size.width, size.height) * pixelRatio;
      await tester.pumpAndSettle();
      final scrollables = find.byType(Scrollable);
      var extra = 0.0;
      for (var i = 0; i < scrollables.evaluate().length; i++) {
        final st = tester.state<ScrollableState>(scrollables.at(i));
        if (st.axisDirection == AxisDirection.down) {
          extra = st.position.maxScrollExtent > extra
              ? st.position.maxScrollExtent
              : extra;
        }
      }
      tester.view.physicalSize =
          Size(size.width, size.height + extra.ceilToDouble()) * pixelRatio;
      await tester.pumpAndSettle();
    }
    return;
  }
  var bottom = tester.getRect(footer.last).bottom;
  final rows = find.byType(ActivityRowCard);
  if (rows.evaluate().isNotEmpty) {
    // The Activities page pins its footer to the bottom of a tall viewport;
    // use the natural height: last card, list padding and the footer.
    bottom = tester.getRect(rows.last).bottom +
        32 +
        tester.getRect(footer.last).height;
  }
  tester.view.physicalSize =
      Size(size.width, bottom.ceilToDouble()) * pixelRatio;
  await tester.pumpAndSettle();
}
