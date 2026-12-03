import 'package:flutter/material.dart';

/// Single source of truth for colour, type, shape and component styling.
/// Widgets read everything from `Theme.of(context)` (plus [StatusPalette]),
/// never from literal colours.
class AppTheme {
  AppTheme._();

  /// Deep forest green. Warm sand and clay are the secondary and tertiary
  /// colours; soft sage and warm paper are the surfaces.
  static const Color seed = Color(0xFF1E4D36);

  static const String fontFamily = 'NotoSans';
  static const String displayFontFamily = 'NotoSerif';
  static const List<String> fontFallback = ['NotoSansArabic'];

  /// Corner radii: controls 12, containers 16.
  static const double radiusControl = 12;
  static const double radiusContainer = 20;
  static const double radiusLarge = 28;

  static ThemeData light() => _build(Brightness.light);
  static ThemeData dark() => _build(Brightness.dark);

  static ThemeData _build(Brightness brightness) {
    final scheme = _scheme(brightness);
    final text = _textTheme(scheme);
    final controlShape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(radiusControl),
    );
    final outline = BorderSide(color: scheme.outlineVariant);
    OutlineInputBorder inputBorder(Color color, [double width = 1]) =>
        OutlineInputBorder(
          borderRadius: BorderRadius.circular(radiusControl),
          borderSide: BorderSide(color: color, width: width),
        );

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: scheme,
      fontFamily: fontFamily,
      fontFamilyFallback: fontFallback,
      textTheme: text,
      scaffoldBackgroundColor: scheme.surface,
      visualDensity: VisualDensity.standard,
      materialTapTargetSize: MaterialTapTargetSize.padded,
      extensions: [StatusPalette.of(scheme)],
      appBarTheme: AppBarTheme(
        backgroundColor: scheme.surface,
        foregroundColor: scheme.onSurface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: text.titleLarge,
      ),
      cardTheme: CardThemeData(
        color: scheme.surfaceContainerLowest,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(radiusContainer),
          side: outline,
        ),
      ),
      dividerTheme: DividerThemeData(
        color: scheme.outlineVariant,
        space: 1,
        thickness: 1,
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(64, 48),
          padding: const EdgeInsets.symmetric(horizontal: 24),
          shape: controlShape,
          textStyle: text.labelLarge,
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          minimumSize: const Size(64, 48),
          padding: const EdgeInsets.symmetric(horizontal: 24),
          shape: controlShape,
          elevation: 0,
          textStyle: text.labelLarge,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(64, 48),
          padding: const EdgeInsets.symmetric(horizontal: 24),
          shape: controlShape,
          side: BorderSide(color: scheme.outline),
          textStyle: text.labelLarge,
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 16),
          shape: controlShape,
          textStyle: text.labelLarge,
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(minimumSize: const Size(48, 48)),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: scheme.surfaceContainerLowest,
        isDense: false,
        contentPadding: const EdgeInsetsDirectional.symmetric(
          horizontal: 16,
          vertical: 14,
        ),
        border: inputBorder(scheme.outline),
        enabledBorder: inputBorder(scheme.outline),
        focusedBorder: inputBorder(scheme.primary, 2),
        errorBorder: inputBorder(scheme.error),
        focusedErrorBorder: inputBorder(scheme.error, 2),
        disabledBorder: inputBorder(scheme.outlineVariant),
        hintStyle: text.bodyLarge?.copyWith(color: scheme.onSurfaceVariant),
        helperStyle: text.bodySmall,
        errorStyle: text.bodySmall?.copyWith(color: scheme.error),
      ),
      dropdownMenuTheme: DropdownMenuThemeData(
        textStyle: text.bodyLarge,
        menuStyle: MenuStyle(
          backgroundColor:
              WidgetStatePropertyAll(scheme.surfaceContainerLowest),
          surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: scheme.surfaceContainerLowest,
        selectedColor: scheme.primaryContainer,
        side: outline,
        labelStyle: text.labelLarge,
        secondaryLabelStyle: text.labelLarge,
        showCheckmark: true,
        checkmarkColor: scheme.onPrimaryContainer,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(8),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: SegmentedButton.styleFrom(
          minimumSize: const Size(48, 48),
          textStyle: text.labelLarge,
          side: BorderSide(color: scheme.outline),
          selectedBackgroundColor: scheme.primaryContainer,
          selectedForegroundColor: scheme.onPrimaryContainer,
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: scheme.surfaceContainer,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        height: 72,
        indicatorColor: scheme.secondaryContainer,
        labelTextStyle: WidgetStateProperty.resolveWith(
          (states) => text.labelMedium?.copyWith(
            fontWeight: states.contains(WidgetState.selected)
                ? FontWeight.w700
                : FontWeight.w500,
            color: states.contains(WidgetState.selected)
                ? scheme.onSurface
                : scheme.onSurfaceVariant,
          ),
        ),
      ),
      navigationRailTheme: NavigationRailThemeData(
        backgroundColor: scheme.surfaceContainer,
        indicatorColor: scheme.secondaryContainer,
        selectedLabelTextStyle: text.labelLarge?.copyWith(
          color: scheme.onSurface,
          fontWeight: FontWeight.w700,
        ),
        unselectedLabelTextStyle: text.labelLarge?.copyWith(
          color: scheme.onSurfaceVariant,
        ),
        minWidth: 80,
        minExtendedWidth: 240,
      ),
      listTileTheme: ListTileThemeData(
        minVerticalPadding: 12,
        titleTextStyle: text.bodyLarge,
        subtitleTextStyle: text.bodyMedium?.copyWith(
          color: scheme.onSurfaceVariant,
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: scheme.inverseSurface,
        contentTextStyle: text.bodyMedium?.copyWith(
          color: scheme.onInverseSurface,
        ),
        actionTextColor: scheme.inversePrimary,
        shape: controlShape,
        width: null,
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: scheme.surfaceContainerHigh,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(28),
        ),
        titleTextStyle: text.titleLarge,
        contentTextStyle: text.bodyMedium,
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: scheme.surfaceContainerLow,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        ),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: scheme.primary,
        linearTrackColor: scheme.surfaceContainerHighest,
        circularTrackColor: Colors.transparent,
      ),
      tooltipTheme: TooltipThemeData(
        textStyle: text.bodySmall?.copyWith(color: scheme.onInverseSurface),
      ),
    );
  }

  static ColorScheme _scheme(Brightness brightness) {
    final base = ColorScheme.fromSeed(seedColor: seed, brightness: brightness);
    if (brightness == Brightness.dark) {
      return base.copyWith(
        secondary: const Color(0xFFE3CFA5),
        onSecondary: const Color(0xFF3B2B10),
        secondaryContainer: const Color(0xFF54431F),
        onSecondaryContainer: const Color(0xFFF7E8C8),
        tertiary: const Color(0xFFF0B49B),
        onTertiary: const Color(0xFF4A200E),
        tertiaryContainer: const Color(0xFF69361F),
        onTertiaryContainer: const Color(0xFFFADBCD),
      );
    }
    return base.copyWith(
      primary: const Color(0xFF1E4D36),
      onPrimary: const Color(0xFFFFFFFF),
      primaryContainer: const Color(0xFFD6E7D8),
      onPrimaryContainer: const Color(0xFF0B2A1B),
      secondary: const Color(0xFF6B5230),
      onSecondary: const Color(0xFFFFFFFF),
      secondaryContainer: const Color(0xFFF1E4C6),
      onSecondaryContainer: const Color(0xFF3A2A0E),
      tertiary: const Color(0xFF8F4A2B),
      onTertiary: const Color(0xFFFFFFFF),
      tertiaryContainer: const Color(0xFFF5D9CB),
      onTertiaryContainer: const Color(0xFF3D1908),
      surface: const Color(0xFFFBF8F1),
      onSurface: const Color(0xFF1C1C17),
      onSurfaceVariant: const Color(0xFF47483F),
      surfaceContainerLowest: const Color(0xFFFFFFFF),
      surfaceContainerLow: const Color(0xFFF6F2E8),
      surfaceContainer: const Color(0xFFF0EBDD),
      surfaceContainerHigh: const Color(0xFFE9E4D4),
      surfaceContainerHighest: const Color(0xFFE2DDCB),
      outline: const Color(0xFF75766B),
      outlineVariant: const Color(0xFFD3CEBF),
    );
  }

  /// Deep forest background for the hero, footer and image overlays. Dark in
  /// both themes, with white text on it (contrast above 10:1).
  static Color band(Brightness b) =>
      b == Brightness.dark ? const Color(0xFF133220) : const Color(0xFF1E4D36);
  static const Color onBand = Color(0xFFFFFFFF);

  /// Subtle elevation for raised cards (hover and feature cards only).
  static List<BoxShadow> shadow(ColorScheme s, {bool raised = false}) => [
        BoxShadow(
          color: s.shadow.withValues(alpha: raised ? 0.14 : 0.06),
          blurRadius: raised ? 24 : 12,
          offset: Offset(0, raised ? 10 : 4),
        ),
      ];

  /// Type scale. Body text is never below 14 sp, labels never below 12 sp.
  static TextTheme _textTheme(ColorScheme s) {
    TextStyle style(double size, FontWeight w, double height,
            {double spacing = 0}) =>
        TextStyle(
          fontFamily: fontFamily,
          fontFamilyFallback: fontFallback,
          fontSize: size,
          fontWeight: w,
          height: height,
          letterSpacing: spacing,
          color: s.onSurface,
        );
    // Display sizes use a serif for an editorial voice; Arabic falls back to
    // Noto Sans Arabic bold.
    TextStyle display(double size, double height) => TextStyle(
          fontFamily: displayFontFamily,
          fontFamilyFallback: fontFallback,
          fontSize: size,
          fontWeight: FontWeight.w700,
          height: height,
          letterSpacing: -0.5,
          color: s.onSurface,
        );
    return TextTheme(
      displayLarge: display(64, 1.1),
      displayMedium: display(52, 1.12),
      displaySmall: display(40, 1.18),
      headlineLarge: display(36, 1.22),
      headlineMedium: display(30, 1.25),
      headlineSmall: display(26, 1.3),
      titleLarge: style(20, FontWeight.w600, 1.4),
      titleMedium: style(16, FontWeight.w600, 1.5),
      titleSmall: style(14, FontWeight.w600, 1.43),
      bodyLarge: style(17, FontWeight.w400, 1.6),
      bodyMedium: style(14, FontWeight.w400, 1.5),
      bodySmall:
          style(14, FontWeight.w400, 1.43).copyWith(color: s.onSurfaceVariant),
      labelLarge: style(14, FontWeight.w600, 1.43),
      labelMedium: style(12, FontWeight.w600, 1.33, spacing: 0.2),
      labelSmall: style(12, FontWeight.w500, 1.33, spacing: 0.2),
    );
  }
}

