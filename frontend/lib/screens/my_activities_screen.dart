import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../services/activity_api.dart';
import '../services/api_exception.dart';
import '../services/error_messages.dart';
import '../theme/breakpoints.dart';
import '../widgets/activity_cards.dart';
import '../widgets/motion.dart';
import '../widgets/record_activity_form.dart' show categoryLabel;
import '../widgets/section_band.dart';
import '../widgets/site_footer.dart';
import '../widgets/stat_tiles.dart';
import '../widgets/state_views.dart';
import 'activity_status_screen.dart';

/// Status filter chips: all, accepted, pending, returned, rejected.
enum _Filter { all, accepted, pending, returned, rejected }

/// The participant's own submissions, newest first (FR-017): overview counts,
/// status filters, client-side search and a lazily built list of cards. Each
/// card opens its status screen.
class MyActivitiesScreen extends StatefulWidget {
  const MyActivitiesScreen({super.key, this.onRecord, this.onHome});

  /// Opens the record form (empty-state action and footer).
  final VoidCallback? onRecord;
  final VoidCallback? onHome;

  @override
  State<MyActivitiesScreen> createState() => _MyActivitiesScreenState();
}

class _MyActivitiesScreenState extends State<MyActivitiesScreen> {
  static const _listWidth = 840.0;

  List<ActivityView>? items;
  String? errorCode;
  Map<String, dynamic> errorParams = const {};
  bool loading = false;

