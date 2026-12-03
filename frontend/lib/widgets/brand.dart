import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../theme/breakpoints.dart';

/// Leaf mark and wordmark.
class Brand extends StatelessWidget {
  const Brand({super.key, this.onColor});

  /// Colour for the wordmark and mark when on a dark band.
  final Color? onColor;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final markBg = onColor == null ? scheme.primary : scheme.secondaryContainer;
    final markFg =
        onColor == null ? scheme.onPrimary : scheme.onSecondaryContainer;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        ExcludeSemantics(
          child: Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: markBg,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(Icons.eco, color: markFg),
          ),
        ),
        const SizedBox(width: Gap.s + 4),
        Flexible(
          child: Text(
            AppLocalizations.of(context).appTitle,
            overflow: TextOverflow.ellipsis,
            maxLines: 1,
            style: theme.textTheme.headlineSmall
                ?.copyWith(color: onColor, fontSize: 24),
          ),
        ),
      ],
    );
  }
}
