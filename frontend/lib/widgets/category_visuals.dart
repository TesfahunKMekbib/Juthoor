import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../theme/app_theme.dart';
import 'record_activity_form.dart' show categoryLabel;

/// Bundled photo for an activity category, or null when there is none.
String? categoryImage(String category) => switch (category) {
      'planting' => 'assets/images/planting.jpg',
      'cleanup' => 'assets/images/cleanup.jpg',
      _ => null,
    };

IconData categoryIcon(String category) => switch (category) {
      'planting' => Icons.park_outlined,
      'cleanup' => Icons.cleaning_services_outlined,
      'recycling' => Icons.recycling,
      'water' => Icons.water_drop_outlined,
      'energy' => Icons.bolt_outlined,
      _ => Icons.eco_outlined,
    };

String categoryBlurb(AppLocalizations l10n, String category) =>
    switch (category) {
      'planting' => l10n.categoryPlantingBlurb,
      'cleanup' => l10n.categoryCleanupBlurb,
      _ => l10n.categoryGenericBlurb,
    };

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
                    size: 40, color: scheme.onSecondaryContainer),
              ),
      ),
    );
  }
}

/// Localised category name, exposed for cards.
String categoryTitle(AppLocalizations l10n, String category) =>
    categoryLabel(l10n, category);

const double coverRadius = AppTheme.radiusContainer;
