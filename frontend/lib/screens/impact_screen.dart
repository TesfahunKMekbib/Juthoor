import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_localizations.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import '../widgets/app_card.dart';
import '../widgets/page_body.dart';
import '../widgets/state_views.dart';

enum _Audience { me, community }

enum _Period { month, year, lifetime }

class ImpactScreen extends StatefulWidget {
  const ImpactScreen({super.key});

  @override
  State<ImpactScreen> createState() => _ImpactScreenState();
}

class _ImpactScreenState extends State<ImpactScreen> {
  _Audience _audience = _Audience.me;
  _Period _period = _Period.month;

  bool get _hasSampleData =>
      _audience == _Audience.me && _period == _Period.month;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final wide = WindowSize.ofContext(context) == WindowSize.expanded;

    final filters = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _FieldLabel(l10n.impactViewFor),
        const SizedBox(height: Gap.s),
        _SegmentedChoices<_Audience>(
          options: [
            (_Audience.me, l10n.impactAudienceMe),
            (_Audience.community, l10n.impactAudienceCommunity),
          ],
          selected: _audience,
          onSelected: (value) => setState(() => _audience = value),
        ),
        const SizedBox(height: Gap.l - 4),
        _FieldLabel(l10n.impactTimePeriod),
        const SizedBox(height: Gap.s),
        _SegmentedChoices<_Period>(
          options: [
            (_Period.month, l10n.impactPeriodMonth),
            (_Period.year, l10n.impactPeriodYear),
            (_Period.lifetime, l10n.impactPeriodLifetime),
          ],
          selected: _period,
          onSelected: (value) => setState(() => _period = value),
        ),
      ],
    );

    final categories = AppCard(
      child: Padding(
        padding: const EdgeInsets.all(Gap.m + 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _SectionTitle(l10n.impactByCategory),
            const SizedBox(height: Gap.m),
            _CategoryProgress(
              label: l10n.impactCategoryTransit,
              percentage: 60,
            ),
            const SizedBox(height: Gap.m),
            _CategoryProgress(
              label: l10n.impactCategoryRecycling,
              percentage: 25,
            ),
            const SizedBox(height: Gap.m),
            _CategoryProgress(
              label: l10n.impactCategoryPlanting,
              percentage: 15,
            ),
          ],
        ),
      ),
    );
    final copy = FilledButton.icon(
      onPressed: _copyImpact,
      icon: const Icon(Icons.copy_outlined, size: 20),
      label: Text(l10n.impactCopyButton),
    );

    final Widget body;
    if (!_hasSampleData) {
      body = const _EmptyImpactState();
    } else if (wide) {
      body = Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const _SummaryCard(),
                const SizedBox(height: Gap.l),
                categories,
              ],
            ),
          ),
          const SizedBox(width: Gap.l),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const _PrivacyCard(),
                const SizedBox(height: Gap.l),
                copy,
              ],
            ),
          ),
        ],
      );
    } else {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const _SummaryCard(),
          const SizedBox(height: Gap.m),
          categories,
          const SizedBox(height: Gap.m),
          const _PrivacyCard(),
          const SizedBox(height: Gap.l),
          copy,
        ],
      );
    }

    return ColoredBox(
      color: theme.colorScheme.surface,
      child: SingleChildScrollView(
        child: PageBody(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Semantics(
                header: true,
                child: Text(l10n.impactScreenTitle,
                    style: theme.textTheme.headlineSmall),
              ),
              const SizedBox(height: Gap.l),
              if (wide)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 480),
                    child: filters,
                  ),
                )
              else
                filters,
              const SizedBox(height: Gap.l),
              body,
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _copyImpact() async {
    final l10n = AppLocalizations.of(context);
    final summary = l10n.impactCopySummary;
    final copiedMessage = l10n.impactCopied;
    await Clipboard.setData(ClipboardData(text: summary));
    if (!mounted) return;
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      SnackBar(content: Text(copiedMessage)),
    );
  }
}

class _FieldLabel extends StatelessWidget {
  const _FieldLabel(this.label);
  final String label;

  @override
  Widget build(BuildContext context) =>
      Text(label, style: Theme.of(context).textTheme.labelLarge);
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.title);
  final String title;

  @override
  Widget build(BuildContext context) => Semantics(
        header: true,
        child: Text(title, style: Theme.of(context).textTheme.titleMedium),
      );
}

class _SegmentedChoices<T> extends StatelessWidget {
  const _SegmentedChoices({
    required this.options,
    required this.selected,
    required this.onSelected,
  });

  /// Stable id paired with its localized label.
  final List<(T, String)> options;
  final T selected;
  final ValueChanged<T> onSelected;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        for (var i = 0; i < options.length; i++) ...[
          if (i > 0) const SizedBox(width: Gap.s),
          Expanded(
            child: _OptionButton(
              label: options[i].$2,
              selected: options[i].$1 == selected,
              onTap: () => onSelected(options[i].$1),
            ),
          ),
        ],
      ],
    );
  }
}

