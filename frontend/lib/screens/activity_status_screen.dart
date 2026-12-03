import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../services/activity_api.dart';
import '../services/api_exception.dart';
import '../services/error_messages.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import '../widgets/app_card.dart';
import '../widgets/page_app_bar.dart';
import '../widgets/page_body.dart';
import '../widgets/status_badge.dart';
import 'record_activity_screen.dart' show emirateLabel;

export '../widgets/status_badge.dart'
    show StatusChip, statusIcon, statusLabel, statusColors;

/// Explanation for each state (FR-017, FR-027); never claims proof (FR-025).
String statusBody(AppLocalizations l10n, ActivityStatus s) => switch (s) {
      ActivityStatus.submitted => l10n.statusSubmittedBody,
      ActivityStatus.accepted => l10n.statusAcceptedBody,
      ActivityStatus.returnedForCorrection => l10n.statusReturnedBody,
      ActivityStatus.rejected => l10n.statusRejectedBody,
      ActivityStatus.pendingTechnicalProcessing => l10n.statusPendingBody,
      ActivityStatus.draft => l10n.statusDraftBody,
    };

const _reasonCodes = {
  'verification.evidenceUnclear',
  'verification.evidenceUnrelated',
  'verification.suspectedManipulation',
  'verification.unrelatedScene',
  'verification.beforeAfterInconsistent',
  'verification.descriptionMismatch',
  'verification.amountImplausible',
  'verification.dateImplausible',
  'verification.criteriaUnmet',
  'verification.lowRelevance',
  'verification.lowConfidence',
  'verification.notEnvironmental',
  'processing.retrying',
  'processing.failedPermanently',
};

/// Reason text for a status reason code; unknown codes get a generic text
/// (NFR-016).
String reasonText(AppLocalizations l10n, String code) =>
    _reasonCodes.contains(code)
        ? messageForCode(l10n, code)
        : l10n.reasonGeneric;

/// Confirmation and status of one submitted activity (FR-017, FR-051).
/// Shows [initial] at once, then polls every [pollInterval] while the
/// activity is submitted or pending, for at most [pollTimeout] (FR-028).
/// Polling stops on a final state, dispose, or when the app is paused.
class ActivityStatusScreen extends StatefulWidget {
  const ActivityStatusScreen({
    super.key,
    required this.activityId,
    this.initial,
    this.pollInterval = const Duration(seconds: 3),
    this.pollTimeout = const Duration(seconds: 60),
  });

  final String activityId;
  final ActivityView? initial;
  final Duration pollInterval;
  final Duration pollTimeout;

  @override
  State<ActivityStatusScreen> createState() => _ActivityStatusScreenState();
}

class _ActivityStatusScreenState extends State<ActivityStatusScreen>
    with WidgetsBindingObserver {
  ActivityView? view;
  bool loading = false;
  String? errorCode;
  Map<String, dynamic> errorParams = const {};
  Timer? _timer;
  Duration _polled = Duration.zero;
  bool _fetching = false;

  static bool _inFlight(ActivityStatus s) =>
      s == ActivityStatus.submitted ||
      s == ActivityStatus.pendingTechnicalProcessing;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    view = widget.initial;
    if (view == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => reload());
    } else {
      _syncPolling();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _stopPolling();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _syncPolling();
    } else {
      _stopPolling();
    }
  }

  void _stopPolling() {
    _timer?.cancel();
    _timer = null;
  }

  void _syncPolling() {
    final v = view;
    if (v == null || !_inFlight(v.status) || _polled >= widget.pollTimeout) {
      _stopPolling();
    } else {
      _timer ??= Timer.periodic(widget.pollInterval, (_) => _poll());
    }
  }

  Future<void> _poll() async {
    _polled += widget.pollInterval;
    if (_polled >= widget.pollTimeout) _stopPolling();
    if (_fetching) return;
    _fetching = true;
    try {
      final v =
          await context.read<ActivityApi>().getActivity(widget.activityId);
      if (mounted) setState(() => view = v);
    } on ApiException {
      // Keep the last known state; the next tick or a manual refresh retries.
    } finally {
      _fetching = false;
    }
    if (mounted) _syncPolling();
  }

  Future<void> reload() async {
    final api = context.read<ActivityApi>();
    setState(() {
      loading = true;
      errorCode = null;
    });
    try {
      final v = await api.getActivity(widget.activityId);
      if (mounted) {
        setState(() => view = v);
        _syncPolling();
      }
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

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final wide = WindowSize.ofContext(context) == WindowSize.expanded;
    final v = view;

    final backButton = OutlinedButton.icon(
      onPressed: () => Navigator.of(context).popUntil((r) => r.isFirst),
      icon: const Icon(Icons.home_outlined),
      label: Text(l10n.backToHome),
    );
    final advisory = Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(Icons.info_outline,
            size: 20, color: theme.colorScheme.onSurfaceVariant),
        const SizedBox(width: Gap.s),
        Expanded(
            child: Text(l10n.statusAdvisory, style: theme.textTheme.bodySmall)),
      ],
    );

    final status = v == null ? null : _StatusBanner(view: v);
    final details = v == null ? null : _Details(view: v);

    return Scaffold(
      appBar: PageAppBar(
        maxWidth: wide ? Gap.contentMaxWidth : Gap.narrowMaxWidth,
        title: l10n.statusTitle,
        actions: [
          IconButton(
            tooltip: l10n.statusRefresh,
            icon: const Icon(Icons.refresh),
            constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
            onPressed: loading ? null : reload,
          ),
        ],
      ),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: reload,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              PageBody(
                maxWidth: wide ? Gap.contentMaxWidth : Gap.narrowMaxWidth,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (loading) ...[
                      const LinearProgressIndicator(),
                      const SizedBox(height: Gap.m),
                    ],
                    if (errorCode != null) ...[
                      _ErrorNote(
                          message:
                              messageForCode(l10n, errorCode!, errorParams)),
                      const SizedBox(height: Gap.m),
                    ],
                    if (wide && status != null && details != null)
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            flex: 5,
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                status,
                                const SizedBox(height: Gap.m),
                                advisory,
                                const SizedBox(height: Gap.l),
                                backButton,
                              ],
                            ),
                          ),
                          const SizedBox(width: Gap.l),
                          Expanded(flex: 6, child: details),
                        ],
                      )
                    else ...[
                      if (status != null) status,
                      if (details != null) ...[
                        const SizedBox(height: Gap.m),
                        details,
                      ],
                      if (v != null) ...[
                        const SizedBox(height: Gap.m),
                        advisory,
                      ],
                      const SizedBox(height: Gap.l),
                      backButton,
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ErrorNote extends StatelessWidget {
  const _ErrorNote({required this.message});
  final String message;

  @override
  Widget build(BuildContext context) {
    final p = context.statusPalette;
    return Semantics(
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.all(Gap.m),
        decoration: BoxDecoration(
          color: p.errorBg,
          borderRadius: BorderRadius.circular(AppTheme.radiusControl),
        ),
        child: Row(
          children: [
            Icon(Icons.error_outline, color: p.errorFg),
            const SizedBox(width: Gap.s + 4),
            Expanded(
              child: Text(message,
                  style: Theme.of(context)
                      .textTheme
                      .bodyMedium
                      ?.copyWith(color: p.errorFg)),
            ),
          ],
        ),
      ),
    );
  }
}