/// Semantic status colours. Status is always shown as colour + icon + text.
/// Every foreground/background pair meets WCAG AA (4.5:1) for text.
@immutable
class StatusPalette extends ThemeExtension<StatusPalette> {
  const StatusPalette({
    required this.successFg,
    required this.successBg,
    required this.warningFg,
    required this.warningBg,
    required this.errorFg,
    required this.errorBg,
    required this.neutralFg,
    required this.neutralBg,
  });

  final Color successFg;
  final Color successBg;
  final Color warningFg;
  final Color warningBg;
  final Color errorFg;
  final Color errorBg;
  final Color neutralFg;
  final Color neutralBg;

  factory StatusPalette.of(ColorScheme s) {
    final dark = s.brightness == Brightness.dark;
    return StatusPalette(
      successFg: s.onPrimaryContainer,
      successBg: s.primaryContainer,
      // Amber: the only non-green accent, reserved for "needs your action".
      warningFg: dark ? const Color(0xFFFFD99A) : const Color(0xFF6B4300),
      warningBg: dark ? const Color(0xFF4A3200) : const Color(0xFFFFE9C2),
      errorFg: s.onErrorContainer,
      errorBg: s.errorContainer,
      neutralFg: s.onSurfaceVariant,
      neutralBg: s.surfaceContainerHigh,
    );
  }

