import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../services/error_messages.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import 'activity_cards.dart';
import 'category_visuals.dart';
import 'motion.dart';
import 'section_band.dart';
import 'state_views.dart';
import 'stat_tiles.dart';

/// A. Hero: mission headline, call to action and a photograph.
class HeroSection extends StatelessWidget {
  const HeroSection(
      {super.key, required this.onRecord, required this.onExplore});
  final VoidCallback onRecord;
  final VoidCallback onExplore;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return SectionBand(
      color: scheme.primary,
      child: LayoutBuilder(
        builder: (context, c) {
          final wide = c.maxWidth >= 840;
          final titleStyle = (c.maxWidth >= 1000
                  ? theme.textTheme.displayLarge
                  : (c.maxWidth >= 600
                      ? theme.textTheme.displayMedium
                      : theme.textTheme.displaySmall))
              ?.copyWith(color: scheme.onPrimary);
          final text = Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                header: true,
                child: Text(l10n.heroTitle, style: titleStyle),
              ),
              const SizedBox(height: Gap.l),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 520),
                child: Text(
                  l10n.heroBody,
                  style: theme.textTheme.bodyLarge?.copyWith(
                      color: scheme.onPrimary.withValues(alpha: 0.9),
                      fontSize: 18),
                ),
              ),
              const SizedBox(height: Gap.xl),
              Wrap(
                spacing: Gap.m,
                runSpacing: Gap.m,
                children: [
                  FilledButton.icon(
                    onPressed: onRecord,
                    style: FilledButton.styleFrom(
                      backgroundColor: scheme.secondaryContainer,
                      foregroundColor: scheme.onSecondaryContainer,
                      minimumSize: const Size(64, 56),
                    ),
                    icon: const Icon(Icons.add),
                    label: Text(l10n.recordActivityButton),
                  ),
                  OutlinedButton(
                    onPressed: onExplore,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: scheme.onPrimary,
                      side: BorderSide(
                          color: scheme.onPrimary.withValues(alpha: 0.7)),
                      minimumSize: const Size(64, 56),
                    ),
                    child: Text(l10n.exploreActivities),
                  ),
                ],
              ),
            ],
          );
          final image = ExcludeSemantics(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(AppTheme.radiusLarge),
              child: AspectRatio(
                aspectRatio: wide ? 4 / 5 : 16 / 10,
                child: Image.asset(
                  'assets/images/forest.jpg',
                  fit: BoxFit.cover,
                  cacheWidth: 900,
                  filterQuality: FilterQuality.medium,
                ),
              ),
            ),
          );
          if (wide) {
            return Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Expanded(flex: 6, child: Reveal(child: text)),
                const SizedBox(width: Gap.xxl),
                Expanded(
                    flex: 5,
                    child: Reveal(
                        delay: const Duration(milliseconds: 150),
                        child: image)),
              ],
            );
          }
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [text, const SizedBox(height: Gap.xl), image],
          );
        },
      ),
    );
  }
}

/// B. Overview statistics from the real activity list.
class StatsSection extends StatelessWidget {
  const StatsSection({
    super.key,
    required this.items,
    required this.errorCode,
    required this.errorParams,
    required this.onRetry,
  });

  final List<ActivityView>? items;
  final String? errorCode;
  final Map<String, dynamic> errorParams;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final Widget body;
    if (errorCode != null) {
      body = MessageView.error(context,
          message: messageForCode(l10n, errorCode!, errorParams),
          onRetry: onRetry);
    } else if (items == null) {
      body = const LoadingView();
    } else {
      body = StatTiles(counts: ActivityCounts.from(items!));
    }
    return SectionBand(
      color: scheme.surface,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Reveal(
            child: SectionHeading(title: l10n.statsTitle, body: l10n.statsBody),
          ),
          const SizedBox(height: Gap.xl),
          Reveal(child: body),
        ],
      ),
    );
  }
}

/// C. Categories the activity-types API supports today, as editorial cards.
class CategoriesSection extends StatelessWidget {
  const CategoriesSection({
    super.key,
    required this.categories,
    required this.errorCode,
    required this.errorParams,
    required this.onRetry,
    required this.onPick,
  });

