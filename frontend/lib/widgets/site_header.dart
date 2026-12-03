import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../theme/breakpoints.dart';
import 'brand.dart';
import 'section_band.dart';

/// Width below which the header collapses into a menu button.
const double headerCollapseWidth = 960;

/// Horizontal site header: brand, Home, Activities, the record call to action
/// and an account control. Below [headerCollapseWidth] the links move into a
/// menu sheet.
class SiteHeader extends StatelessWidget implements PreferredSizeWidget {
  const SiteHeader({
    super.key,
    required this.currentIndex,
    required this.onNavigate,
    required this.onRecord,
    this.email,
    this.onSignOut,
  });

  final int currentIndex;
  final ValueChanged<int> onNavigate;
  final VoidCallback onRecord;

  /// Signed-in participant; null hides the account control.
  final String? email;
  final VoidCallback? onSignOut;

  @override
  Size get preferredSize => const Size.fromHeight(72);

  void _openMenu(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(Gap.s, 0, Gap.s, Gap.m),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (email != null)
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(
                      Gap.m, 0, Gap.m, Gap.s),
                  child: Text(l10n.signedInAs(email!),
                      style: Theme.of(ctx).textTheme.bodySmall),
                ),
              ListTile(
                selected: currentIndex == 0,
                leading: const Icon(Icons.home_outlined),
                title: Text(l10n.tabHome),
                onTap: () {
                  Navigator.pop(ctx);
                  onNavigate(0);
                },
              ),
              ListTile(
                selected: currentIndex == 1,
                leading: const Icon(Icons.checklist_outlined),
                title: Text(l10n.tabActivities),
                onTap: () {
                  Navigator.pop(ctx);
                  onNavigate(1);
                },
              ),
              if (onSignOut != null)
                ListTile(
                  leading: const Icon(Icons.logout),
                  title: Text(l10n.signOut),
                  onTap: () {
                    Navigator.pop(ctx);
                    onSignOut!();
                  },
                ),
              Padding(
                padding: const EdgeInsets.all(Gap.m),
                child: FilledButton.icon(
                  onPressed: () {
                    Navigator.pop(ctx);
                    onRecord();
                  },
                  icon: const Icon(Icons.add),
                  label: Text(l10n.recordActivityButton),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    return Material(
      color: scheme.surface,
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: scheme.outlineVariant)),
        ),
        child: SafeArea(
          bottom: false,
          child: LayoutBuilder(
            builder: (context, c) {
              // Larger text needs more room before the links fit in one row.
              final textScale = MediaQuery.textScalerOf(context).scale(1);
              final collapsed = c.maxWidth <
                  headerCollapseWidth * (textScale < 1 ? 1 : textScale);
              return SectionBand(
                color: Colors.transparent,
                maxWidth: 1200,
                padTop: false,
                padBottom: false,
                child: SizedBox(
                  height: 71,
                  child: Row(
                    children: [
                      Semantics(
                        button: true,
                        label: l10n.tabHome,
                        excludeSemantics: true,
                        onTap: () => onNavigate(0),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(12),
                          onTap: () => onNavigate(0),
                          child: const Padding(
                            padding: EdgeInsets.symmetric(vertical: 8),
                            child: Brand(),
                          ),
                        ),
                      ),
                      const Spacer(),
                      if (collapsed) ...[
                        if (email != null) _Avatar(email: email!),
                        IconButton(
                          tooltip: l10n.menuLabel,
                          icon: const Icon(Icons.menu),
                          onPressed: () => _openMenu(context),
                        ),
                      ] else ...[
                        _NavLink(
                          label: l10n.tabHome,
                          selected: currentIndex == 0,
                          onTap: () => onNavigate(0),
                        ),
                        const SizedBox(width: Gap.xs),
                        _NavLink(
                          label: l10n.tabActivities,
                          selected: currentIndex == 1,
                          onTap: () => onNavigate(1),
                        ),
                        const SizedBox(width: Gap.m),
                        FilledButton.icon(
                          onPressed: onRecord,
                          icon: const Icon(Icons.add),
                          label: Text(l10n.recordActivityButton),
                        ),
                        if (email != null) ...[
                          const SizedBox(width: Gap.m),
                          _AccountMenu(email: email!, onSignOut: onSignOut),
                        ],
                      ],
                    ],
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

class _NavLink extends StatelessWidget {
  const _NavLink(
      {required this.label, required this.selected, required this.onTap});
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      selected: selected,
      child: TextButton(
        onPressed: onTap,
        style: TextButton.styleFrom(
          foregroundColor: selected ? scheme.primary : scheme.onSurfaceVariant,
        ),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 4),
          decoration: BoxDecoration(
            border: Border(
              bottom: BorderSide(
                color: selected ? scheme.primary : Colors.transparent,
                width: 2,
              ),
            ),
          ),
          child: Text(label),
        ),
      ),
    );
  }
}

String initialsOf(String email) {
  final local = email.split('@').first;
  final parts =
      local.split(RegExp(r'[._\-]')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  final first = parts.first[0];
  final second = parts.length > 1 ? parts[1][0] : '';
  return (first + second).toUpperCase();
}

class _Avatar extends StatelessWidget {
  const _Avatar({required this.email});
  final String email;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ExcludeSemantics(
      child: CircleAvatar(
        radius: 18,
        backgroundColor: scheme.secondaryContainer,
        child: Text(
          initialsOf(email),
          style: Theme.of(context)
              .textTheme
              .labelLarge
              ?.copyWith(color: scheme.onSecondaryContainer),
        ),
      ),
    );
  }
}

class _AccountMenu extends StatelessWidget {
  const _AccountMenu({required this.email, required this.onSignOut});
  final String email;
  final VoidCallback? onSignOut;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return PopupMenuButton<String>(
      tooltip: l10n.accountMenu,
      position: PopupMenuPosition.under,
      offset: const Offset(0, 8),
      onSelected: (v) {
        if (v == 'out') onSignOut?.call();
      },
      itemBuilder: (ctx) => [
        PopupMenuItem<String>(
          enabled: false,
          child: Text(email,
              style: Theme.of(ctx)
                  .textTheme
                  .bodyMedium
                  ?.copyWith(color: Theme.of(ctx).colorScheme.onSurface)),
        ),
        const PopupMenuDivider(),
        PopupMenuItem<String>(
          value: 'out',
          child: Row(
            children: [
              const Icon(Icons.logout, size: 20),
              const SizedBox(width: Gap.s + 4),
              Text(l10n.signOut),
            ],
          ),
        ),
      ],
      child: Padding(
        padding: const EdgeInsets.all(6),
        child: _Avatar(email: email),
      ),
    );
  }
}
