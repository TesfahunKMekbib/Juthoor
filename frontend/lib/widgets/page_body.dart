import 'package:flutter/material.dart';

import '../theme/breakpoints.dart';

/// Centres [child] and caps it at [maxWidth], with page margins that grow
/// with the window (16 compact, 24 medium, 32 expanded).
class PageBody extends StatelessWidget {
  const PageBody({
    super.key,
    required this.child,
    this.maxWidth = Gap.contentMaxWidth,
    this.verticalPadding = Gap.l,
  });

  final Widget child;
  final double maxWidth;
  final double verticalPadding;

  static double horizontalMargin(double width) =>
      switch (WindowSize.of(width)) {
        WindowSize.compact => Gap.m,
        WindowSize.medium => Gap.l,
        WindowSize.expanded => Gap.xl,
      };

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final h = horizontalMargin(constraints.maxWidth);
        return Align(
          alignment: AlignmentDirectional.topCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: maxWidth),
            child: Padding(
              padding: EdgeInsetsDirectional.fromSTEB(
                  h, verticalPadding, h, verticalPadding),
              child: child,
            ),
          ),
        );
      },
    );
  }
}
