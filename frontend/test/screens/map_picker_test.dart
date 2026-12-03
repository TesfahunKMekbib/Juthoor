import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/l10n/app_localizations.dart';
import 'package:juthoor/screens/map_picker_screen.dart';
import 'package:juthoor/screens/record_activity_screen.dart';
import 'package:juthoor/services/device_services.dart';
import 'package:juthoor/services/emirate_lookup.dart';

import '../fakes/fake_activity_api.dart';
import 'record_activity_screen_test.dart'
    show chooseEmirate, enter, fillValid, submit, tapVisible;

/// The text currently in the area field.
String areaText(WidgetTester tester) => tester
    .widget<TextField>(find.byKey(const ValueKey('field-area')))
    .controller!
    .text;

/// The emirate currently shown by the dropdown.
String? shownEmirate(WidgetTester tester) => tester
    .widget<DropdownButton<String>>(find.descendant(
        of: find.byKey(const ValueKey('emirate')),
        matching: find.byType(DropdownButton<String>)))
    .value;

Future<void> openMap(WidgetTester tester) async {
  await tapVisible(tester, find.byKey(const ValueKey('choose-on-map')));
  await tester.pumpAndSettle();
  expect(find.byType(MapPickerScreen), findsOneWidget);
}

Future<void> placeAndConfirmPin(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('map')));
  await tester.pumpAndSettle(const Duration(milliseconds: 600));
  await tester.tap(find.byKey(const ValueKey('map-confirm-pin')));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
      'the map opens on the current location; a confirmed pin fills the area '
      'and emirate and no coordinates are submitted (FR-012, NFR-007)',
      (tester) async {
    final f = Fakes();
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await openMap(tester);
    expect(find.byKey(const ValueKey('map-privacy-notice')), findsOneWidget);
    expect(find.textContaining('OpenStreetMap receives the confirmed pin'),
        findsOneWidget);
    // Centred on the device position, shown as a dot; no pin is placed yet.
    expect(f.location.calls, 1);
    expect(find.byKey(const ValueKey('map-my-location-dot')), findsOneWidget);
    expect(find.text('Tap the map to place a pin.'), findsOneWidget);
    // Confirm stays disabled until a pin is placed.
    expect(
        tester
            .widget<ElevatedButton>(
                find.byKey(const ValueKey('map-confirm-pin')))
            .onPressed,
        isNull);

    await placeAndConfirmPin(tester);
    expect(f.emirates.calls, hasLength(1));
    expect(f.emirates.calls.single.$3, 'en');
    expect(find.text('Detected area: Al Barsha, Dubai'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('map-use-emirate')));
    await tester.pumpAndSettle();

    expect(find.byType(MapPickerScreen), findsNothing);
    expect(shownEmirate(tester), 'Dubai');
    expect(areaText(tester), 'Al Barsha');
    // Both stay editable before submitting.
    await enter(tester, 'field-area', 'Al Barsha South');
    await chooseEmirate(tester, 'Sharjah');
    expect(shownEmirate(tester), 'Sharjah');

    await enter(tester, 'field-description', 'Planted 3 ghaf seedlings');
    await enter(tester, 'field-answer-species', 'Ghaf');
    await enter(tester, 'field-amount', '3');
    await tapVisible(tester, find.text('Photo (required)'));
    await tester.tap(find.text('Take a photo'));
    await tester.pumpAndSettle();
    await submit(tester);
    expect(f.api.submits.single.request.location.toJson(), {
      'source': 'manual',
      'emirate': 'Sharjah',
      'area': 'Al Barsha South',
    });
  });

  testWidgets(
      'without location permission the map opens on the UAE and still works '
      '(FR-012)', (tester) async {
    final f = Fakes(location: FakeLocationProvider(position: null));
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await openMap(tester);
    expect(find.byKey(const ValueKey('map-my-location-dot')), findsNothing);
    expect(find.textContaining('current location is not available'),
        findsOneWidget);
    await placeAndConfirmPin(tester);
    await tester.tap(find.byKey(const ValueKey('map-use-emirate')));
    await tester.pumpAndSettle();
    expect(areaText(tester), 'Al Barsha');
  });

  testWidgets('a current location outside the UAE is not used to centre',
      (tester) async {
    final f = Fakes(
        location: FakeLocationProvider(
            position: const DeviceCoordinates(51.5, -0.1)));
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await openMap(tester);
    expect(find.byKey(const ValueKey('map-my-location-dot')), findsNothing);
  });

  testWidgets('when OpenStreetMap has no area name only the emirate is filled',
      (tester) async {
    final f = Fakes(
        emirates: FakeEmirateLookup(result: const EmirateFound('Fujairah')));
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await enter(tester, 'field-area', 'My street');
    await openMap(tester);
    await placeAndConfirmPin(tester);
    expect(find.text('Detected emirate: Fujairah'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('map-use-emirate')));
    await tester.pumpAndSettle();
    expect(shownEmirate(tester), 'Fujairah');
    expect(areaText(tester), 'My street');
  });

  testWidgets('cancelling the map keeps the previous values (FR-012)',
      (tester) async {
    final f = Fakes();
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await chooseEmirate(tester, 'Abu Dhabi');
    await enter(tester, 'field-area', 'Khalifa City');
    await openMap(tester);
    await placeAndConfirmPin(tester);
    expect(find.text('Detected area: Al Barsha, Dubai'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(shownEmirate(tester), 'Abu Dhabi');
    expect(areaText(tester), 'Khalifa City');
  });

  testWidgets('a point outside the UAE is rejected and cannot be used',
      (tester) async {
    final f = Fakes(emirates: FakeEmirateLookup(result: const OutsideUae()));
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await openMap(tester);
    await placeAndConfirmPin(tester);
    expect(find.textContaining('outside the UAE'), findsOneWidget);
    expect(find.byKey(const ValueKey('map-use-emirate')), findsNothing);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(shownEmirate(tester), isNull);
    expect(areaText(tester), isEmpty);
  });

  testWidgets(
      'when the area cannot be identified, manual entry stays the way '
      'forward', (tester) async {
    final f =
        Fakes(emirates: FakeEmirateLookup(result: const EmirateUnknown()));
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await chooseEmirate(tester, 'Ajman');
    await openMap(tester);
    await placeAndConfirmPin(tester);
    expect(find.textContaining('could not identify the area'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('map-choose-manually')));
    await tester.pumpAndSettle();
    expect(find.byType(MapPickerScreen), findsNothing);
    expect(shownEmirate(tester), 'Ajman');
    await chooseEmirate(tester, 'Fujairah');
    expect(shownEmirate(tester), 'Fujairah');
  });

  testWidgets('the picker is in Arabic and the button fits (NFR-016/017)',
      (tester) async {
    final f = Fakes();
    await pumpWithFakes(tester, const RecordActivityScreen(), f,
        locale: const Locale('ar'));
    final ar = lookupAppLocalizations(const Locale('ar'));
    expect(find.text(ar.chooseOnMap), findsOneWidget);
    expect(tester.takeException(), isNull);
    await openMap(tester);
    expect(find.text(ar.mapPrivacyNotice), findsOneWidget);
    expect(Directionality.of(tester.element(find.text(ar.mapPrivacyNotice))),
        TextDirection.rtl);
    await placeAndConfirmPin(tester);
    expect(f.emirates.calls.single.$3, 'ar'); // area name in Arabic
    expect(find.text(ar.mapDetectedArea('Al Barsha', ar.emirateDubai)),
        findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('map-use-emirate')));
    await tester.pumpAndSettle();
    expect(shownEmirate(tester), 'Dubai');
    expect(areaText(tester), 'Al Barsha');
  });

  testWidgets('the form still submits with manual entry alone', (tester) async {
    final f = Fakes();
    await pumpWithFakes(tester, const RecordActivityScreen(), f);
    await fillValid(tester);
    await submit(tester);
    expect(f.emirates.calls, isEmpty);
    expect(f.location.calls, 0); // location is only asked for by the map
    expect(f.api.submits.single.request.location.toJson()['emirate'], 'Dubai');
  });
}
