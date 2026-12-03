import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../theme/breakpoints.dart';

/// Centred loading indicator with an accessible label.
class LoadingView extends StatelessWidget {
  const LoadingView({super.key});

  @override
  Widget build(BuildContext context) => const Center(
        child: Padding(
          padding: EdgeInsets.all(Gap.xl),
          child: CircularProgressIndicator(),
        ),
      );
}

/// Empty or error state: icon, title, optional body and optional action.
/// Left-aligned text block inside a centred, width-capped column.
class MessageView extends StatelessWidget {
  const MessageView({
    super.key,
    required this.icon,
    required this.title,
    this.body,
    this.actionLabel,
    this.onAction,
    this.isError = false,
  });

  final IconData icon;
  final String title;
  final String? body;
  final String? actionLabel;
  final VoidCallback? onAction;
  final bool isError;

  /// Error state with a retry action.
  factory MessageView.error(
    BuildContext context, {
    required String message,
    required VoidCallback onRetry,
  }) =>
      MessageView(
        icon: Icons.error_outline,
        title: message,
        actionLabel: AppLocalizations.of(context).retry,
        onAction: onRetry,
        isError: true,
      );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: Padding(
          padding: const EdgeInsets.all(Gap.l),
          child: Semantics(
            liveRegion: isError,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: isError
                        ? scheme.errorContainer
                        : scheme.surfaceContainerHigh,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    icon,
                    color: isError
                        ? scheme.onErrorContainer
                        : scheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: Gap.m),
                Text(title,
                    textAlign: TextAlign.center,
                    style: theme.textTheme.titleMedium),
                if (body != null) ...[
                  const SizedBox(height: Gap.s),
                  Text(body!,
                      textAlign: TextAlign.center,
                      style: theme.textTheme.bodyMedium
                          ?.copyWith(color: scheme.onSurfaceVariant)),
                ],
                if (actionLabel != null) ...[
                  const SizedBox(height: Gap.l),
                  FilledButton.tonal(
                    onPressed: onAction,
                    child: Text(actionLabel!),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Bold section heading with an optional trailing action.
class SectionHeader extends StatelessWidget {
  const SectionHeader(this.text, {super.key, this.actionLabel, this.onAction});
  final String text;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(text, style: Theme.of(context).textTheme.titleMedium),
          ),
        ),
        if (actionLabel != null && onAction != null)
          TextButton(onPressed: onAction, child: Text(actionLabel!)),
      ],
    );
  }
}
