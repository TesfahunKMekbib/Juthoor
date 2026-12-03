import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/auth/auth_controller.dart';
import 'package:juthoor/auth/demo_credentials.dart';
import 'package:juthoor/l10n/app_localizations.dart';
import 'package:juthoor/main.dart';
import 'package:juthoor/screens/home_screen.dart';
import 'package:juthoor/screens/login_screen.dart';
import 'package:juthoor/services/activity_api.dart';
import 'package:juthoor/services/device_services.dart';
import 'package:provider/provider.dart';

import '../fakes/fake_activity_api.dart';

Future<AuthController> _pumpRoot(
  WidgetTester tester, {
  Locale locale = const Locale('en'),
  bool signedIn = false,
  Size size = const Size(360, 800),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  appLocale.value = locale;
  addTearDown(() => appLocale.value = null);
  final f = Fakes();
  final auth = AuthController(initiallySignedIn: signedIn);
  await tester.pumpWidget(MultiProvider(
    providers: [
      Provider<ActivityApi>.value(value: f.api),
      Provider<LocationProvider>.value(value: f.location),
      Provider<PhotoPicker>.value(value: f.photos),
    ],
    child: JuthoorApp(auth: auth),
  ));
  await tester.pumpAndSettle();
  return auth;
}

Future<void> _signIn(WidgetTester tester, String email, String password) async {
  await tester.enterText(find.byKey(const ValueKey('login-email')), email);
  await tester.enterText(
      find.byKey(const ValueKey('login-password')), password);
  await tester.tap(find.byType(FilledButton));
  await tester.pump();
}

void main() {
  for (final code in ['en', 'ar']) {
    final l10n = lookupAppLocalizations(Locale(code));

    testWidgets('the app starts on the login screen [$code]', (tester) async {
      await _pumpRoot(tester, locale: Locale(code));
      expect(find.byType(LoginScreen), findsOneWidget);
      expect(find.byType(HomeShell), findsNothing);
      expect(find.text(l10n.signInTitle), findsWidgets); // title and button
      expect(find.text(l10n.emailLabel), findsOneWidget);
      expect(find.text(l10n.passwordLabel), findsOneWidget);
      // No dead-end links or social buttons.
      expect(find.byType(TextButton), findsNothing);
      expect(find.byType(OutlinedButton), findsNothing);
    });

    testWidgets('empty fields show validation messages [$code]',
        (tester) async {
      await _pumpRoot(tester, locale: Locale(code));
      await tester.tap(find.byType(FilledButton));
      await tester.pump();
      expect(find.text(l10n.errEmailRequired), findsOneWidget);
      expect(find.text(l10n.errPasswordRequired), findsOneWidget);
      expect(find.byType(LoginScreen), findsOneWidget);
    });

    testWidgets('an invalid email shows a format message [$code]',
        (tester) async {
      await _pumpRoot(tester, locale: Locale(code));
      await _signIn(tester, 'not-an-email', 'whatever');
      expect(find.text(l10n.errEmailInvalid), findsOneWidget);
      expect(find.text(l10n.errPasswordRequired), findsNothing);
    });

    testWidgets('a wrong password shows the error and stays put [$code]',
        (tester) async {
      await _pumpRoot(tester, locale: Locale(code));
      await _signIn(tester, DemoCredentials.email, 'wrong-password');
      // Loading state while the short wait runs.
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
          isNull);
      await tester.pump(const Duration(milliseconds: 700));
      expect(find.text(l10n.errInvalidCredentials), findsOneWidget);
      expect(find.byType(LoginScreen), findsOneWidget);
      expect(find.byType(HomeShell), findsNothing);
      // The form is usable again.
      expect(find.byType(CircularProgressIndicator), findsNothing);
    });

    testWidgets('an unknown account gets the same error [$code]',
        (tester) async {
      await _pumpRoot(tester, locale: Locale(code));
      await _signIn(tester, 'someone@example.com', DemoCredentials.password);
      await tester.pump(const Duration(milliseconds: 700));
      expect(find.text(l10n.errInvalidCredentials), findsOneWidget);
    });

    testWidgets('correct credentials open the home page [$code]',
        (tester) async {
      final auth = await _pumpRoot(tester, locale: Locale(code));
      await _signIn(tester, DemoCredentials.email, DemoCredentials.password);
      expect(auth.signedIn, isFalse); // still waiting
      await tester.pump(const Duration(milliseconds: 700));
      await tester.pumpAndSettle();
      expect(auth.signedIn, isTrue);
      expect(find.byType(HomeShell), findsOneWidget);
      expect(find.byType(LoginScreen), findsNothing);
      expect(find.text(l10n.heroTitle), findsOneWidget);
    });

    testWidgets('sign out on a wide window returns to login [$code]',
        (tester) async {
      final auth = await _pumpRoot(tester,
          locale: Locale(code), signedIn: true, size: const Size(1440, 900));
      expect(find.byType(HomeShell), findsOneWidget);
      await tester.tap(find.byTooltip(l10n.accountMenu));
      await tester.pumpAndSettle();
      expect(find.text(DemoCredentials.email), findsOneWidget);
      await tester.tap(find.text(l10n.signOut));
      await tester.pumpAndSettle();
      expect(auth.signedIn, isFalse);
      expect(find.byType(LoginScreen), findsOneWidget);
      expect(find.byType(HomeShell), findsNothing);
    });

    testWidgets('sign out from the phone menu returns to login [$code]',
        (tester) async {
      await _pumpRoot(tester, locale: Locale(code), signedIn: true);
      await tester.tap(find.byTooltip(l10n.menuLabel));
      await tester.pumpAndSettle();
      expect(find.text(l10n.signedInAs(DemoCredentials.email)), findsOneWidget);
      await tester.tap(find.text(l10n.signOut));
      await tester.pumpAndSettle();
      expect(find.byType(LoginScreen), findsOneWidget);
    });
  }

  testWidgets('the password field can be shown and hidden', (tester) async {
    await _pumpRoot(tester);
    bool obscured() => tester
        .widget<EditableText>(find.descendant(
            of: find.byKey(const ValueKey('login-password')),
            matching: find.byType(EditableText)))
        .obscureText;
    expect(obscured(), isTrue);
    await tester.tap(find.byTooltip('Show password'));
    await tester.pump();
    expect(obscured(), isFalse);
    await tester.tap(find.byTooltip('Hide password'));
    await tester.pump();
    expect(obscured(), isTrue);
  });

  test('credentials are matched case-insensitively on the email only',
      () async {
    final auth = AuthController(signInDelay: Duration.zero);
    expect(
        await auth.signIn(' Participant@Juthoor.ae ', 'juthoor@2026'), isFalse);
    expect(
        await auth.signIn(' Participant@Juthoor.ae ', DemoCredentials.password),
        isTrue);
    expect(auth.email, DemoCredentials.email);
    auth.signOut();
    expect(auth.signedIn, isFalse);
    expect(auth.email, isNull);
  });
}
