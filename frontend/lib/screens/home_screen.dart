import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../services/activity_api.dart';
import '../services/api_exception.dart';
import '../services/error_messages.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import '../widgets/activity_tile.dart';
import '../widgets/app_card.dart';
import '../widgets/page_body.dart';
import '../widgets/state_views.dart';
import 'activity_status_screen.dart';
import 'my_activities_screen.dart';
import 'record_activity_screen.dart';

/// App shell. Only implemented destinations are shown (Home, Activities).
/// Compact windows get a bottom NavigationBar; medium and expanded windows
/// get a NavigationRail (extended with labels beside it from 1200 dp).
class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final size = WindowSize.ofContext(context);
    final width = MediaQuery.sizeOf(context).width;
    final content = _index == 0
        ? HomePage(onViewAll: () => setState(() => _index = 1))
        : const MyActivitiesScreen();
    final overlay = SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: theme.brightness == Brightness.light
          ? Brightness.dark
          : Brightness.light,
      statusBarBrightness: theme.brightness,
    );

    if (size == WindowSize.compact) {
      return AnnotatedRegion<SystemUiOverlayStyle>(
        value: overlay,
        child: Scaffold(
          body: SafeArea(child: content),
          bottomNavigationBar: NavigationBar(
            selectedIndex: _index,
            onDestinationSelected: (i) => setState(() => _index = i),
            destinations: [
              NavigationDestination(
                icon: const Icon(Icons.home_outlined),
                selectedIcon: const Icon(Icons.home),
                label: l10n.tabHome,
              ),
              NavigationDestination(
                icon: const Icon(Icons.checklist_outlined),
                selectedIcon: const Icon(Icons.checklist),
                label: l10n.tabActivities,
              ),
            ],
          ),
        ),
      );
    }

    final extended = width >= 1200;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: overlay,
      child: Scaffold(
        body: SafeArea(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              NavigationRail(
                extended: extended,
                labelType: extended
                    ? NavigationRailLabelType.none
                    : NavigationRailLabelType.all,
                selectedIndex: _index,
                onDestinationSelected: (i) => setState(() => _index = i),
                leading: Padding(
                  padding: const EdgeInsets.symmetric(
                      vertical: Gap.l, horizontal: Gap.m),
                  child: _Brand(extended: extended),
                ),
                destinations: [
                  NavigationRailDestination(
                    icon: const Icon(Icons.home_outlined),
                    selectedIcon: const Icon(Icons.home),
                    label: Text(l10n.tabHome),
                  ),
                  NavigationRailDestination(
                    icon: const Icon(Icons.checklist_outlined),
                    selectedIcon: const Icon(Icons.checklist),
                    label: Text(l10n.tabActivities),
                  ),
                ],
              ),
              Expanded(child: content),
            ],
          ),
        ),
      ),
    );
  }
}

class _Brand extends StatelessWidget {
  const _Brand({required this.extended});
  final bool extended;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final mark = Container(
      width: 40,
      height: 40,
      decoration: BoxDecoration(
        color: scheme.primary,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Icon(Icons.eco, color: scheme.onPrimary),
    );
    if (!extended) return ExcludeSemantics(child: mark);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        ExcludeSemantics(child: mark),
        const SizedBox(width: Gap.s + 4),
        Text(AppLocalizations.of(context).appTitle,
            style: theme.textTheme.titleLarge),
      ],
    );
  }
}

/// Home page. Real data only: the participant's own activities from the
/// backend list call (FR-017). No points, levels, challenges or impact
/// figures are shown until those features exist.
class HomePage extends StatefulWidget {
  final VoidCallback? onViewAll;
  const HomePage({super.key, this.onViewAll});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  static const _recentCount = 3;

