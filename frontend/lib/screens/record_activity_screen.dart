import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import '../theme/breakpoints.dart';
import '../widgets/page_app_bar.dart';
import '../widgets/page_body.dart';
import '../widgets/record_activity_form.dart';
import 'activity_status_screen.dart';

export '../widgets/record_activity_form.dart'
    show categoryLabel, emirateLabel, RecordActivityForm;

/// Standalone route for the Add an Activity form (deep links, sharing). It
/// shares [RecordActivityForm] with the home page; on success it is replaced
/// by the status screen (NFR-013).
class RecordActivityScreen extends StatelessWidget {
  const RecordActivityScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final wide = WindowSize.ofContext(context) == WindowSize.expanded;
    return Scaffold(
      appBar: PageAppBar(
        title: l10n.recordActivityTitle,
        maxWidth: wide ? Gap.contentMaxWidth : Gap.narrowMaxWidth,
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          child: PageBody(
            maxWidth: wide ? Gap.contentMaxWidth : Gap.narrowMaxWidth,
            child: RecordActivityForm(
              showCancel: true,
              onSubmitted: (view) => Navigator.of(context).pushReplacement(
                MaterialPageRoute(
                  builder: (_) =>
                      ActivityStatusScreen(activityId: view.id, initial: view),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
