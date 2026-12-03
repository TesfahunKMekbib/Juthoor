import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/l10n/app_localizations.dart';
import 'package:juthoor/models/activity_models.dart';
import 'package:juthoor/screens/activity_status_screen.dart';
import 'package:juthoor/screens/home_screen.dart';
import 'package:juthoor/screens/record_activity_screen.dart';
import 'package:juthoor/services/activity_api.dart';
import 'package:juthoor/services/api_exception.dart';
import 'package:juthoor/services/device_services.dart';
import 'package:provider/provider.dart';

import '../fakes/fake_activity_api.dart';
import '../helpers/pump_app.dart';
import 'package:juthoor/widgets/record_flow_widgets.dart';

/// Counts page transitions after the initial route (NFR-013).
class _Transitions extends NavigatorObserver {
  int count = 0;
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route is PageRoute) count++;
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) {
    if (newRoute is PageRoute) count++;
  }
}

class _Strings {
  const _Strings({
    required this.locale,
    required this.record,
    required this.startRecording,
    required this.category,
    required this.typeName,
    required this.before,
    required this.after,
    required this.take,
    required this.submit,
    required this.dubai,
    required this.accepted,
    required this.processing,
    required this.tooLong,
    required this.fallback,
    required this.added,
    required this.description,
  });
  final Locale locale;
  final String startRecording;
  final String record, category, typeName, before, after, take, submit;
  final String dubai, accepted, processing;
  final String tooLong, fallback, added, description;
}

const _en = _Strings(
  startRecording: 'Start recording',
  locale: Locale('en'),
  record: 'Record an activity',
  category: 'Clean-up',
  typeName: 'Beach clean-up',
  before: 'Before (required)',
  after: 'After (required)',
  take: 'Take a photo',
  submit: 'Submit activity',
  dubai: 'Dubai',
  accepted: 'Accepted',
  processing: 'Processing delayed',
  tooLong: 'The description is too long.',
  fallback: 'We could not get your location',
  added: 'Added',
  description: 'Collected bags on the shore',
);

const _ar = _Strings(
  startRecording: 'ابدأ التسجيل',
  locale: Locale('ar'),
  record: 'تسجيل نشاط',
  category: 'التنظيف',
  typeName: 'تنظيف الشاطئ',
  before: 'قبل (مطلوبة)',
  after: 'بعد (مطلوبة)',
  take: 'التقاط صورة',
  submit: 'إرسال النشاط',
  dubai: 'دبي',
  accepted: 'مقبول',
  processing: 'المعالجة متأخرة',
  tooLong: 'الوصف طويل جدًا.',
  fallback: 'تعذّر تحديد موقعك',
  added: 'تمت الإضافة',
  description: 'جمعت أكياسًا من الشاطئ',
);

