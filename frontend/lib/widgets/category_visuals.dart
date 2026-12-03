import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../theme/app_theme.dart';
import 'record_activity_form.dart' show categoryLabel;

/// Bundled photo for an activity category, or null when there is none.
String? categoryImage(String category) => switch (category) {
      'planting' => 'assets/images/planting.jpg',
      'cleanup' => 'assets/images/cleanup.jpg',
      'recycling' => 'assets/images/recycling.jpg',
      'waste' => 'assets/images/waste.jpg',
      'water' => 'assets/images/water.jpg',
      'energy' => 'assets/images/energy.jpg',
      _ => null, // 'other' uses its icon on a tonal block
    };

IconData categoryIcon(String category) => switch (category) {
      'planting' => Icons.park_outlined,
      'cleanup' => Icons.cleaning_services_outlined,
      'recycling' => Icons.recycling,
      'waste' => Icons.compost_outlined,
      'water' => Icons.water_drop_outlined,
      'energy' => Icons.bolt_outlined,
      _ => Icons.eco_outlined,
    };

String categoryBlurb(AppLocalizations l10n, String category) =>
    switch (category) {
      'planting' => l10n.categoryPlantingBlurb,
      'cleanup' => l10n.categoryCleanupBlurb,
      'recycling' => l10n.categoryRecyclingBlurb,
      'waste' => l10n.categoryWasteBlurb,
      'water' => l10n.categoryWaterBlurb,
      'energy' => l10n.categoryEnergyBlurb,
      'other' => l10n.categoryOtherBlurb,
      _ => l10n.categoryGenericBlurb,
    };

/// One-line description for a category: the localized description the
/// activity-types API returns for its first type when present, otherwise the
/// bundled text.
String categoryDescription(AppLocalizations l10n, Locale locale,
    String category, Iterable<ActivityType> types) {
  for (final t in types) {
    if (t.category != category) continue;
    final text = t.description?.of(locale) ?? '';
    if (text.isNotEmpty) return text;
  }
  return categoryBlurb(l10n, category);
}

/// Cover image for [category] (cropped to fill), or a tinted block with the
/// category icon when no photo exists. Decorative: hidden from semantics.
class CategoryCover extends StatelessWidget {
  const CategoryCover({super.key, required this.category, this.height = 160});
  final String category;
  final double height;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final image = categoryImage(category);
    return ExcludeSemantics(
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: image != null
            ? Image.asset(image,
                fit: BoxFit.cover,
                cacheWidth: 900,
                filterQuality: FilterQuality.medium)
            : ColoredBox(
                color: scheme.secondaryContainer,
                child: Icon(categoryIcon(category),
                    size: 48, color: scheme.onSecondaryContainer),
              ),
      ),
    );
  }
}

/// Localised category name, exposed for cards.
String categoryTitle(AppLocalizations l10n, String category) =>
    categoryLabel(l10n, category);

const double coverRadius = AppTheme.radiusContainer;