  /// null while loading.
  final List<String>? categories;
  final String? errorCode;
  final Map<String, dynamic> errorParams;
  final VoidCallback onRetry;
  final ValueChanged<String> onPick;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final cats = categories;
    final Widget body;
    if (errorCode != null) {
      body = MessageView.error(context,
          message: messageForCode(l10n, errorCode!, errorParams),
          onRetry: onRetry);
    } else if (cats == null) {
      body = const LoadingView();
    } else if (cats.isEmpty) {
      body = MessageView.error(context,
          message: l10n.formLoadFailed, onRetry: onRetry);
    } else {
      final cols = gridColumns(context, wide: 3, mid: 2).clamp(1, cats.length);
      body = EqualGrid(
        columns: cols,
        gap: Gap.l,
        children: [
          for (final cat in cats)
            LiftCard(
              onTap: () => onPick(cat),
              semanticsLabel: '${categoryTitle(l10n, cat)}. ${l10n.recordThis}',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  CategoryCover(category: cat, height: 200),
                  Padding(
                    padding: const EdgeInsets.all(Gap.l - 4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(categoryTitle(l10n, cat),
                            style: theme.textTheme.headlineSmall),
                        const SizedBox(height: Gap.s),
                        Text(categoryBlurb(l10n, cat),
                            style: theme.textTheme.bodyMedium
                                ?.copyWith(color: scheme.onSurfaceVariant)),
                        const SizedBox(height: Gap.m),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(l10n.recordThis,
                                style: theme.textTheme.labelLarge
                                    ?.copyWith(color: scheme.primary)),
                            const SizedBox(width: Gap.xs),
                            Icon(
                              Directionality.of(context) == TextDirection.rtl
                                  ? Icons.arrow_back
                                  : Icons.arrow_forward,
                              size: 18,
                              color: scheme.primary,
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
        ],
      );
    }
    return SectionBand(
      color: scheme.primaryContainer,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Reveal(
            child: SectionHeading(
                title: l10n.categoriesTitle, body: l10n.categoriesBody),
          ),
          const SizedBox(height: Gap.xl),
          Reveal(child: body),
        ],
      ),
    );
  }
}

/// D. Heading for the embedded form; [form] is the shared form widget.
class RecordSection extends StatelessWidget {
  const RecordSection({super.key, required this.form});
  final Widget form;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return SectionBand(
      color: Theme.of(context).colorScheme.surface,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Reveal(
            child: SectionHeading(
                title: l10n.recordActivityTitle, body: l10n.recordSectionBody),
          ),
          const SizedBox(height: Gap.xl),
          form,
        ],
      ),
    );
  }
}

/// E. Most recent activities as cards.
class RecentSection extends StatelessWidget {
  const RecentSection({
    super.key,
    required this.items,
    required this.errorCode,
    required this.errorParams,
    required this.onRetry,
    required this.onOpen,
    required this.onViewAll,
    this.count = 3,
  });

  final List<ActivityView>? items;
  final String? errorCode;
  final Map<String, dynamic> errorParams;
  final VoidCallback onRetry;
  final ValueChanged<ActivityView> onOpen;
  final VoidCallback onViewAll;
  final int count;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final list = items;
    final Widget body;
    if (errorCode != null) {
      body = MessageView.error(context,
          message: messageForCode(l10n, errorCode!, errorParams),
          onRetry: onRetry);
    } else if (list == null) {
      body = const LoadingView();
    } else if (list.isEmpty) {
      body = MessageView(
        icon: Icons.eco_outlined,
        title: l10n.homeEmptyTitle,
        body: l10n.homeEmptyBody,
      );
    } else {
      final cols = gridColumns(context, wide: 3, mid: 2);
      body = EqualGrid(
        columns: cols,
        gap: Gap.l,
        children: [
          for (final a in list.take(count))
            ActivityCard(activity: a, onTap: () => onOpen(a)),
        ],
      );
    }
    return SectionBand(
      color: theme.colorScheme.surfaceContainer,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Reveal(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                    child: SectionHeading(title: l10n.recentActivitiesTitle)),
                if (list != null && list.isNotEmpty)
                  TextButton.icon(
                    onPressed: onViewAll,
                    iconAlignment: IconAlignment.end,
                    icon: Icon(
                      Directionality.of(context) == TextDirection.rtl
                          ? Icons.arrow_back
                          : Icons.arrow_forward,
                      size: 18,
                    ),
                    label: Text(l10n.viewAllActivities),
                  ),
              ],
            ),
          ),
          const SizedBox(height: Gap.xl),
          Reveal(child: body),
        ],
      ),
    );
  }
}

/// F. The four steps of the real flow.
class HowItWorksSection extends StatelessWidget {
  const HowItWorksSection({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final steps = [
      (l10n.howStep1Title, l10n.howStep1Body),
      (l10n.howStep2Title, l10n.howStep2Body),
      (l10n.howStep3Title, l10n.howStep3Body),
      (l10n.howStep4Title, l10n.howStep4Body),
    ];
    return SectionBand(
      color: scheme.surface,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Reveal(child: SectionHeading(title: l10n.howTitle)),
          const SizedBox(height: Gap.xl),
          Reveal(
            child: LayoutBuilder(
              builder: (context, c) {
                final cols =
                    c.maxWidth >= 900 ? 4 : (c.maxWidth >= 560 ? 2 : 1);
                return EqualGrid(
                  columns: cols,
                  gap: Gap.l,
                  children: [
                    for (var i = 0; i < steps.length; i++)
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            width: 52,
                            height: 52,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: scheme.primary,
                              shape: BoxShape.circle,
                            ),
                            child: Text('${i + 1}',
                                style: theme.textTheme.titleLarge
                                    ?.copyWith(color: scheme.onPrimary)),
                          ),
                          const SizedBox(height: Gap.m),
                          Text(steps[i].$1, style: theme.textTheme.titleMedium),
                          const SizedBox(height: Gap.s),
                          Text(steps[i].$2,
                              style: theme.textTheme.bodyMedium
                                  ?.copyWith(color: scheme.onSurfaceVariant)),
                        ],
                      ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
