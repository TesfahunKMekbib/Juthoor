import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../auth/auth_controller.dart';
import '../models/activity_models.dart';
import '../services/activity_api.dart';
import '../services/api_exception.dart';
import '../widgets/home_sections.dart';
import '../widgets/motion.dart';
import '../widgets/record_activity_form.dart';
import '../widgets/site_footer.dart';
import '../widgets/site_header.dart';
import 'activity_status_screen.dart';
import 'my_activities_screen.dart';

/// App shell: a horizontal header (brand, Home, Activities, the record call
/// to action and the account control) above the current page. There is no
/// side navigation at any size; narrow windows get a menu sheet instead.
class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;
  final _recordRequests = ValueNotifier<int>(0);
  bool _startAtRecord = false;

  @override
  void dispose() {
    _recordRequests.dispose();
    super.dispose();
  }

  void _go(int i) => setState(() {
        _index = i;
        _startAtRecord = false;
      });

  void _record() {
    if (_index == 0) {
      _recordRequests.value++;
    } else {
      setState(() {
        _index = 0;
        _startAtRecord = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final auth = context.read<AuthController?>();
    final overlay = SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: theme.brightness == Brightness.light
          ? Brightness.dark
          : Brightness.light,
      statusBarBrightness: theme.brightness,
    );
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: overlay,
      child: Scaffold(
        appBar: SiteHeader(
          currentIndex: _index,
          onNavigate: _go,
          onRecord: _record,
          email: auth?.email,
          onSignOut: auth?.signOut,
        ),
        body: _index == 0
            ? HomePage(
                onViewAll: () => _go(1),
                onRecord: _record,
                recordRequests: _recordRequests,
                startAtRecord: _startAtRecord,
              )
            : MyActivitiesScreen(onRecord: _record, onHome: () => _go(0)),
      ),
    );
  }
}

/// Home page: one scrolling page of sections (hero, overview, categories,
/// the record form, recent activities, how it works, footer). Real data only:
/// the participant's own activities (FR-017) and the supported activity types
/// (FR-009).
class HomePage extends StatefulWidget {
  const HomePage({
    super.key,
    this.onViewAll,
    this.onRecord,
    this.recordRequests,
    this.startAtRecord = false,
  });

  final VoidCallback? onViewAll;

  /// Called by the footer link; the hero button scrolls on its own.
  final VoidCallback? onRecord;

  /// Bumped by the header button to scroll to the form.
  final ValueNotifier<int>? recordRequests;
  final bool startAtRecord;

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final _recordKey = GlobalKey();
  GlobalKey<RecordActivityFormState> _formKey =
      GlobalKey<RecordActivityFormState>();
  final _scroll = ScrollController();

  List<ActivityView>? items;
  String? errorCode;
  Map<String, dynamic> errorParams = const {};

  List<ActivityType>? types;
  bool _recordOpen = false;
  String? typesErrorCode;
  Map<String, dynamic> typesErrorParams = const {};

  @override
  void initState() {
    super.initState();
    widget.recordRequests?.addListener(_openRecord);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      load();
      loadCategories();
      if (widget.startAtRecord) _openRecord();
    });
  }

  @override
  void dispose() {
    widget.recordRequests?.removeListener(_openRecord);
    _scroll.dispose();
    super.dispose();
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

  Future<void> loadCategories() async {
    final api = context.read<ActivityApi>();
    setState(() => typesErrorCode = null);
    try {
      final r = await api.listActivityTypes();
      if (mounted) setState(() => types = r);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          typesErrorCode = e.code;
          typesErrorParams = e.messageParams;
        });
      }
    }
  }

  /// Expands the record section and scrolls it into view.
  void _openRecord() {
    if (!_recordOpen) setState(() => _recordOpen = true);
    // Wait one frame so the section has started to grow.
    WidgetsBinding.instance.addPostFrameCallback((_) => _scrollToRecord());
  }

  void _closeRecord() => setState(() => _recordOpen = false);

  void _scrollToRecord() {
    final ctx = _recordKey.currentContext;
    if (ctx == null) return;
    Scrollable.ensureVisible(
      ctx,
      alignment: 0.04,
      duration: reducedMotion(context)
          ? Duration.zero
          : const Duration(milliseconds: 700),
      curve: Curves.easeInOutCubic,
    );
  }

  Future<void> _openActivity(ActivityView a) async {
    await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => ActivityStatusScreen(activityId: a.id, initial: a)));
    if (mounted) load();
  }

  Future<void> _submitted(ActivityView view) async {
    await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) =>
            ActivityStatusScreen(activityId: view.id, initial: view)));
    if (!mounted) return;
    // A new key gives the next activity a fresh form; the section folds up
    // again now that the result has been seen.
    setState(() {
      _formKey = GlobalKey<RecordActivityFormState>();
      _recordOpen = false;
    });
    load();
  }

  void _pickCategory(String category) {
    _formKey.currentState?.selectCategory(category);
    _openRecord();
  }

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: () async {
        await Future.wait([load(), loadCategories()]);
      },
      child: SingleChildScrollView(
        controller: _scroll,
        physics: const AlwaysScrollableScrollPhysics(),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            HeroSection(
              onRecord: _openRecord,
              onExplore: () => widget.onViewAll?.call(),
            ),
            StatsSection(
              items: items,
              errorCode: errorCode,
              errorParams: errorParams,
              onRetry: load,
            ),
            CategoriesSection(
              types: types,
              errorCode: typesErrorCode,
              errorParams: typesErrorParams,
              onRetry: loadCategories,
              onPick: _pickCategory,
            ),
            RecordSection(
              anchorKey: _recordKey,
              open: _recordOpen,
              onOpen: _openRecord,
              onClose: _closeRecord,
              form: RecordActivityForm(
                key: _formKey,
                onSubmitted: _submitted,
              ),
            ),
            // The overview above already shows (and can retry) a load error.
            if (errorCode == null)
              RecentSection(
                items: items,
                errorCode: errorCode,
                errorParams: errorParams,
                onRetry: load,
                onOpen: _openActivity,
                onViewAll: () => widget.onViewAll?.call(),
              ),
            const HowItWorksSection(),
            SiteFooter(
              onHome: () => _scroll.animateTo(
                0,
                duration: reducedMotion(context)
                    ? Duration.zero
                    : const Duration(milliseconds: 500),
                curve: Curves.easeInOutCubic,
              ),
              onActivities: () => widget.onViewAll?.call(),
              onRecord: _openRecord,
            ),
          ],
        ),
      ),
    );
  }
}
