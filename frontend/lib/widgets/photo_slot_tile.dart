import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../services/device_services.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';

/// Localised name of a photo kind (photo, before, after, receipt).
String photoKindLabel(AppLocalizations l10n, String kind) => switch (kind) {
      'before' => l10n.photoKindBefore,
      'after' => l10n.photoKindAfter,
      'receipt' => l10n.photoKindReceipt,
      _ => l10n.photoKindPhoto,
    };

/// One evidence photo slot (FR-021). Tapping offers camera or gallery, and
/// removal when a photo is set. At least 56 dp high (NFR-015).
class PhotoSlotTile extends StatelessWidget {
  const PhotoSlotTile({
    super.key,
    required this.kind,
    required this.required,
    required this.photo,
    required this.onPick,
    required this.onRemove,
  });

  final String kind;
  final bool required;
  final PhotoUpload? photo;
  final ValueChanged<PhotoSource> onPick;
  final VoidCallback onRemove;

  Future<void> _open(BuildContext context) async {
    final l10n = AppLocalizations.of(context);
    final action = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: Text(l10n.photoTake),
              onTap: () => Navigator.pop(ctx, 'camera'),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: Text(l10n.photoChoose),
              onTap: () => Navigator.pop(ctx, 'gallery'),
            ),
            if (photo != null)
              ListTile(
                leading: const Icon(Icons.delete_outline),
                title: Text(l10n.photoRemove),
                onTap: () => Navigator.pop(ctx, 'remove'),
              ),
          ],
        ),
      ),
    );
    switch (action) {
      case 'camera':
        onPick(PhotoSource.camera);
      case 'gallery':
        onPick(PhotoSource.gallery);
      case 'remove':
        onRemove();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final name = photoKindLabel(l10n, kind);
    final label =
        required ? l10n.photoSlotRequired(name) : l10n.photoSlotOptional(name);
    final added = photo != null;
    final status = added ? l10n.photoAddedLabel : l10n.addPhoto;
    final radius = BorderRadius.circular(AppTheme.radiusControl);
    return Semantics(
      button: true,
      label: '$label, $status',
      excludeSemantics: true,
      onTap: () => _open(context),
      child: Material(
        color: scheme.surfaceContainerLowest,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(color: scheme.outline),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _open(context),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 72),
            child: Padding(
              padding: const EdgeInsetsDirectional.all(Gap.s + 4),
              child: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      width: 56,
                      height: 56,
                      child: added
                          ? Image.memory(
                              photo!.bytes,
                              fit: BoxFit.cover,
                              errorBuilder: (_, __, ___) => ColoredBox(
                                  color: scheme.surfaceContainerHigh),
                            )
                          : ColoredBox(
                              color: scheme.surfaceContainerHigh,
                              child: Icon(Icons.add_a_photo_outlined,
                                  color: scheme.onSurfaceVariant),
                            ),
                    ),
                  ),
                  const SizedBox(width: Gap.m - 4),
                  Expanded(
                      child: Text(label, style: theme.textTheme.bodyLarge)),
                  const SizedBox(width: Gap.s),
                  if (added)
                    Icon(Icons.check_circle, size: 20, color: scheme.primary),
                  if (added) const SizedBox(width: Gap.xs),
                  Flexible(
                    child: Text(
                      status,
                      style: theme.textTheme.labelLarge
                          ?.copyWith(color: scheme.primary),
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