  List<ActivityView>? items;
  String? errorCode;
  Map<String, dynamic> errorParams = const {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() async {
    final api = context.read<ActivityApi>();
    setState(() => errorCode = null);
    try {
      final r = await api.listActivities();
      if (mounted) setState(() => items = r);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          errorCode = e.code;
          errorParams = e.messageParams;
        });
      }
    }
  }

  Future<void> _push(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    if (mounted) load(); // reflect new or updated activities
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final wide = WindowSize.ofContext(context) == WindowSize.expanded;

    final header = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          header: true,
          child: Text(l10n.appTitle, style: theme.textTheme.headlineSmall),
        ),
        const SizedBox(height: Gap.xs),
        Text(l10n.homeSubtitle,
            style: theme.textTheme.bodyLarge
                ?.copyWith(color: theme.colorScheme.onSurfaceVariant)),
      ],
    );
    final recordButton = FilledButton.icon(
      onPressed: () => _push(const RecordActivityScreen()),
      icon: const Icon(Icons.add),
      label: Text(l10n.recordActivityButton),
    );
    final record = recordButton;

    final list = items;
    final hasItems = list != null && list.isNotEmpty;
    final Widget summary = hasItems ? _Summary(items: list) : const SizedBox();
    final Widget recent = _recent(context, l10n);

    return RefreshIndicator(
      onRefresh: load,
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        child: PageBody(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (wide)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: header),
                    const SizedBox(width: Gap.l),
                    record,
                  ],
                )
              else ...[
                header,
                const SizedBox(height: Gap.l),
                record,
              ],
              const SizedBox(height: Gap.l),
              if (wide && hasItems)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(flex: 4, child: summary),
                    const SizedBox(width: Gap.l),
                    Expanded(flex: 6, child: recent),
                  ],
                )
              else ...[
                if (hasItems) ...[summary, const SizedBox(height: Gap.l)],
                recent,
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _recent(BuildContext context, AppLocalizations l10n) {
    if (errorCode != null) {
      return AppCard(
        child: MessageView.error(
          context,
          message: messageForCode(l10n, errorCode!, errorParams),
          onRetry: load,
        ),
      );
    }
    final list = items;
    if (list == null) {
      return const AppCard(child: LoadingView());
    }
    if (list.isEmpty) {
      return AppCard(
        child: MessageView(
          icon: Icons.eco_outlined,
          title: l10n.homeEmptyTitle,
          body: l10n.homeEmptyBody,
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionHeader(l10n.recentActivitiesTitle,
            actionLabel: l10n.viewAllActivities, onAction: widget.onViewAll),
        const SizedBox(height: Gap.s),
        ActivityListCard(
          children: [
            for (final a in list.take(_recentCount))
              ActivityTile(
                activity: a,
                onTap: () =>
                    _push(ActivityStatusScreen(activityId: a.id, initial: a)),
              ),
          ],
        ),
      ],
    );
  }
}

/// Total and per-status counts, derived from the real list. Equal-width
/// tiles, two per row: count first and large, label below.
class _Summary extends StatelessWidget {
  const _Summary({required this.items});
  final List<ActivityView> items;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final counts = <ActivityStatus, int>{};
    for (final a in items) {
      counts[a.status] = (counts[a.status] ?? 0) + 1;
    }
    final entries = counts.entries.toList();
    final rows = <Widget>[];
    for (var i = 0; i < entries.length; i += 2) {
      final pair = entries.skip(i).take(2).toList();
      if (rows.isNotEmpty) rows.add(const SizedBox(height: Gap.s + 4));
      rows.add(
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                  child: _CountTile(status: pair[0].key, count: pair[0].value)),
              const SizedBox(width: Gap.s + 4),
              Expanded(
                child: pair.length > 1
                    ? _CountTile(status: pair[1].key, count: pair[1].value)
                    : const SizedBox.shrink(),
              ),
            ],
          ),
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Align(
            alignment: AlignmentDirectional.centerStart,
            child: Semantics(
              header: true,
              child: Text(l10n.homeTotalActivities(items.length),
                  style: theme.textTheme.titleMedium),
            ),
          ),
        ),
        const SizedBox(height: Gap.s),
        AppCard(
          child: Padding(
            padding: const EdgeInsets.all(Gap.m),
            child: Column(children: rows),
          ),
        ),
      ],
    );
  }
}

class _CountTile extends StatelessWidget {
  final ActivityStatus status;
  final int count;
  const _CountTile({required this.status, required this.count});

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final c = statusColors(context, status);
    final label = statusLabel(l10n, status);
    return Semantics(
      label: l10n.homeStatusCountSemantics(label, count),
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.all(Gap.m - 2),
        decoration: BoxDecoration(
          color: c.bg,
          borderRadius: BorderRadius.circular(AppTheme.radiusControl),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('$count',
                style: theme.textTheme.headlineMedium?.copyWith(color: c.fg)),
            const SizedBox(height: Gap.xs),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsetsDirectional.only(top: 2, end: 6),
                  child: Icon(statusIcon(status), size: 18, color: c.fg),
                ),
                Expanded(
                  child: Text(label,
                      style: theme.textTheme.labelLarge?.copyWith(color: c.fg)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
