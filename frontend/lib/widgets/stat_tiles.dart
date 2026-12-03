import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import 'motion.dart';
import 'section_band.dart';
import 'status_badge.dart';

/// Counts derived from the participant's real activity list.
class ActivityCounts {
  const ActivityCounts({
    required this.total,
    required this.accepted,
    required this.pending,
    required this.returned,
    required this.rejected,
  });

  final int total;
  final int accepted;

  /// Submitted plus pending technical processing.
  final int pending;
  final int returned;
  final int rejected;

  factory ActivityCounts.from(List<ActivityView> items) {
    int n(bool Function(ActivityStatus s) test) =>
        items.where((a) => test(a.status)).length;
    return ActivityCounts(
      total: items.length,
      accepted: n((s) => s == ActivityStatus.accepted),
      pending: n((s) =>
          s == ActivityStatus.submitted ||
          s == ActivityStatus.pendingTechnicalProcessing),
      returned: n((s) => s == ActivityStatus.returnedForCorrection),
      rejected: n((s) => s == ActivityStatus.rejected),
    );
  }
}

/// Whether [s] belongs to the "pending" group.
bool isPendingStatus(ActivityStatus s) =>
    s == ActivityStatus.submitted ||
    s == ActivityStatus.pendingTechnicalProcessing;

/// Five overview tiles with animated counters. Each tile is announced as
/// "label: count".
class StatTiles extends StatelessWidget {
  const StatTiles({super.key, required this.counts, this.dense = false});
  final ActivityCounts counts;

  /// Smaller tiles for list pages.
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final palette = context.statusPalette;
    final scheme = Theme.of(context).colorScheme;
    final tiles = [
      _Tile(
        label: l10n.statTotal,
        value: counts.total,
        icon: Icons.inventory_2_outlined,
        bg: scheme.surfaceContainerLowest,
        fg: scheme.onSurface,
        border: scheme.outlineVariant,
        dense: dense,
      ),
      _Tile(
        label: l10n.statusAccepted,
        value: counts.accepted,
        icon: statusIcon(ActivityStatus.accepted),
        bg: palette.successBg,
        fg: palette.successFg,
        dense: dense,
      ),
      _Tile(
        label: l10n.statPending,
        value: counts.pending,
        icon: statusIcon(ActivityStatus.submitted),
        bg: palette.neutralBg,
        fg: palette.neutralFg,
        dense: dense,
      ),
      _Tile(
        label: l10n.statusReturned,
        value: counts.returned,
        icon: statusIcon(ActivityStatus.returnedForCorrection),
        bg: palette.warningBg,
        fg: palette.warningFg,
        dense: dense,
      ),
      _Tile(
        label: l10n.statusRejected,
        value: counts.rejected,
        icon: statusIcon(ActivityStatus.rejected),
        bg: palette.errorBg,
        fg: palette.errorFg,
        dense: dense,
      ),
    ];
    return LayoutBuilder(
      builder: (context, c) {
        final cols = c.maxWidth >= 900 ? 5 : (c.maxWidth >= 560 ? 3 : 2);
        // Dense tiles on narrow windows: three per row.
        return EqualGrid(
            columns: dense && cols == 2 ? 3 : cols,
            gap: dense ? Gap.s + 4 : Gap.m,
            children: tiles);
      },
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({
    required this.label,
    required this.value,
    required this.icon,
    required this.bg,
    required this.fg,
    this.border,
    this.dense = false,
  });

  final String label;
  final int value;
  final IconData icon;
  final Color bg;
  final Color fg;
  final Color? border;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = AppLocalizations.of(context);
    return Semantics(
      label: l10n.homeStatusCountSemantics(label, value),
      excludeSemantics: true,
      child: Container(
        padding: EdgeInsets.all(dense ? Gap.m - 4 : Gap.m + 4),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(AppTheme.radiusContainer),
          border: border == null ? null : Border.all(color: border!),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!dense) ...[
              Icon(icon, color: fg, size: 24),
              const SizedBox(height: Gap.m),
            ],
            CountUp(
              value: value,
              style: (dense
                      ? theme.textTheme.headlineSmall
                      : theme.textTheme.displaySmall)
                  ?.copyWith(color: fg),
            ),
            const SizedBox(height: Gap.xs),
            Text(label, style: theme.textTheme.labelLarge?.copyWith(color: fg)),
          ],
        ),
      ),
    );
  }
}
