import 'package:flutter/material.dart';
import 'package:intl/intl.dart' show DateFormat;

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../theme/breakpoints.dart';
import 'category_visuals.dart';
import 'motion.dart';
import 'status_badge.dart';

String _dateOf(BuildContext context, ActivityView a) {
  if (a.submittedAt == null) return '';
  return DateFormat.yMMMd(Localizations.localeOf(context).toString())
      .format(a.submittedAt!.toLocal());
}

String _semantics(BuildContext context, ActivityView a) {
  final l10n = AppLocalizations.of(context);
  return '${a.displayName(Localizations.localeOf(context))}, '
      '${statusLabel(l10n, a.status)}, ${_dateOf(context, a)}';
}

/// Vertical activity card: category image, title, date and status badge.
class ActivityCard extends StatelessWidget {
  const ActivityCard({super.key, required this.activity, required this.onTap});
  final ActivityView activity;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final date = _dateOf(context, activity);
    return LiftCard(
      onTap: onTap,
      semanticsLabel: _semantics(context, activity),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CategoryCover(category: activity.activityType.category, height: 140),
          Padding(
            padding: const EdgeInsets.all(Gap.m + 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  activity.displayName(Localizations.localeOf(context)),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleMedium,
                ),
                if (date.isNotEmpty) ...[
                  const SizedBox(height: Gap.xs),
                  Text(date, style: theme.textTheme.bodySmall),
                ],
                const SizedBox(height: Gap.m - 4),
                StatusChip(status: activity.status),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Horizontal activity card for long lists: thumbnail at the start.
class ActivityRowCard extends StatelessWidget {
  const ActivityRowCard(
      {super.key, required this.activity, required this.onTap});
  final ActivityView activity;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final date = _dateOf(context, activity);
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return LiftCard(
      onTap: onTap,
      semanticsLabel: _semantics(context, activity),
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: 104,
              child: CategoryCover(
                  category: activity.activityType.category, height: 104),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.all(Gap.m),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      activity.displayName(Localizations.localeOf(context)),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleMedium,
                    ),
                    const SizedBox(height: Gap.s),
                    Wrap(
                      spacing: Gap.s + 4,
                      runSpacing: Gap.xs,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        StatusChip(status: activity.status),
                        if (date.isNotEmpty)
                          Text(date, style: theme.textTheme.bodySmall),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsetsDirectional.only(end: Gap.m),
              child: Center(
                child: Icon(rtl ? Icons.chevron_left : Icons.chevron_right,
                    color: theme.colorScheme.onSurfaceVariant),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
