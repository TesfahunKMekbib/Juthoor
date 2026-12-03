import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:provider/provider.dart';
import 'l10n/app_localizations.dart';
import 'services/activity_api.dart';
import 'theme/app_theme.dart';
import 'services/device_services.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';
import 'auth/auth_controller.dart';

/// In-app language override. `null` follows the device locale (NFR-016).
final ValueNotifier<Locale?> appLocale = ValueNotifier<Locale?>(null);

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(
    MultiProvider(
      providers: [
        // Base URL: --dart-define=API_BASE_URL (see defaultApiBaseUrl).
        Provider<ActivityApi>(create: (_) => HttpActivityApi()),
        Provider<LocationProvider>(
          create: (_) => const GeolocatorLocationProvider(),
        ),
        Provider<PhotoPicker>(create: (_) => ImagePickerPhotoPicker()),
      ],
      child: const JuthoorApp(),
    ),
  );
}

class JuthoorApp extends StatefulWidget {
  /// [auth] is injectable for tests; by default the app starts signed out.
  const JuthoorApp({super.key, this.auth});

  final AuthController? auth;

  @override
  State<JuthoorApp> createState() => _JuthoorAppState();
}

class _JuthoorAppState extends State<JuthoorApp> {
  late final AuthController _auth = widget.auth ?? AuthController();

  @override
  void dispose() {
    if (widget.auth == null) _auth.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider<AuthController>.value(
      value: _auth,
      child: ValueListenableBuilder<Locale?>(
        valueListenable: appLocale,
        builder: (context, locale, _) => MaterialApp(
          debugShowCheckedModeBanner: false,
          onGenerateTitle: (context) => AppLocalizations.of(context).appTitle,
          locale: locale,
          localizationsDelegates: const [
            AppLocalizations.delegate,
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          supportedLocales: AppLocalizations.supportedLocales,
          theme: AppTheme.light(),
          darkTheme: AppTheme.dark(),
          home: const _AuthGate(),
        ),
      ),
    );
  }
}

/// Login until signed in, then the app shell.
class _AuthGate extends StatelessWidget {
  const _AuthGate();

  @override
  Widget build(BuildContext context) {
    final signedIn = context.select<AuthController, bool>((a) => a.signedIn);
    return signedIn ? const HomeShell() : const LoginScreen();
  }
}
