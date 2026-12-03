import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import 'category_visuals.dart';
import 'motion.dart';

/// One step of the guided record flow.
class FlowStep {
  const FlowStep({required this.icon, required this.title});
  final IconData icon;
  final String title;
}

/// Progress through the guided flow. Horizontal (one row, titles under the
/// nodes) on narrow windows, vertical (a side panel) on wide ones. Steps up
/// to [reached] can be tapped to go back or forward again.
class StepProgress extends StatelessWidget {
  const StepProgress({
    super.key,
    required this.steps,
    required this.current,
    required this.reached,
    required this.onSelect,
    this.vertical = false,
  });

  final List<FlowStep> steps;
  final int current;
  final int reached;
  final ValueChanged<int> onSelect;
  final bool vertical;

  Widget _node(BuildContext context, int i) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    final done = i < current;
    final active = i == current;
    final Color bg;
    final Color fg;
    BoxBorder? border;
    if (active) {
      bg = scheme.primary;
      fg = scheme.onPrimary;
    } else if (done) {
      bg = scheme.primaryContainer;
      fg = scheme.onPrimaryContainer;
    } else {
      bg = Colors.transparent;
      fg = scheme.onSurfaceVariant;
      border = Border.all(color: scheme.outline, width: 1.5);
    }
    final label = active
        ? l10n.stepCurrentLabel(steps[i].title, i + 1, steps.length)
        : done
            ? l10n.stepDoneLabel(steps[i].title, i + 1, steps.length)
            : l10n.stepTodoLabel(steps[i].title, i + 1, steps.length);
    final canTap = i <= reached && !active;
    return Semantics(
      button: canTap,
      selected: active,
      label: label,
      excludeSemantics: true,
      onTap: canTap ? () => onSelect(i) : null,
      child: SizedBox(
        width: 48,
        height: 48,
        child: Center(
          child: Material(
            color: bg,
            shape: CircleBorder(
                side: border == null
                    ? BorderSide.none
                    : BorderSide(color: scheme.outline, width: 1.5)),
            child: InkResponse(
              onTap: canTap ? () => onSelect(i) : null,
              radius: 28,
              child: SizedBox(
                width: 44,
                height: 44,
                child: Icon(done ? Icons.check : steps[i].icon,
                    size: 22, color: fg),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    if (vertical) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < steps.length; i++) ...[
            Row(
              children: [
                _node(context, i),
                const SizedBox(width: Gap.m - 4),
                Expanded(
                  child: ExcludeSemantics(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(l10n.stepProgress(i + 1, steps.length),
                            style: theme.textTheme.labelMedium
                                ?.copyWith(color: scheme.onSurfaceVariant)),
                        Text(
                          steps[i].title,
                          style: theme.textTheme.titleSmall?.copyWith(
                              fontWeight: i == current
                                  ? FontWeight.w700
                                  : FontWeight.w500),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
            if (i < steps.length - 1)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: Padding(
                  padding: const EdgeInsetsDirectional.only(start: 23),
                  child: Container(
                    width: 2,
                    height: 28,
                    color: i < current ? scheme.primary : scheme.outlineVariant,
                  ),
                ),
              ),
          ],
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var i = 0; i < steps.length; i++)
              Expanded(
                child: Column(
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: i == 0
                              ? const SizedBox(height: 2)
                              : Container(
                                  height: 2,
                                  color: i <= current
                                      ? scheme.primary
                                      : scheme.outlineVariant),
                        ),
                        _node(context, i),
                        Expanded(
                          child: i == steps.length - 1
                              ? const SizedBox(height: 2)
                              : Container(
                                  height: 2,
                                  color: i < current
                                      ? scheme.primary
                                      : scheme.outlineVariant),
                        ),
                      ],
                    ),
                    ExcludeSemantics(
                      child: Text(
                        steps[i].title,
                        textAlign: TextAlign.center,
                        style: theme.textTheme.labelMedium?.copyWith(
                            fontWeight: i == current
                                ? FontWeight.w700
                                : FontWeight.w500,
                            color: i == current
                                ? scheme.onSurface
                                : scheme.onSurfaceVariant),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
        const SizedBox(height: Gap.s),
        Text(
          l10n.stepProgress(current + 1, steps.length),
          textAlign: TextAlign.center,
          style: theme.textTheme.bodySmall,
        ),
      ],
    );
  }
}

/// A large selectable category tile: photo (or icon on a tonal block), name
/// and a one-line description.
class CategoryTile extends StatelessWidget {
  const CategoryTile({
    super.key,
    required this.category,
    required this.title,
    required this.description,
    required this.selected,
    required this.onTap,
  });

  final String category;
  final String title;
  final String description;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final radius = BorderRadius.circular(AppTheme.radiusContainer);
    return Semantics(
      button: true,
      selected: selected,
      label: '$title. $description',
      excludeSemantics: true,
      onTap: onTap,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: AnimatedContainer(
          duration: reducedMotion(context)
              ? Duration.zero
              : const Duration(milliseconds: 150),
          decoration: BoxDecoration(
            color: selected
                ? scheme.primaryContainer
                : scheme.surfaceContainerLowest,
            borderRadius: radius,
            border: Border.all(
              color: selected ? scheme.primary : scheme.outlineVariant,
              width: selected ? 2.5 : 1,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              onTap: onTap,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Stack(
                    children: [
                      CategoryCover(category: category, height: 104),
                      if (selected)
                        PositionedDirectional(
                          top: Gap.s,
                          end: Gap.s,
                          child: ExcludeSemantics(
                            child: Container(
                              decoration: BoxDecoration(
                                color: scheme.surface,
                                shape: BoxShape.circle,
                              ),
                              child: Icon(Icons.check_circle,
                                  size: 28, color: scheme.primary),
                            ),
                          ),
                        ),
                    ],
                  ),
                  Padding(
                    padding: const EdgeInsets.all(Gap.m - 4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(title,
                            style: theme.textTheme.titleMedium?.copyWith(
                                color: selected
                                    ? scheme.onPrimaryContainer
                                    : null)),
                        const SizedBox(height: Gap.xs),
                        Text(
                          description,
                          style: theme.textTheme.bodySmall?.copyWith(
                              color: selected
                                  ? scheme.onPrimaryContainer
                                  : scheme.onSurfaceVariant),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// One row of the final summary: icon, caption and value.
class SummaryRow extends StatelessWidget {
  const SummaryRow(
      {super.key,
      required this.icon,
      required this.caption,
      required this.value});
  final IconData icon;
  final String caption;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: Gap.xs + 2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ExcludeSemantics(child: Icon(icon, size: 22, color: scheme.primary)),
          const SizedBox(width: Gap.m - 4),
          Expanded(
            child: Wrap(
              spacing: Gap.s,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(caption,
                    style: theme.textTheme.labelLarge
                        ?.copyWith(color: scheme.onSurfaceVariant)),
                Text(value, style: theme.textTheme.bodyLarge),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The type name of an activity type for [locale].
String typeName(ActivityType t, Locale locale) => t.name.of(locale);
