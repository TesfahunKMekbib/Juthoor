import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'ui_harness.dart';

/// Renders every redesigned screen to PNG when SCREENSHOT_DIR is set, e.g.
///   SCREENSHOT_DIR=/tmp/juthoor-ui-shots flutter test test/ui/screenshots_test.dart
/// Without it the same screens are still rendered (smoke check), nothing is
/// written, and no golden files exist in the repo.
void main() {
  final outDir = Platform.environment['SCREENSHOT_DIR'];
  final targets = {
    'mobile': mobileShotSize,
    'desktop': desktopSize,
  };

  for (final screen in uiScreens().entries) {
    for (final target in targets.entries) {
      for (final code in ['en', 'ar']) {
        for (final dark in [false, true]) {
          final suffix = dark ? '_dark' : '';
          testWidgets('renders ${screen.key} ${target.key} $code$suffix',
              (tester) async {
            final key = GlobalKey();
            await pumpUi(tester, screen.value.build,
                pushed: screen.value.pushed,
                signedIn: screen.value.signedIn,
                size: target.value,
                locale: Locale(code),
                pixelRatio: 2,
                brightness: dark ? Brightness.dark : Brightness.light,
                boundaryKey: key);
            await screen.value.after?.call(tester, Locale(code));
            if (screen.value.fullPage) {
              await fitToPage(tester, target.value, pixelRatio: 2);
            }
            expect(tester.takeException(), isNull);
            if (outDir != null) {
              await savePng(tester, key,
                  '$outDir/${screen.key}_${target.key}_$code$suffix.png',
                  pixelRatio: 1);
            }
          });
        }
      }
    }
  }
}
