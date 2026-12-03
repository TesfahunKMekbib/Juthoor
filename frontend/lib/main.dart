import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:provider/provider.dart';
import 'l10n/app_localizations.dart';
import 'services/activity_api.dart';
import 'theme/app_theme.dart';
import 'services/device_services.dart';
import 'screens/home_screen.dart';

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

class JuthoorApp extends StatelessWidget {
  const JuthoorApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<Locale?>(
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
        home: const HomeShell(),
      ),
    );
  }
}