/// Pumps the real app shell with a [_Transitions] observer and the fakes.
Future<_Transitions> _pump(WidgetTester tester, Fakes f, Locale locale) async {
  usePhoneSurface(tester);
  final obs = _Transitions();
  await tester.pumpWidget(MultiProvider(
    providers: [
      Provider<ActivityApi>.value(value: f.api),
      Provider<LocationProvider>.value(value: f.location),
      Provider<PhotoPicker>.value(value: f.photos),
    ],
    child: MaterialApp(
      locale: locale,
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: const [
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      navigatorObservers: [obs],
      home: const HomeShell(),
    ),
  ));
  await tester.pumpAndSettle();
  obs.count = 0; // the initial route is not a transition
  return obs;
}

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Future<void> _enter(WidgetTester tester, String key, String text) async {
  final f = find.byKey(ValueKey(key));
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.enterText(f, text);
  await tester.pump();
}

/// Home -> form -> category/type -> fields -> photos (no submit yet).
Future<void> _fillForm(WidgetTester tester, _Strings s) async {
  // The form is embedded in the home page and starts folded up.
  expect(find.byType(RecordActivityForm), findsNothing);
  await _tap(tester, find.text(s.startRecording));
  expect(find.byType(RecordActivityForm), findsOneWidget);

  await _tap(tester, find.widgetWithText(CategoryTile, s.category));
  await _tap(tester, find.byType(DropdownButtonFormField<String>).first);
  await tester.tap(find.text(s.typeName).last);
  await tester.pumpAndSettle();

  await _enter(tester, 'field-description', s.description);
  await _tap(tester, find.byKey(const ValueKey('answer-t-clean-site')));
  await tester.tap(find.text('Beach').last);
  await tester.pumpAndSettle();
  await _enter(tester, 'field-amount', '3');
  await flowNext(tester); // evidence photos

  for (final slot in [s.before, s.after]) {
    await _tap(tester, find.text(slot));
    await tester.tap(find.text(s.take));
    await tester.pumpAndSettle();
  }
  expect(find.text(s.added), findsNWidgets(2));
  await flowNext(tester); // where and when

  // Manual location is the only mode (FR-012, AC 3, FR-020 deferred).
  await _tap(tester, find.byKey(const ValueKey('emirate')));
  await tester.tap(find.text(s.dubai).last);
  await tester.pumpAndSettle();
  await _enter(tester, 'field-area', 'Al Safa');
}

String _text(WidgetTester tester, String key) =>
    tester.widget<TextField>(find.byKey(ValueKey(key))).controller!.text;

void _expectNoVerifiedWording(WidgetTester tester) {
  final texts = [
    for (final w in tester.widgetList<Text>(find.byType(Text)))
      if (w.data != null) w.data!,
  ];
  expect(texts.any((t) => t.toLowerCase().contains('verified')), isFalse);
  expect(texts.any((t) => t.toLowerCase().contains('proof')), isFalse);
}

void main() {
  for (final s in [_en, _ar]) {
    final loc = s.locale.languageCode;

    testWidgets(
        'full flow in $loc: home to accepted in 1 transition with a manual '
        'emirate and no disclaimer note (NFR-013, FR-012, FR-017)',
        (tester) async {
      final f = Fakes();
      final obs = await _pump(tester, f, s.locale);

      await _fillForm(tester, s);
      await _tap(tester, find.text(s.submit)); // form -> status

      expect(find.byType(ActivityStatusScreen), findsOneWidget);
      expect(obs.count, lessThanOrEqualTo(4)); // NFR-013
      expect(obs.count, 1); // the form is on the home page

      final sent = f.api.submits.single;
      expect(sent.key, isNotEmpty);
      expect(sent.request.activityTypeId, 't-clean');
      expect(sent.request.location.toJson()['source'], 'manual');
      expect(f.location.calls, 0);
      expect(sent.request.photos.map((p) => p.kind), ['before', 'after']);

      // No disclaimer note, no "verified" or "proof" wording.
      expect(find.textContaining(loc == 'en' ? 'estimate' : 'تقدير'),
          findsNothing);
      if (loc == 'en') _expectNoVerifiedWording(tester);
      expect(tester.takeException(), isNull); // no overflow at 360 px

      // Status polls submitted -> pending -> accepted without leaving.
      final t = f.api.types.firstWhere((t) => t.id == 't-clean');
      f.api.activities = [
        viewFor(t,
            id: 'created-1', status: ActivityStatus.pendingTechnicalProcessing)
      ];
      await tester.pump(const Duration(seconds: 3));
      expect(find.text(s.processing), findsOneWidget);
      f.api.activities = [
        viewFor(t, id: 'created-1', status: ActivityStatus.accepted)
      ];
      await tester.pump(const Duration(seconds: 3));
      expect(find.text(s.accepted), findsOneWidget);
      expect(find.byType(ActivityStatusScreen), findsOneWidget);
      expect(obs.count, 1); // polling is not navigation
      expect(tester.takeException(), isNull);
      if (loc == 'ar') {
        expect(
            Directionality.of(
                tester.element(find.byType(ActivityStatusScreen))),
            TextDirection.rtl);
      }
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
        'default manual location in $loc: no fallback notice, no device '
        'lookup, status screen (FR-012, NFR-007, AC 3, FR-020 deferred)',
        (tester) async {
      final f = Fakes(location: FakeLocationProvider(position: null));
      final obs = await _pump(tester, f, s.locale);
      await _fillForm(tester, s);
      expect(find.textContaining(s.fallback), findsNothing);
      expect(find.byKey(const ValueKey('emirate')), findsOneWidget);
      await _tap(tester, find.text(s.submit));

      expect(f.location.calls, 0);

      expect(find.byType(ActivityStatusScreen), findsOneWidget);
      expect(obs.count, 1);
      expect(f.api.submits.single.request.location.toJson(), {
        'source': 'manual',
        'emirate': 'Dubai',
        'area': 'Al Safa',
      });
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
        'retry after a network error reuses the Idempotency-Key and creates '
        'one record in $loc (FR-015)', (tester) async {
      final f = Fakes();
      f.api.submitErrors
          .add(const ApiException(status: 0, code: ApiException.networkCode));
      await _pump(tester, f, s.locale);
      await _fillForm(tester, s);
      await _tap(tester, find.text(s.submit));

      expect(f.api.submits, hasLength(1));
      expect(find.byType(RecordActivityForm), findsOneWidget);
      expect(tester.takeException(), isNull);
      // Entered values survive the failure.
      await flowBack(tester);
      expect(find.text(s.added), findsNWidgets(2));
      await flowBack(tester);
      expect(_text(tester, 'field-description'), s.description);
      await flowNext(tester, 2);

      await _tap(tester, find.text(s.submit));
      expect(f.api.submits, hasLength(2));
      expect(f.api.submits[1].key, f.api.submits[0].key);
      expect(f.api.activities, hasLength(1));
      expect(find.byType(ActivityStatusScreen), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
        '422 errors show under their fields and keep every value in $loc '
        '(FR-023)', (tester) async {
      final f = Fakes();
      f.api.submitErrors.add(const ApiException(
        status: 422,
        code: 'validation.failed',
        fieldErrors: [
          FieldError(field: 'description', code: 'description.tooLong'),
          FieldError(
            field: 'amount.value',
            code: 'amount.outOfRange',
            params: {'min': 1, 'max': 2, 'unit': 'bags'},
          ),
        ],
      ));
      await _pump(tester, f, s.locale);
      await _fillForm(tester, s);
      await _tap(tester, find.text(s.submit));

      expect(f.api.submits, hasLength(1));
      expect(find.byType(RecordActivityForm), findsOneWidget);
      final tooLong = find.text(s.tooLong);
      expect(tooLong, findsOneWidget);

      double y(Finder x) => tester.getTopLeft(x).dy;
      final descY = y(find.byKey(const ValueKey('field-description')));
      final amountY = y(find.byKey(const ValueKey('field-amount')));
      // Description error sits below the description and above the amount.
      expect(y(tooLong), greaterThan(descY));
      expect(y(tooLong), lessThan(amountY));

      // The amount error sits below the amount field.
      final amountErr = find.byWidgetPredicate((w) =>
          w is Text &&
          (w.data ?? '')
              .startsWith(loc == 'en' ? 'Enter between' : 'أدخل قيمة'));
      expect(amountErr, findsOneWidget);
      expect(y(amountErr), greaterThan(amountY));
      if (loc == 'en') {
        expect(find.text('Please fix the highlighted fields.'), findsOneWidget);
      }

      expect(_text(tester, 'field-description'), s.description);
      expect(_text(tester, 'field-amount'), '3');
      await flowNext(tester);
      expect(find.text(s.added), findsNWidgets(2));
      expect(tester.takeException(), isNull);
    });

    testWidgets(
        'a 429 on submit shows the wait message and keeps every value in $loc',
        (tester) async {
      final l10n = lookupAppLocalizations(s.locale);
      final f = Fakes();
      f.api.submitErrors.add(const ApiException(
        status: 429,
        code: 'request.rateLimited',
        retryAfterSeconds: 7,
      ));
      await _pump(tester, f, s.locale);
      await _fillForm(tester, s);
      await _tap(tester, find.text(s.submit));

      expect(f.api.submits, hasLength(1));
      expect(find.byType(RecordActivityForm), findsOneWidget);
      expect(find.text(l10n.errRateLimited(7)), findsOneWidget);
      await flowBack(tester);
      expect(find.text(s.added), findsNWidgets(2));
      await flowBack(tester);
      expect(_text(tester, 'field-description'), s.description);
      expect(_text(tester, 'field-amount'), '3');
      expect(tester.takeException(), isNull);
      await flowNext(tester, 2);

      // Retrying reuses the idempotency key (FR-015) and succeeds.
      await _tap(tester, find.text(s.submit));
      expect(f.api.submits, hasLength(2));
      expect(f.api.submits[1].key, f.api.submits[0].key);
      expect(find.byType(ActivityStatusScreen), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });
  }
}