  _Filter _filter = _Filter.all;
  final _search = TextEditingController();
  String _query = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> load() async {
    final api = context.read<ActivityApi>();
    setState(() {
      loading = true;
      errorCode = null;
    });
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
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  bool _inFilter(ActivityView a) => switch (_filter) {
        _Filter.all => true,
        _Filter.accepted => a.status == ActivityStatus.accepted,
        _Filter.pending => isPendingStatus(a.status),
        _Filter.returned => a.status == ActivityStatus.returnedForCorrection,
        _Filter.rejected => a.status == ActivityStatus.rejected,
      };

  bool _matches(ActivityView a, AppLocalizations l10n, Locale locale) {
    final q = _query.trim().toLowerCase();
    if (q.isEmpty) return true;
    return a.displayName(locale).toLowerCase().contains(q) ||
        a.description.toLowerCase().contains(q) ||
        categoryLabel(l10n, a.activityType.category).toLowerCase().contains(q);
  }

  /// Resets the status filter and the search text, so the full list shows
  /// again (FR-016).
  void _clearFilters() {
    _search.clear();
    setState(() {
      _query = '';
      _filter = _Filter.all;
    });
  }
  
  void _open(ActivityView a) {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => ActivityStatusScreen(activityId: a.id, initial: a),
      ),
    );
  }

  Widget _header(BuildContext context, AppLocalizations l10n) {
    final theme = Theme.of(context);
    final list = items;
    final counts =
        list == null || list.isEmpty ? null : ActivityCounts.from(list);
    int countFor(_Filter f) => switch (f) {
          _Filter.all => counts!.total,
          _Filter.accepted => counts!.accepted,
          _Filter.pending => counts!.pending,
          _Filter.returned => counts!.returned,
          _Filter.rejected => counts!.rejected,
        };
    String labelFor(_Filter f) => switch (f) {
          _Filter.all => l10n.filterAll,
          _Filter.accepted => l10n.statusAccepted,
          _Filter.pending => l10n.statPending,
          _Filter.returned => l10n.statusReturned,
          _Filter.rejected => l10n.statusRejected,
        };
    return SectionBand(
      color: theme.colorScheme.surface,
      padBottom: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Reveal(
            child: SectionHeading(
                title: l10n.myActivitiesTitle, body: l10n.activitiesIntro),
          ),
          if (counts != null) ...[
            const SizedBox(height: Gap.l),
            StatTiles(counts: counts, dense: true),
            const SizedBox(height: Gap.l),
            TextField(
              controller: _search,
              onChanged: (v) => setState(() => _query = v),
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                hintText: l10n.searchActivitiesHint,
                prefixIcon: const Icon(Icons.search),
                suffixIcon: _query.isEmpty
                    ? null
                    : IconButton(
                        tooltip: l10n.clearSearch,
                        icon: const Icon(Icons.close),
                        onPressed: () {
                          _search.clear();
                          setState(() => _query = '');
                        },
                      ),
              ),
            ),
            const SizedBox(height: Gap.m),
            Semantics(
              label: l10n.filterByStatus,
              container: true,
              child: Wrap(
                spacing: Gap.s,
                runSpacing: Gap.s,
                children: [
                  for (final f in _Filter.values)
                    ChoiceChip(
                      label: Text('${labelFor(f)} · ${countFor(f)}'),
                      selected: _filter == f,
                      onSelected: (_) => setState(() => _filter = f),
                    ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final locale = Localizations.localeOf(context);
    final scheme = Theme.of(context).colorScheme;
    final list = items;
    final visible = list == null
        ? const <ActivityView>[]
        : [
            for (final a in list)
              if (_inFilter(a) && _matches(a, l10n, locale)) a,
          ];

    Widget? message;
    if (errorCode != null) {
      message = MessageView.error(context,
          message: messageForCode(l10n, errorCode!, errorParams),
          onRetry: load);
    } else if (list == null) {
      message = const LoadingView();
    } else if (list.isEmpty) {
      message = MessageView(
        icon: Icons.checklist_outlined,
        title: l10n.myActivitiesEmpty,
        actionLabel: widget.onRecord == null ? null : l10n.recordActivityButton,
        onAction: widget.onRecord,
      );
    } else if (visible.isEmpty) {
      message = MessageView(
        icon: Icons.search_off,
        title: l10n.noMatchesTitle,
        body: l10n.noMatchesBody,
        actionLabel: l10n.clearFilters,
        onAction: _clearFilters,
      );
    }

    return Scaffold(
      backgroundColor: scheme.surfaceContainer,
      body: RefreshIndicator(
        onRefresh: load,
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverToBoxAdapter(child: _header(context, l10n)),
            if (message != null)
              SliverToBoxAdapter(child: message)
            else ...[
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsetsDirectional.only(top: Gap.l),
                  child: Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: _listWidth),
                      child: Padding(
                        padding: EdgeInsets.symmetric(
                            horizontal: SectionBand.horizontalMargin(
                                MediaQuery.sizeOf(context).width)),
                        child: Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: Text(l10n.showingCount(visible.length),
                              style: Theme.of(context).textTheme.bodySmall),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              SliverLayoutBuilder(
                builder: (context, c) {
                  final side = ((c.crossAxisExtent - _listWidth) / 2).clamp(
                      SectionBand.horizontalMargin(c.crossAxisExtent),
                      double.infinity);
                  return SliverPadding(
                    padding: EdgeInsetsDirectional.fromSTEB(
                        side, Gap.m, side, Gap.xl),
                    sliver: SliverList.separated(
                      itemCount: visible.length,
                      separatorBuilder: (_, __) =>
                          const SizedBox(height: Gap.m),
                      itemBuilder: (context, i) => ActivityRowCard(
                        activity: visible[i],
                        onTap: () => _open(visible[i]),
                      ),
                    ),
                  );
                },
              ),
            ],
            // Pin the footer to the bottom on tall windows without intrinsic
            // measurement (SliverFillRemaining(hasScrollBody: false) measures
            // intrinsic height, which can differ from the real layout by a
            // pixel or two and overflowed the footer).
            SliverLayoutBuilder(
              builder: (context, c) {
                final fill =
                    (c.viewportMainAxisExtent - c.precedingScrollExtent)
                        .clamp(0.0, double.infinity);
                return SliverToBoxAdapter(
                  child: ConstrainedBox(
                    constraints: BoxConstraints(minHeight: fill),
                    child: Align(
                      alignment: Alignment.bottomCenter,
                      child: SiteFooter(
                        onHome: widget.onHome ?? () {},
                        onActivities: () {},
                        onRecord: widget.onRecord ?? () {},
                      ),
                    ),
                  ),
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}
