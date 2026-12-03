import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:juthoor/services/emirate_lookup.dart';

Map<String, dynamic> _answer(String country, String? iso,
        [Map<String, String> parts = const {}]) =>
    {
      'address': {
        'country_code': country,
        if (iso != null) 'ISO3166-2-lvl4': iso,
        ...parts,
      },
    };

void main() {
  group('emirateFromNominatim', () {
    test('maps every emirate ISO code to the backend value', () {
      const expected = {
        'AE-AZ': 'Abu Dhabi',
        'AE-DU': 'Dubai',
        'AE-SH': 'Sharjah',
        'AE-AJ': 'Ajman',
        'AE-UQ': 'Umm Al Quwain',
        'AE-RK': 'Ras Al Khaimah',
        'AE-FU': 'Fujairah',
      };
      expected.forEach((iso, emirate) {
        final r = emirateFromNominatim(_answer('ae', iso));
        expect(r, isA<EmirateFound>());
        expect((r as EmirateFound).emirate, emirate);
      });
    });

    test('names the most specific area OpenStreetMap has', () {
      final r = emirateFromNominatim(
              _answer('ae', 'AE-DU', {'suburb': 'Al Barsha', 'city': 'Dubai'}))
          as EmirateFound;
      expect(r.emirate, 'Dubai');
      expect(r.area, 'Al Barsha');
      final town =
          emirateFromNominatim(_answer('ae', 'AE-AZ', {'town': 'Al Ruwais'}))
              as EmirateFound;
      expect(town.area, 'Al Ruwais');
      final none = emirateFromNominatim(_answer('ae', 'AE-FU')) as EmirateFound;
      expect(none.area, isNull);
    });

    test('an area name is cut to the backend limit', () {
      final r =
          emirateFromNominatim(_answer('ae', 'AE-SH', {'suburb': 'x' * 150}))
              as EmirateFound;
      expect(r.area!.length, maxAreaLength);
    });

    test('another country is outside the UAE', () {
      expect(emirateFromNominatim(_answer('om', 'OM-MU')), isA<OutsideUae>());
    });

    test('no address (open sea) or an unknown code is not guessed', () {
      expect(emirateFromNominatim({'error': 'Unable to geocode'}),
          isA<EmirateUnknown>());
      expect(emirateFromNominatim(_answer('ae', null)), isA<EmirateUnknown>());
      expect(
          emirateFromNominatim(_answer('ae', 'AE-XX')), isA<EmirateUnknown>());
      expect(emirateFromNominatim('nonsense'), isA<EmirateUnknown>());
    });
  });

  group('NominatimEmirateLookup', () {
    test('a point outside the UAE box is rejected without any request',
        () async {
      var requests = 0;
      final lookup = NominatimEmirateLookup(
        client: MockClient((_) async {
          requests++;
          return http.Response('{}', 200);
        }),
      );
      expect(await lookup.lookup(51.5, -0.1), isA<OutsideUae>()); // London
      expect(requests, 0);
    });

    test(
        'asks Nominatim at neighbourhood level in the app language with an '
        'identifying User-Agent and a rounded point, then caches the answer',
        () async {
      final seen = <http.Request>[];
      final lookup = NominatimEmirateLookup(
        client: MockClient((req) async {
          seen.add(req);
          return http.Response(jsonEncode(_answer('ae', 'AE-DU')), 200);
        }),
      );
      final r = await lookup.lookup(25.2048493, 55.2707828, lang: 'ar');
      expect((r as EmirateFound).emirate, 'Dubai');
      expect(await lookup.lookup(25.20481, 55.27081, lang: 'ar'),
          isA<EmirateFound>());
      expect(seen, hasLength(1)); // second answer came from the cache
      expect(seen.single.headers['Accept-Language'], 'ar');
      final q = seen.single.url;
      expect(q.host, 'nominatim.openstreetmap.org');
      expect(q.path, '/reverse');
      expect(q.queryParameters['zoom'], '14');
      expect(q.queryParameters['lat'], '25.2048');
      expect(q.queryParameters['lon'], '55.2708');
      expect(
          seen.single.headers['User-Agent'], NominatimEmirateLookup.userAgent);
    });

    test('waits so that requests are at least one second apart', () async {
      var clock = DateTime(2026, 12, 3, 12);
      final waits = <Duration>[];
      final lookup = NominatimEmirateLookup(
        client: MockClient((_) async =>
            http.Response(jsonEncode(_answer('ae', 'AE-AZ')), 200)),
        now: () => clock,
        wait: (d) async {
          waits.add(d);
          clock = clock.add(d);
        },
      );
      await lookup.lookup(24.45, 54.38);
      clock = clock.add(const Duration(milliseconds: 300));
      await lookup.lookup(24.10, 54.10);
      expect(waits, [const Duration(milliseconds: 700)]);
    });

    test('a failed or non-200 answer is unknown, never a guess', () async {
      final bad = NominatimEmirateLookup(
          client: MockClient((_) async => http.Response('busy', 503)));
      expect(await bad.lookup(24.45, 54.38), isA<EmirateUnknown>());
      final broken = NominatimEmirateLookup(
          client: MockClient((_) async => throw http.ClientException('x')));
      expect(await broken.lookup(24.45, 54.38), isA<EmirateUnknown>());
    });
  });
}