/// Current status, what it means, and the reason when there is one.
class _StatusBanner extends StatelessWidget {
  const _StatusBanner({required this.view});
  final ActivityView view;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final v = view;
    final c = statusColors(context, v.status);
    final label = statusLabel(l10n, v.status);
    final reason = v.resultReasonCode;
    final body = theme.textTheme.bodyLarge?.copyWith(color: c.fg);
    return Container(
      padding: const EdgeInsets.all(Gap.l - 4),
      decoration: BoxDecoration(
        color: c.bg,
        borderRadius: BorderRadius.circular(AppTheme.radiusContainer),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            liveRegion: true,
            label: '${l10n.statusTitle}: $label',
            excludeSemantics: true,
            child: Row(
              children: [
                Icon(statusIcon(v.status), size: 32, color: c.fg),
                const SizedBox(width: Gap.m - 4),
                Expanded(
                  child: Text(label,
                      style: theme.textTheme.titleLarge?.copyWith(color: c.fg)),
                ),
              ],
            ),
          ),
          const SizedBox(height: Gap.m - 4),
          Text(statusBody(l10n, v.status), style: body),
          if (reason != null) ...[
            const SizedBox(height: Gap.m - 4),
            Divider(color: c.fg.withValues(alpha: 0.3)),
            const SizedBox(height: Gap.m - 4),
            Text(reasonText(l10n, reason),
                style: body?.copyWith(fontWeight: FontWeight.w600)),
          ],
        ],
      ),
    );
  }
}

class _Details extends StatelessWidget {
  const _Details({required this.view});
  final ActivityView view;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final locale = Localizations.localeOf(context);
    final theme = Theme.of(context);
    final v = view;

    Widget row(String name, String value) => Padding(
          padding: const EdgeInsetsDirectional.only(top: Gap.m),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(name, style: theme.textTheme.bodySmall),
              const SizedBox(height: 2),
              Text(value, style: theme.textTheme.bodyLarge),
            ],
          ),
        );

    String amountText(AmountView a) =>
        l10n.amountSummary(a.value.toString(), unitLabel(l10n, a.unit));
    final place = [
      if (v.emirate != null) emirateLabel(l10n, v.emirate!),
      if (v.area != null && v.area!.isNotEmpty) v.area!,
    ].join(', ');

    return AppCard(
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(
            Gap.l - 4, 0, Gap.l - 4, Gap.l - 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            row(l10n.typeLabel, v.displayName(locale)),
            if (v.description.isNotEmpty)
              row(l10n.descriptionLabel, v.description),
            for (final a in v.answers)
              if (!(a.key == 'activityName' && v.customName != null))
                row(a.label.of(locale), '${a.value ?? ''}'),
            if (v.amount != null) row(l10n.amountPlain, amountText(v.amount!)),
            if (v.acceptedAmount != null)
              row(l10n.acceptedAmountLabel, amountText(v.acceptedAmount!)),
            if (v.doneAt != null)
              row(
                l10n.dateAndTime,
                DateFormat.yMd(locale.toString())
                    .add_jm()
                    .format(v.doneAt!.toLocal()),
              ),
            if (place.isNotEmpty) row(l10n.locationLabel, place),
          ],
        ),
      ),
    );
  }
}
