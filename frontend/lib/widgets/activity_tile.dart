import 'package:flutter/material.dart';
import 'package:intl/intl.dart' show DateFormat;

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../theme/breakpoints.dart';
import 'app_card.dart';
import 'status_badge.dart';

/// One activity row: name, status badge, date. Used in a list that sits in a
/// single outlined card (no nested cards). At least 72 dp high.
class ActivityTile extends StatelessWidget {
  const ActivityTile({super.key, required this.activity, required this.onTap});

  final ActivityView activity;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final locale = Localizations.localeOf(context);
    final name = activity.displayName(locale);
    final status = statusLabel(l10n, activity.status);
    final date = activity.submittedAt == null
        ? ''
        : DateFormat.yMd(locale.toString())
            .format(activity.submittedAt!.toLocal());
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return Semantics(
      button: true,
      label: '$name, $status, $date',
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 72),
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
                horizontal: Gap.m, vertical: 12),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.titleSmall),
                      const SizedBox(height: Gap.s),
                      Wrap(
                        spacing: Gap.s,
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
                const SizedBox(width: Gap.s),
                Icon(rtl ? Icons.chevron_left : Icons.chevron_right,
                    color: theme.colorScheme.onSurfaceVariant),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Outlined card holding [children] separated by hairlines.
class ActivityListCard extends StatelessWidget {
  const ActivityListCard({super.key, required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      child: Column(
        children: [
          for (var i = 0; i < children.length; i++) ...[
            if (i > 0) const Divider(),
            children[i],
          ],
        ],
      ),
    );
  }
}