class _OptionButton extends StatelessWidget {
  const _OptionButton({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final fg = selected ? scheme.onPrimaryContainer : scheme.onSurface;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      child: Material(
        color:
            selected ? scheme.primaryContainer : scheme.surfaceContainerLowest,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppTheme.radiusControl),
          side: BorderSide(color: selected ? scheme.primary : scheme.outline),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Center(
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (selected) ...[
                      ExcludeSemantics(
                        child: Icon(Icons.check, size: 18, color: fg),
                      ),
                      const SizedBox(width: Gap.xs),
                    ],
                    Flexible(
                      child: Text(
                        label,
                        maxLines: 2,
                        textAlign: TextAlign.center,
                        style: theme.textTheme.labelLarge?.copyWith(color: fg),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard();

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final fg = scheme.onPrimaryContainer;
    return Container(
      padding: const EdgeInsets.all(Gap.l),
      decoration: BoxDecoration(
        color: scheme.primaryContainer,
        borderRadius: BorderRadius.circular(AppTheme.radiusContainer),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            l10n.impactThisMonth,
            style: theme.textTheme.labelMedium?.copyWith(color: fg),
          ),
          const SizedBox(height: Gap.s),
          Text(
            l10n.impactDistanceValue,
            style: theme.textTheme.displaySmall?.copyWith(color: fg),
          ),
          const SizedBox(height: Gap.s),
          Text(
            l10n.impactDrivingDescription,
            style: theme.textTheme.bodyLarge?.copyWith(color: fg),
          ),
          const SizedBox(height: Gap.xs),
          Text(
            l10n.impactEmissionsAvoided,
            style: theme.textTheme.bodyMedium?.copyWith(color: fg),
          ),
        ],
      ),
    );
  }
}

class _CategoryProgress extends StatelessWidget {
  const _CategoryProgress({required this.label, required this.percentage});
  final String label;
  final int percentage;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return Semantics(
      label: l10n.impactCategorySemantics(label, percentage),
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(child: Text(label, style: theme.textTheme.bodyMedium)),
                Text('$percentage%', style: theme.textTheme.labelLarge),
              ],
            ),
            const SizedBox(height: Gap.s),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(
                value: percentage / 100,
                minHeight: 8,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PrivacyCard extends StatelessWidget {
  const _PrivacyCard();

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return AppCard(
      child: Padding(
        padding: const EdgeInsets.all(Gap.m + 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.shield_outlined,
                    size: 22, color: theme.colorScheme.primary),
                const SizedBox(width: Gap.s),
                Expanded(
                  child: Text(l10n.impactPrivacyTitle,
                      style: theme.textTheme.titleMedium),
                ),
              ],
            ),
            const SizedBox(height: Gap.s),
            Text(l10n.impactPrivacyBody, style: theme.textTheme.bodyMedium),
            const SizedBox(height: Gap.m),
            const _IllustrativeHeatmap(),
          ],
        ),
      ),
    );
  }
}

/// Illustrative heat grid: two broad areas of denser activity. Decorative
/// only (the semantics label says so); no real data.
class _IllustrativeHeatmap extends StatelessWidget {
  const _IllustrativeHeatmap();

  // Intensity 0..3 per cell, 4 rows x 10 columns.
  static const _cells = [
    [0, 1, 1, 0, 0, 0, 0, 0, 1, 0],
    [1, 3, 2, 1, 0, 0, 1, 2, 2, 1],
    [1, 2, 3, 1, 0, 0, 2, 3, 3, 1],
    [0, 1, 1, 0, 0, 0, 1, 2, 1, 0],
  ];

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final steps = [
      scheme.surfaceContainerHigh,
      scheme.primaryContainer,
      scheme.primary.withValues(alpha: 0.6),
      scheme.primary,
    ];
    return Semantics(
      label: AppLocalizations.of(context).impactHeatmapSemantics,
      image: true,
      child: ExcludeSemantics(
        child: Column(
          children: [
            for (final row in _cells)
              Padding(
                padding: const EdgeInsets.only(bottom: 3),
                child: Row(
                  children: [
                    for (final v in row)
                      Expanded(
                        child: Container(
                          height: 20,
                          margin: const EdgeInsets.symmetric(horizontal: 1.5),
                          decoration: BoxDecoration(
                            color: steps[v],
                            borderRadius: BorderRadius.circular(3),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _EmptyImpactState extends StatelessWidget {
  const _EmptyImpactState();

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AppCard(
      child: MessageView(
        icon: Icons.insights_outlined,
        title: l10n.impactEmptyTitle,
        body: l10n.impactEmptyBody,
      ),
    );
  }
}
