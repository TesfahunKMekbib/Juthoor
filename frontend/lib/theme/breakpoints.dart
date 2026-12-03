import 'package:flutter/widgets.dart';

/// Material 3 window size classes: compact < 600, medium < 840, expanded.
enum WindowSize {
  compact,
  medium,
  expanded;

  static WindowSize of(double width) {
    if (width < 600) return WindowSize.compact;
    if (width < 840) return WindowSize.medium;
    return WindowSize.expanded;
  }

  static WindowSize ofContext(BuildContext context) =>
      of(MediaQuery.sizeOf(context).width);
}

/// 8 dp spacing grid.
class Gap {
  Gap._();
  static const double xs = 4;
  static const double s = 8;
  static const double m = 16;
  static const double l = 24;
  static const double xl = 32;
  static const double xxl = 48;

  /// Readable content width on large screens.
  static const double contentMaxWidth = 1040;
  static const double narrowMaxWidth = 720;
}
