import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../l10n/app_localizations.dart';
import '../models/activity_models.dart';
import '../services/activity_api.dart';
import '../services/api_exception.dart';
import '../services/device_services.dart';
import '../services/error_messages.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import '../widgets/app_card.dart';
import '../widgets/state_views.dart';
import '../state/activity_form_controller.dart';
import '../widgets/photo_slot_tile.dart';
import 'category_visuals.dart';
import 'motion.dart';
import 'record_flow_widgets.dart';
import 'section_band.dart';

String categoryLabel(AppLocalizations l10n, String id) => switch (id) {
      'planting' => l10n.categoryPlanting,
      'recycling' => l10n.categoryRecycling,
      'waste' => l10n.categoryWaste,
      'water' => l10n.categoryWater,
      'energy' => l10n.categoryEnergy,
      'cleanup' => l10n.categoryCleanup,
      'other' => l10n.categoryOther,
      _ => id,
    };

String emirateLabel(AppLocalizations l10n, String id) => switch (id) {
      'Abu Dhabi' => l10n.emirateAbuDhabi,
      'Dubai' => l10n.emirateDubai,
      'Sharjah' => l10n.emirateSharjah,
      'Ajman' => l10n.emirateAjman,
      'Umm Al Quwain' => l10n.emirateUmmAlQuwain,
      'Ras Al Khaimah' => l10n.emirateRasAlKhaimah,
      'Fujairah' => l10n.emirateFujairah,
      _ => id,
    };

/// The Add an Activity form (FR-009–012, FR-015, FR-019, FR-023), shared by
/// the home page section and the standalone record route. On success it calls
/// [onSubmitted] with the stored activity; every entered value is kept after a
/// failed submission.
class RecordActivityForm extends StatefulWidget {
  const RecordActivityForm({
    super.key,
    required this.onSubmitted,
    this.showCancel = false,
  });

  final ValueChanged<ActivityView> onSubmitted;

  /// Shows a Cancel button (standalone page on wide windows).
  final bool showCancel;

  @override
  State<RecordActivityForm> createState() => RecordActivityFormState();
}

class RecordActivityFormState extends State<RecordActivityForm> {
  late final ActivityFormController c;
  final description = TextEditingController();
  final amount = TextEditingController();
  final area = TextEditingController();
  final Map<String, TextEditingController> answerControllers = {};

  /// Current step of the guided flow and the furthest one reached.
  int step = 0;
  int reached = 0;
  static const _lastStep = 2;

  @override
  void initState() {
    super.initState();
    c = ActivityFormController(
      api: context.read<ActivityApi>(),
      locationProvider: context.read<LocationProvider>(),
      photoPicker: context.read<PhotoPicker>(),
    )..loadTypes();
    c.addListener(_syncControllers);
  }

  // Keeps text controllers in step when the type changes and resets answers.
  String? _syncedTypeId;
  void _syncControllers() {
    if (_syncedTypeId != c.type?.id) {
      _syncedTypeId = c.type?.id;
      amount.clear();
      for (final t in answerControllers.values) {
        t.dispose();
      }
      answerControllers.clear();
    }
  }

  @override
  void dispose() {
    c.removeListener(_syncControllers);
    c.dispose();
    description.dispose();
    amount.dispose();
    area.dispose();
    for (final t in answerControllers.values) {
      t.dispose();
    }
    super.dispose();
  }

  Future<void> selectDateTime() async {
    final now = DateTime.now();
    final date = await showDatePicker(
      context: context,
      initialDate: c.doneAt.isAfter(now) ? now : c.doneAt,
      firstDate: DateTime(2020),
      lastDate: now, // FR-019: no future dates
    );
    if (date == null || !mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(c.doneAt),
    );
    if (time == null) return;
    c.setDoneAt(
        DateTime(date.year, date.month, date.day, time.hour, time.minute));
  }

