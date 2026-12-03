import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../services/activity_api.dart';
import '../services/api_exception.dart';
import '../services/error_messages.dart';
import '../theme/breakpoints.dart';
import '../widgets/activity_tile.dart';
import '../widgets/app_card.dart';
import '../widgets/page_body.dart';
import '../widgets/state_views.dart';
import 'activity_status_screen.dart';

/// The participant's own submissions, newest first (FR-017). Each row opens
/// its status screen.
class MyActivitiesScreen extends StatefulWidget {
  const MyActivitiesScreen({super.key});

  @override
  State<MyActivitiesScreen> createState() => _MyActivitiesScreenState();
}

class _MyActivitiesScreenState extends State<MyActivitiesScreen> {
  List<ActivityView>? items;
  String? errorCode;
  Map<String, dynamic> errorParams = const {};
  bool loading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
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

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final Widget content;
    if (errorCode != null) {
      content = AppCard(
        child: MessageView.error(
          context,
          message: messageForCode(l10n, errorCode!, errorParams),
          onRetry: load,
        ),
      );
    } else if (items == null) {
      content = const AppCard(child: LoadingView());
    } else if (items!.isEmpty) {
      content = AppCard(
        child: MessageView(
          icon: Icons.checklist_outlined,
          title: l10n.myActivitiesEmpty,
        ),
      );
    } else {
      content = ActivityListCard(
        children: [
          for (final a in items!)
            ActivityTile(activity: a, onTap: () => _open(a)),
        ],
      );
    }
    return Scaffold(
      body: RefreshIndicator(
        onRefresh: load,
        child: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          child: PageBody(
            maxWidth: Gap.narrowMaxWidth,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  header: true,
                  child: Text(l10n.myActivitiesTitle,
                      style: Theme.of(context).textTheme.headlineSmall),
                ),
                const SizedBox(height: Gap.l),
                content,
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _open(ActivityView a) {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => ActivityStatusScreen(activityId: a.id, initial: a),
      ),
    );
  }
}
