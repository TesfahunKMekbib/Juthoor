import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'ui_harness.dart';

/// Pumps each key screen at phone and desktop sizes in English and Arabic
/// (RTL), and at text scale 1.3, and asserts no overflow or layout exception
/// (NFR-015, NFR-016, NFR-017).
void main() {
  final sizes = {
    'phone 360x800': phoneSize,
    'desktop 1440x900': desktopSize,
  };
  final locales = {
    'en': const Locale('en'),
    'ar': const Locale('ar'),
  };

  for (final screen in uiScreens().entries) {
    for (final size in sizes.entries) {
      for (final loc in locales.entries) {
        for (final scale in [1.0, 1.3]) {
          testWidgets(
              '${screen.key} lays out at ${size.key}, ${loc.key}, '
              'text x$scale without overflow', (tester) async {
            await pumpUi(tester, screen.value.build,
                pushed: screen.value.pushed,
                signedIn: screen.value.signedIn,
                size: size.value,
                locale: loc.value,
                textScale: scale);
            await screen.value.after?.call(tester, loc.value);
            expect(tester.takeException(), isNull);
            final dir =
                Directionality.of(tester.element(find.byType(Scaffold).first));
            expect(
              dir,
              loc.key == 'ar' ? TextDirection.rtl : TextDirection.ltr,
            );
          });
        }
      }
    }
  }

  testWidgets('dark theme builds the home screen without exceptions',
      (tester) async {
    await pumpUi(tester, uiScreens()['home']!.build,
        size: phoneSize,
        locale: const Locale('en'),
        brightness: Brightness.dark);
    expect(tester.takeException(), isNull);
  });
}
