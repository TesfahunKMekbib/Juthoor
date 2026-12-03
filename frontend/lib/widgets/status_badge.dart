import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../theme/app_theme.dart';

String statusLabel(AppLocalizations l10n, ActivityStatus s) => switch (s) {
      ActivityStatus.submitted => l10n.statusSubmitted,
      ActivityStatus.accepted => l10n.statusAccepted,
      ActivityStatus.returnedForCorrection => l10n.statusReturned,
      ActivityStatus.rejected => l10n.statusRejected,
      ActivityStatus.pendingTechnicalProcessing => l10n.statusPending,
      ActivityStatus.draft => l10n.statusDraft,
    };

IconData statusIcon(ActivityStatus s) => switch (s) {
      ActivityStatus.accepted => Icons.check_circle_outline,
      ActivityStatus.rejected => Icons.cancel_outlined,
      ActivityStatus.returnedForCorrection => Icons.undo,
      ActivityStatus.pendingTechnicalProcessing => Icons.hourglass_empty,
      ActivityStatus.draft => Icons.edit_note,
      ActivityStatus.submitted => Icons.schedule,
    };

/// Foreground / background colours for a status (from the theme).
({Color fg, Color bg}) statusColors(BuildContext context, ActivityStatus s) {
  final p = context.statusPalette;
  return switch (s) {
    ActivityStatus.accepted => (fg: p.successFg, bg: p.successBg),
    ActivityStatus.rejected => (fg: p.errorFg, bg: p.errorBg),
    ActivityStatus.returnedForCorrection => (fg: p.warningFg, bg: p.warningBg),
    _ => (fg: p.neutralFg, bg: p.neutralBg),
  };
}

/// Status as icon + text on a tinted background, so it is never colour-only
/// (NFR-015).
class StatusChip extends StatelessWidget {
  const StatusChip({super.key, required this.status});
  final ActivityStatus status;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final c = statusColors(context, status);
    return Container(
      padding: const EdgeInsetsDirectional.fromSTEB(8, 4, 12, 4),
      decoration: BoxDecoration(
        color: c.bg,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(statusIcon(status), size: 16, color: c.fg),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              statusLabel(l10n, status),
              style: Theme.of(context)
                  .textTheme
                  .labelMedium
                  ?.copyWith(color: c.fg),
            ),
          ),
        ],
      ),
    );
  }
}