  /// The palette of the current theme; derived from the colour scheme when
  /// the theme does not carry the extension (e.g. a bare test MaterialApp).
  static StatusPalette of_(BuildContext context) {
    final theme = Theme.of(context);
    return theme.extension<StatusPalette>() ??
        StatusPalette.of(theme.colorScheme);
  }

  @override
  StatusPalette copyWith({
    Color? successFg,
    Color? successBg,
    Color? warningFg,
    Color? warningBg,
    Color? errorFg,
    Color? errorBg,
    Color? neutralFg,
    Color? neutralBg,
  }) =>
      StatusPalette(
        successFg: successFg ?? this.successFg,
        successBg: successBg ?? this.successBg,
        warningFg: warningFg ?? this.warningFg,
        warningBg: warningBg ?? this.warningBg,
        errorFg: errorFg ?? this.errorFg,
        errorBg: errorBg ?? this.errorBg,
        neutralFg: neutralFg ?? this.neutralFg,
        neutralBg: neutralBg ?? this.neutralBg,
      );

  @override
  StatusPalette lerp(StatusPalette? other, double t) {
    if (other == null) return this;
    Color l(Color a, Color b) => Color.lerp(a, b, t)!;
    return StatusPalette(
      successFg: l(successFg, other.successFg),
      successBg: l(successBg, other.successBg),
      warningFg: l(warningFg, other.warningFg),
      warningBg: l(warningBg, other.warningBg),
      errorFg: l(errorFg, other.errorFg),
      errorBg: l(errorBg, other.errorBg),
      neutralFg: l(neutralFg, other.neutralFg),
      neutralBg: l(neutralBg, other.neutralBg),
    );
  }
}

extension StatusPaletteContext on BuildContext {
  StatusPalette get statusPalette => StatusPalette.of_(this);
}
