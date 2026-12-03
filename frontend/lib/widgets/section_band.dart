import 'package:flutter/material.dart';

import '../theme/breakpoints.dart';

/// Full-bleed background band with centred, width-capped content.
class SectionBand extends StatelessWidget {
  const SectionBand({
    super.key,
    required this.color,
    required this.child,
    this.maxWidth = 1200,
    this.padTop = true,
    this.padBottom = true,
  });

  final Color color;
  final Widget child;
  final double maxWidth;
  final bool padTop;
  final bool padBottom;

  static double verticalPadding(double width) => switch (WindowSize.of(width)) {
        WindowSize.compact => 48,
        WindowSize.medium => 64,
        WindowSize.expanded => 88,
      };

  static double horizontalMargin(double width) =>
      switch (WindowSize.of(width)) {
        WindowSize.compact => 20,
        WindowSize.medium => 32,
        WindowSize.expanded => 48,
      };

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final h = horizontalMargin(width);
    final v = verticalPadding(width);
    return ColoredBox(
      color: color,
      child: Center(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: maxWidth),
          child: Padding(
            padding: EdgeInsetsDirectional.fromSTEB(
                h, padTop ? v : 0, h, padBottom ? v : 0),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// Section heading: serif title and an optional lead paragraph.
class SectionHeading extends StatelessWidget {
  const SectionHeading({
    super.key,
    required this.title,
    this.body,
    this.onColor,
  });

  final String title;
  final String? body;

  /// Text colour when placed on a dark band.
  final Color? onColor;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final wide = WindowSize.ofContext(context) != WindowSize.compact;
    final titleStyle =
        (wide ? theme.textTheme.displaySmall : theme.textTheme.headlineMedium)
            ?.copyWith(color: onColor);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(header: true, child: Text(title, style: titleStyle)),
        if (body != null) ...[
          const SizedBox(height: Gap.m),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640),
            child: Text(
              body!,
              style: theme.textTheme.bodyLarge?.copyWith(
                color: onColor ?? theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        ],
      ],
    );
  }
}

/// Lays [children] out in [columns] equal-width columns; rows share a height.
class EqualGrid extends StatelessWidget {
  const EqualGrid({
    super.key,
    required this.columns,
    required this.children,
    this.gap = 24,
  });

  final int columns;
  final List<Widget> children;
  final double gap;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (var i = 0; i < children.length; i += columns) {
      final slice = children.skip(i).take(columns).toList();
      if (rows.isNotEmpty) rows.add(SizedBox(height: gap));
      rows.add(
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var j = 0; j < columns; j++) ...[
                if (j > 0) SizedBox(width: gap),
                Expanded(
                  child: j < slice.length ? slice[j] : const SizedBox.shrink(),
                ),
              ],
            ],
          ),
        ),
      );
    }
    return Column(children: rows);
  }
}

/// Column count for a grid that should be [wide] columns on expanded windows,
/// [mid] on medium and one on compact.
int gridColumns(BuildContext context, {int wide = 3, int mid = 2}) =>
    switch (WindowSize.ofContext(context)) {
      WindowSize.compact => 1,
      WindowSize.medium => mid,
      WindowSize.expanded => wide,
    };
