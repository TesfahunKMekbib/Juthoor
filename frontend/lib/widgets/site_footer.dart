import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import 'brand.dart';
import 'section_band.dart';

/// Footer: brand, one-line description, navigation links, copyright.
class SiteFooter extends StatelessWidget {
  const SiteFooter({
    super.key,
    required this.onHome,
    required this.onActivities,
    required this.onRecord,
  });

  final VoidCallback onHome;
  final VoidCallback onActivities;
  final VoidCallback onRecord;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final wide = MediaQuery.sizeOf(context).width >= 1000;

    Widget link(String label, VoidCallback onTap) => TextButton(
          onPressed: onTap,
          style: TextButton.styleFrom(foregroundColor: AppTheme.onBand),
          child: Text(label),
        );

    final about = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Brand(onColor: Colors.white),
        const SizedBox(height: Gap.m),
        ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Text(
            l10n.footerTagline,
            style: theme.textTheme.bodyMedium
                ?.copyWith(color: AppTheme.onBand.withValues(alpha: 0.85)),
          ),
        ),
      ],
    );
    final links = Wrap(
      spacing: Gap.s,
      children: [
        link(l10n.tabHome, onHome),
        link(l10n.tabActivities, onActivities),
        link(l10n.recordActivityButton, onRecord),
      ],
    );

    return SectionBand(
      color: AppTheme.band(theme.brightness),
      padTop: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (wide)
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [Expanded(child: about), links],
            )
          else ...[
            about,
            const SizedBox(height: Gap.l),
            links,
          ],
          const SizedBox(height: Gap.l),
          Divider(color: AppTheme.onBand.withValues(alpha: 0.2)),
          const SizedBox(height: Gap.m),
          Text(
            l10n.footerRights,
            style: theme.textTheme.bodySmall
                ?.copyWith(color: AppTheme.onBand.withValues(alpha: 0.85)),
          ),
        ],
      ),
    );
  }
}
