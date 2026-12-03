import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/models/activity_models.dart';
import 'package:juthoor/services/activity_api.dart';

/// Talks to the running gateway (docker compose stack). Skipped when it is
/// not reachable. Run alone with: flutter test test/integration
const _base = 'http://127.0.0.1:3000';

Future<bool> _reachable() async {
  try {
    final c = HttpClient()..connectionTimeout = const Duration(seconds: 2);
    final r =
        await (await c.getUrl(Uri.parse('$_base/api/activity-types'))).close();
    c.close();
    return r.statusCode == 200;
  } catch (_) {
    return false;
  }
}

void main() {
  late bool up;
  setUpAll(() async => up = await _reachable());

  test('types and list load, and a submission reaches accepted', () async {
    if (!up) {
      markTestSkipped('gateway at $_base is not reachable');
      return;
    }
    final api = HttpActivityApi(baseUrl: _base);
    final types = await api.listActivityTypes();
    expect(types, isNotEmpty);
    final type = types.firstWhere((t) => t.category == 'planting',
        orElse: () => types.first);

    final before = await api.listActivities();

    final answers = <String, Object>{
      for (final f in type.formFields.where((f) => f.required))
        f.key: f.type == 'number'
            ? 1
            : f.type == 'choice' && f.options.isNotEmpty
                ? f.options.first
                : 'Ghaf',
    };
    final photo = File('assets/images/planting.jpg').readAsBytesSync();
    final request = SubmissionRequest(
      activityTypeId: type.id,
      description: 'Integration check',
      doneAt: DateTime.now().subtract(const Duration(minutes: 5)),
      location: const ManualLocation(emirate: 'Dubai', area: 'Al Safa'),
      answers: answers,
      amount: type.amount.min,
      photos: [
        for (final k in type.photoRules.neededKinds)
          PhotoUpload(
              kind: k,
              fileName: '$k.jpg',
              mimeType: 'image/jpeg',
              bytes: photo),
      ],
    );
    final created = await api.submitActivity(request,
        idempotencyKey: 'ui-it-${DateTime.now().microsecondsSinceEpoch}');
    expect(created.id, isNotEmpty);

    var view = created;
    for (var i = 0;
        i < 40 && view.status == ActivityStatus.submitted ||
            view.status == ActivityStatus.pendingTechnicalProcessing;
        i++) {
      await Future<void>.delayed(const Duration(seconds: 2));
      view = await api.getActivity(created.id);
    }
    // ignore: avoid_print
    print('final status: ${view.status}');
    expect(view.status, ActivityStatus.accepted);

    final after = await api.listActivities();
    expect(after.length, before.length + 1);
  }, timeout: const Timeout(Duration(minutes: 3)));
}