  /// Preselects an activity category (used by the category cards).
  void selectCategory(String category) {
    if (c.categories.contains(category)) c.selectCategory(category);
  }

  Future<void> submit() async {
    final view = await c.submit();
    if (!mounted) return;
    if (view != null) {
      widget.onSubmitted(view);
    } else if (c.photoPickFailed) {
      _snack(AppLocalizations.of(context).photoPickFailed);
    } else if (c.errors.isNotEmpty) {
      _goTo(_firstErrorStep(), scroll: true);
    }
  }

  /// The step holding the first error: the activity step for type,
  /// description, answers and amount; evidence for photos; otherwise the
  /// last step (date, place and errors without a field).
  int _firstErrorStep() {
    final keys = {
      for (final f in c.type?.formFields ?? <FormFieldDef>[]) f.key
    };
    final onActivity = ['activityType', 'description', 'amount']
            .any((s) => c.errorsFor(s).isNotEmpty) ||
        keys.any((k) => c.answerErrors(k).isNotEmpty);
    if (onActivity) return 0;
    if (c.errorsFor('photos').isNotEmpty) return 1;
    return _lastStep;
  }

  void _goTo(int i, {bool scroll = true}) {
    if (i == step) return;
    setState(() {
      step = i;
      if (i > reached) reached = i;
    });
    if (scroll) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        Scrollable.ensureVisible(
          context,
          alignment: 0.04,
          duration: reducedMotion(context)
              ? Duration.zero
              : const Duration(milliseconds: 300),
          curve: Curves.easeInOutCubic,
        );
      });
    }
  }

  void _snack(String m) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  // ---- building blocks ----------------------------------------------------

  Widget sectionLabel(String text) => Padding(
        padding: const EdgeInsetsDirectional.only(bottom: Gap.s),
        child: Text(text, style: Theme.of(context).textTheme.labelLarge),
      );

  /// Titled group of fields. One outlined card per group, never nested.
  Widget section(String? title, List<Widget> children) => AppCard(
        child: Padding(
          padding: const EdgeInsets.all(Gap.m + 4),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (title != null) ...[
                Semantics(
                  header: true,
                  child: Text(title,
                      style: Theme.of(context).textTheme.titleMedium),
                ),
                const SizedBox(height: Gap.m),
              ],
              ...children,
            ],
          ),
        ),
      );

  InputDecoration fieldDecoration({String? hint}) =>
      InputDecoration(hintText: hint);

  Widget errorsText(List<FieldError> errs) {
    if (errs.isEmpty) return const SizedBox.shrink();
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: Gap.s),
      child: Semantics(
        liveRegion: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final e in errs)
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsetsDirectional.only(top: 2, end: 6),
                    child: Icon(Icons.error_outline,
                        size: 18, color: theme.colorScheme.error),
                  ),
                  Expanded(
                    child: Text(
                      messageForCode(l10n, e.code, e.params),
                      style: theme.textTheme.bodyMedium
                          ?.copyWith(color: theme.colorScheme.error),
                    ),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }

  Widget buildCategories(AppLocalizations l10n, Locale locale) {
    final cats = c.categories;
    final cols = MediaQuery.sizeOf(context).width >= 600 ? 3 : 2;
    return EqualGrid(
      columns: cols.clamp(1, cats.length),
      gap: Gap.m,
      children: [
        for (final category in cats)
          CategoryTile(
            category: category,
            title: categoryLabel(l10n, category),
            description: categoryDescription(l10n, locale, category, c.types),
            selected: c.category == category,
            onTap: () => c.selectCategory(category),
          ),
      ],
    );
  }

  Widget buildActivityType(AppLocalizations l10n, Locale locale) {
    final options = c.typesInCategory;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        sectionLabel(l10n.typeLabel),
        DropdownButtonFormField<String>(
          key: ValueKey('type-${c.category}-${c.type?.id}'),
          initialValue: c.type?.id,
          isExpanded: true,
          decoration: fieldDecoration(),
          items: [
            for (final t in options)
              DropdownMenuItem(value: t.id, child: Text(t.name.of(locale))),
          ],
          onChanged: (v) {
            if (v != null) c.selectType(v);
          },
        ),
        errorsText(c.errorsFor('activityType')),
      ],
    );
  }

  Widget buildDescription(AppLocalizations l10n) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          sectionLabel(l10n.descriptionLabel),
          TextField(
            key: const ValueKey('field-description'),
            controller: description,
            minLines: 2,
            maxLines: 4,
            textInputAction: TextInputAction.newline,
            decoration: fieldDecoration(hint: l10n.descriptionHint),
            onChanged: c.setDescription,
          ),
          errorsText(c.errorsFor('description')),
        ],
      );

  Widget buildFormField(FormFieldDef f, AppLocalizations l10n, Locale locale) {
    final ctl = answerControllers.putIfAbsent(
      f.key,
      () => TextEditingController(text: c.answers[f.key] ?? ''),
    );
    final label = f.required ? '${f.label.of(locale)} *' : f.label.of(locale);
    final Widget input;
    if (f.type == 'choice') {
      input = DropdownButtonFormField<String>(
        key: ValueKey('answer-${c.type?.id}-${f.key}'),
        initialValue:
            f.options.contains(c.answers[f.key]) ? c.answers[f.key] : null,
        isExpanded: true,
        decoration: fieldDecoration(),
        items: [
          for (final o in f.options) DropdownMenuItem(value: o, child: Text(o)),
        ],
        onChanged: (v) => c.setAnswer(f.key, v ?? ''),
      );
    } else {
      input = TextField(
        key: ValueKey('field-answer-${f.key}'),
        controller: ctl,
        maxLength: f.key == 'activityName' ? 60 : null,
        keyboardType: f.type == 'number'
            ? const TextInputType.numberWithOptions(decimal: true)
            : TextInputType.text,
        decoration: fieldDecoration(),
        onChanged: (v) => c.setAnswer(f.key, v),
      );
    }
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          sectionLabel(label),
          input,
          errorsText(c.answerErrors(f.key)),
        ],
      ),
    );
  }

  Widget buildOptionalAmount(AppLocalizations l10n) {
    final rule = c.type!.amount;
    String n(num v) => v == v.roundToDouble() ? '${v.toInt()}' : '$v';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        sectionLabel(l10n.amountOptionalLabel),
        TextField(
          key: const ValueKey('field-amount'),
          controller: amount,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: fieldDecoration(),
          onChanged: c.setAmount,
        ),
        Padding(
          padding: const EdgeInsetsDirectional.only(top: 4),
          child: Text(
            l10n.amountRangeHint(n(rule.min), n(rule.max), ''),
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ),
        const SizedBox(height: 10),
        sectionLabel(l10n.unitFieldLabel),
        DropdownButtonFormField<String>(
          key: ValueKey('unit-${c.type?.id}-${c.amountUnit}'),
          initialValue: rule.units.contains(c.amountUnit) ? c.amountUnit : null,
          isExpanded: true,
          decoration: fieldDecoration(),
          items: [
            for (final u in rule.units)
              DropdownMenuItem(value: u, child: Text(unitLabel(l10n, u))),
          ],
          onChanged: c.setAmountUnit,
        ),
        errorsText(c.errorsFor('amount')),
      ],
    );
  }

  Widget buildAmount(AppLocalizations l10n) {
    if (c.type!.amount.optional) return buildOptionalAmount(l10n);
    final rule = c.type!.amount;
    final unit = unitLabel(l10n, rule.unit);
    String n(num v) => v == v.roundToDouble() ? '${v.toInt()}' : '$v';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        sectionLabel(l10n.amountLabel(unit)),
        TextField(
          key: const ValueKey('field-amount'),
          controller: amount,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: fieldDecoration(),
          onChanged: c.setAmount,
        ),
        Padding(
          padding: const EdgeInsetsDirectional.only(top: 4),
          child: Text(
            l10n.amountRangeHint(n(rule.min), n(rule.max), unit),
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ),
        errorsText(c.errorsFor('amount')),
      ],
    );
  }

  Widget buildPhotos(AppLocalizations l10n, {bool showTitle = true}) {
    final specs = c.type!.photoRules.slots;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (showTitle) sectionLabel(l10n.photosSection),
        for (var i = 0; i < specs.length; i++) ...[
          if (i > 0) const SizedBox(height: 8),
          PhotoSlotTile(
            kind: specs[i].kind,
            required: specs[i].required,
            photo: c.photos[i],
            onPick: (s) => c.pickPhoto(i, s).then((_) {
              if (mounted && c.photoPickFailed) {
                _snack(l10n.photoPickFailed);
              }
            }),
            onRemove: () => c.removePhoto(i),
          ),
        ],
        errorsText(c.errorsFor('photos')),
      ],
    );
  }

  Widget buildLocation(AppLocalizations l10n, {bool showTitle = true}) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (showTitle) sectionLabel(l10n.locationLabel),
        if (c.deviceLocationEnabled)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(Gap.m - 4),
            decoration: BoxDecoration(
              color: scheme.secondaryContainer,
              borderRadius: BorderRadius.circular(AppTheme.radiusControl),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.location_on_outlined,
                    size: 20, color: scheme.onSecondaryContainer),
                const SizedBox(width: Gap.s + 4),
                Expanded(
                  child: Text(
                    c.locationFallback
                        ? l10n.locationFallbackNotice
                        : l10n.locationNoticeSubmit,
                    style: theme.textTheme.bodyMedium
                        ?.copyWith(color: scheme.onSecondaryContainer),
                  ),
                ),
              ],
            ),
          ),
        if (c.deviceLocationEnabled && !c.manualLocation)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton(
              onPressed: () => c.setManualLocation(true),
              child: Text(l10n.locationManualButton),
            ),
          ),
        if (c.manualLocation) ...[
          if (c.deviceLocationEnabled) const SizedBox(height: Gap.m),
          sectionLabel(l10n.emirateLabel),
          DropdownButtonFormField<String>(
            key: const ValueKey('emirate'),
            initialValue: c.emirate,
            isExpanded: true,
            decoration: fieldDecoration(),
            items: [
              for (final e in emirates)
                DropdownMenuItem(value: e, child: Text(emirateLabel(l10n, e))),
            ],
            onChanged: c.setEmirate,
          ),
        ],
        const SizedBox(height: Gap.m),
        sectionLabel(l10n.areaLabel),
        TextField(
          key: const ValueKey('field-area'),
          controller: area,
          decoration: fieldDecoration(),
          onChanged: c.setArea,
        ),
        errorsText(c.errorsFor('location')),
      ],
    );
  }

  Widget buildDateTime(AppLocalizations l10n) {
    final localeName = Localizations.localeOf(context).toString();
    final dateText = '${DateFormat.yMd(localeName).format(c.doneAt)}  '
        '${TimeOfDay.fromDateTime(c.doneAt).format(context)}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        sectionLabel(l10n.dateAndTime),
        Semantics(
          button: true,
          label: '${l10n.dateAndTime}, $dateText',
          excludeSemantics: true,
          onTap: selectDateTime,
          child: InkWell(
            onTap: selectDateTime,
            borderRadius: BorderRadius.circular(AppTheme.radiusControl),
            child: InputDecorator(
              decoration: const InputDecoration(
                suffixIcon: Icon(Icons.calendar_today_outlined),
              ),
              child:
                  Text(dateText, style: Theme.of(context).textTheme.bodyLarge),
            ),
          ),
        ),
        errorsText(c.errorsFor('doneAt')),
      ],
    );
  }

  Widget _submitButton(AppLocalizations l10n) => FilledButton(
        onPressed: c.submitting ? null : submit,
        style: FilledButton.styleFrom(minimumSize: const Size(200, 52)),
        child: c.submitting
            ? Semantics(
                label: l10n.submittingLabel,
                child: const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              )
            : Text(l10n.submitActivity),
      );

  List<FlowStep> _steps(AppLocalizations l10n) => [
        FlowStep(icon: Icons.category_outlined, title: l10n.stepActivity),
        FlowStep(icon: Icons.add_a_photo_outlined, title: l10n.stepEvidence),
        FlowStep(icon: Icons.place_outlined, title: l10n.stepWhere),
      ];

  Widget _stepHeading(String title, String body) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsetsDirectional.only(bottom: Gap.l - 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text(title, style: theme.textTheme.headlineSmall),
          ),
          const SizedBox(height: Gap.xs),
          Text(body,
              style: theme.textTheme.bodyMedium
                  ?.copyWith(color: theme.colorScheme.onSurfaceVariant)),
        ],
      ),
    );
  }

  Widget _stepActivity(AppLocalizations l10n, Locale locale) {
    final t = c.type;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _stepHeading(l10n.chooseActivityTitle, l10n.chooseActivityBody),
        buildCategories(l10n, locale),
        const SizedBox(height: Gap.l - 4),
        buildActivityType(l10n, locale),
        if (t != null) ...[
          const SizedBox(height: Gap.m),
          buildDescription(l10n),
          for (final f in t.formFields) buildFormField(f, l10n, locale),
          const SizedBox(height: Gap.m),
          buildAmount(l10n),
        ],
      ],
    );
  }

  Widget _stepEvidence(AppLocalizations l10n) {
    final t = c.type;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _stepHeading(l10n.evidenceTitle, l10n.evidenceBody),
        if (t != null) buildPhotos(l10n, showTitle: false),
      ],
    );
  }

  Widget _summary(AppLocalizations l10n, Locale locale) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final t = c.type;
    final localeName = locale.toString();
    final place = [
      if (c.emirate != null) emirateLabel(l10n, c.emirate!),
      if (c.area.trim().isNotEmpty) c.area.trim(),
    ].join(', ');
    final rule = t?.amount;
    final unit = rule == null
        ? ''
        : unitLabel(l10n, rule.optional ? (c.amountUnit ?? '') : rule.unit);
    final amountText = c.amountText.trim().isEmpty
        ? l10n.summaryNotSet
        : '${c.amountText.trim()} $unit'.trim();
    final photoCount = c.photos.length;
    return Container(
      padding: const EdgeInsets.all(Gap.m),
      decoration: BoxDecoration(
        color: scheme.primaryContainer,
        borderRadius: BorderRadius.circular(AppTheme.radiusContainer),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text(l10n.summaryTitle,
                style: theme.textTheme.titleMedium
                    ?.copyWith(color: scheme.onPrimaryContainer)),
          ),
          const SizedBox(height: Gap.s),
          DefaultTextStyle.merge(
            style: TextStyle(color: scheme.onPrimaryContainer),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SummaryRow(
                    icon: categoryIcon(c.category ?? 'other'),
                    caption: l10n.summaryActivity,
                    value: t?.name.of(locale) ?? l10n.summaryNotSet),
                SummaryRow(
                    icon: Icons.straighten,
                    caption: l10n.summaryAmount,
                    value: amountText),
                SummaryRow(
                    icon: Icons.photo_library_outlined,
                    caption: l10n.summaryPhotos,
                    value: l10n.summaryPhotosCount(photoCount)),
                SummaryRow(
                    icon: Icons.place_outlined,
                    caption: l10n.summaryPlace,
                    value: place.isEmpty ? l10n.summaryNotSet : place),
                SummaryRow(
                    icon: Icons.event_outlined,
                    caption: l10n.summaryWhen,
                    value: '${DateFormat.yMd(localeName).format(c.doneAt)}  '
                        '${TimeOfDay.fromDateTime(c.doneAt).format(context)}'),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _stepWhere(AppLocalizations l10n, Locale locale) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _stepHeading(l10n.whereTitle, l10n.whereBody),
          buildLocation(l10n, showTitle: false),
          const SizedBox(height: Gap.m),
          buildDateTime(l10n),
          const SizedBox(height: Gap.l),
          _summary(l10n, locale),
        ],
      );

  /// Errors that belong to no visible field, then the Back/Next/Submit row.
  Widget _actions(AppLocalizations l10n) {
    final general = c.generalErrorCode;
    final onLast = step == _lastStep;
    final canNext = step != 0 || c.type != null;
    // Arrow icons mirror themselves in RTL.
    const backIcon = Icons.arrow_back;
    const nextIcon = Icons.arrow_forward;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (general != null)
          errorsText([
            FieldError(field: '', code: general, params: c.generalErrorParams),
          ]),
        errorsText(c.unplacedErrors),
        const SizedBox(height: Gap.m),
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          spacing: Gap.m,
          runSpacing: Gap.m,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            if (step > 0)
              OutlinedButton.icon(
                key: const ValueKey('flow-back'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 52)),
                onPressed: () => _goTo(step - 1),
                icon: const Icon(backIcon),
                label: Text(l10n.backStep),
              )
            else if (widget.showCancel)
              OutlinedButton(
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 52)),
                onPressed: () => Navigator.of(context).maybePop(),
                child: Text(l10n.cancelButton),
              )
            else
              const SizedBox.shrink(),
            if (onLast)
              _submitButton(l10n)
            else
              FilledButton.icon(
                key: const ValueKey('flow-next'),
                style: FilledButton.styleFrom(minimumSize: const Size(140, 52)),
                iconAlignment: IconAlignment.end,
                onPressed: canNext ? () => _goTo(step + 1) : null,
                icon: const Icon(nextIcon),
                label: Text(l10n.nextStep),
              ),
          ],
        ),
      ],
    );
  }

  Widget buildBody(AppLocalizations l10n, Locale locale) {
    if (c.loadingTypes && c.types.isEmpty) {
      return const LoadingView();
    }
    if (c.loadError != null || c.types.isEmpty) {
      return MessageView.error(
        context,
        message: c.loadError != null
            ? messageForCode(
                l10n, c.loadError!.code, c.loadError!.messageParams)
            : l10n.formLoadFailed,
        onRetry: c.loadTypes,
      );
    }
    final wide = WindowSize.ofContext(context) == WindowSize.expanded;
    final steps = _steps(l10n);
    final progress = StepProgress(
      steps: steps,
      current: step,
      reached: reached,
      vertical: wide,
      onSelect: (i) => _goTo(i),
    );
    final content = TweenAnimationBuilder<double>(
      key: ValueKey('step-$step'),
      tween: Tween(begin: reducedMotion(context) ? 1 : 0, end: 1),
      duration: const Duration(milliseconds: 220),
      builder: (context, v, child) => Opacity(opacity: v, child: child),
      child: switch (step) {
        0 => _stepActivity(l10n, locale),
        1 => _stepEvidence(l10n),
        _ => _stepWhere(l10n, locale),
      },
    );
    final card = AppCard(
      child: Padding(
        padding: EdgeInsets.all(wide ? Gap.xl : Gap.m + 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [content, _actions(l10n)],
        ),
      ),
    );
    return Semantics(
      container: true,
      label: l10n.recordFlowLabel,
      child: wide
          ? Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 240,
                  child: AppCard(
                    child: Padding(
                      padding: const EdgeInsets.all(Gap.l - 4),
                      child: progress,
                    ),
                  ),
                ),
                const SizedBox(width: Gap.l),
                Expanded(child: card),
              ],
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                progress,
                const SizedBox(height: Gap.l - 4),
                card,
              ],
            ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final locale = Localizations.localeOf(context);
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) => buildBody(l10n, locale),
    );
  }
}
