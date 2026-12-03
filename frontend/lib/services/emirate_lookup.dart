import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'device_services.dart';

/// Result of identifying the emirate of a point picked on the map.
sealed class EmirateLookupResult {
  const EmirateLookupResult();
}

/// The point is in one of the seven emirates ([emirate] is the backend value).
/// [area] is the neighbourhood, district or town name, when OpenStreetMap
/// has one for the point.
class EmirateFound extends EmirateLookupResult {
  const EmirateFound(this.emirate, {this.area});
  final String emirate;
  final String? area;
}

/// The point is outside the UAE.
class OutsideUae extends EmirateLookupResult {
  const OutsideUae();
}

/// The emirate could not be identified reliably (network error, sea, unknown
/// answer); the participant chooses it manually.
class EmirateUnknown extends EmirateLookupResult {
  const EmirateUnknown();
}

/// Finds the area and emirate of a point. Only those names are kept: the
/// point itself is never stored or sent to the Juthoor backend (NFR-007,
/// Q-A7). [lang] is the language of the area name ('en' or 'ar').
abstract class EmirateLookup {
  Future<EmirateLookupResult> lookup(double lat, double lng,
      {String lang = 'en'});
}

/// Longest area name the backend accepts (location.areaTooLong).
const maxAreaLength = 100;

/// Address parts that name an area, most specific first.
const _areaKeys = [
  'neighbourhood',
  'suburb',
  'quarter',
  'city_district',
  'residential',
  'village',
  'hamlet',
  'town',
  'city',
];

/// Generous box around the UAE. A point outside it is rejected on the device,
/// so it is never sent anywhere.
bool insideUaeBox(double lat, double lng) =>
    lat >= 22.4 && lat <= 26.5 && lng >= 51.0 && lng <= 56.6;

/// ISO 3166-2 subdivision codes of the emirates (OpenStreetMap
/// `ISO3166-2-lvl4`) mapped to the backend's emirate values.
const _emirateByIso = {
  'AE-AZ': 'Abu Dhabi',
  'AE-DU': 'Dubai',
  'AE-SH': 'Sharjah',
  'AE-AJ': 'Ajman',
  'AE-UQ': 'Umm Al Quwain',
  'AE-RK': 'Ras Al Khaimah',
  'AE-FU': 'Fujairah',
};

/// Reads a Nominatim `/reverse?format=jsonv2` answer. Pure, for tests.
EmirateLookupResult emirateFromNominatim(Object? json) {
  if (json is! Map) return const EmirateUnknown();
  final address = json['address'];
  if (address is! Map) return const EmirateUnknown(); // e.g. open sea
  final country = address['country_code'];
  if (country is String && country.toLowerCase() != 'ae') {
    return const OutsideUae();
  }
  final iso = address['ISO3166-2-lvl4'];
  final emirate = iso is String ? _emirateByIso[iso.toUpperCase()] : null;
  if (country != 'ae' || emirate == null) return const EmirateUnknown();
  String? area;
  for (final k in _areaKeys) {
    final v = address[k];
    if (v is String && v.trim().isNotEmpty) {
      area = v.trim();
      break;
    }
  }
  if (area != null && area.length > maxAreaLength) {
    area = area.substring(0, maxAreaLength).trim();
  }
  return EmirateFound(emirate, area: area);
}

/// OpenStreetMap Nominatim reverse geocoding, following its usage policy
/// (https://operations.osmfoundation.org/policies/nominatim/): one request at
/// a time, at most one per second, an identifying User-Agent, results cached,
/// and only after the participant confirms a pin (no lookups while panning).
class NominatimEmirateLookup implements EmirateLookup {
  NominatimEmirateLookup({
    http.Client? client,
    this.timeout = const Duration(seconds: 10),
    DateTime Function()? now,
    Future<void> Function(Duration)? wait,
  })  : _client = client ?? http.Client(),
        _now = now ?? DateTime.now,
        _wait = wait ?? Future<void>.delayed;

  static const userAgent = 'Juthoor/1.0 (com.example.juthoor; ADU capstone)';
  static const minInterval = Duration(seconds: 1);

  final http.Client _client;
  final Duration timeout;
  final DateTime Function() _now;
  final Future<void> Function(Duration) _wait;
  final Map<String, EmirateLookupResult> _cache = {};
  DateTime? _last;
  Future<void> _queue = Future<void>.value();

  @override
  Future<EmirateLookupResult> lookup(double lat, double lng,
      {String lang = 'en'}) {
    if (!insideUaeBox(lat, lng)) return Future.value(const OutsideUae());
    // About 11 m: enough for an area name, no more precise than needed.
    final la = lat.toStringAsFixed(4);
    final lo = lng.toStringAsFixed(4);
    final key = '$la,$lo,$lang';
    final cached = _cache[key];
    if (cached != null) return Future.value(cached);
    final done = Completer<EmirateLookupResult>();
    _queue = _queue.then((_) async {
      done.complete(await _fetch(la, lo, lang, key));
    });
    return done.future;
  }

  Future<EmirateLookupResult> _fetch(
      String la, String lo, String lang, String key) async {
    final last = _last;
    if (last != null) {
      final since = _now().difference(last);
      if (since < minInterval) await _wait(minInterval - since);
    }
    _last = _now();
    final uri = Uri.https('nominatim.openstreetmap.org', '/reverse', {
      'format': 'jsonv2',
      'lat': la,
      'lon': lo,
      'zoom': '14', // neighbourhood level: the area name and its emirate
      'addressdetails': '1',
    });
    try {
      final res = await _client.get(uri, headers: {
        'User-Agent': userAgent,
        'Accept': 'application/json',
        'Accept-Language': lang,
      }).timeout(timeout);
      if (res.statusCode != 200) return const EmirateUnknown();
      final result =
          emirateFromNominatim(jsonDecode(utf8.decode(res.bodyBytes)));
      _cache[key] = result;
      return result;
    } on Object {
      return const EmirateUnknown();
    }
  }
}

/// Map services for the location picker. [locate] gives the device position
/// used only to centre the map on the phone. Tests turn [showTiles] off so no
/// tile is downloaded.
class MapServices {
  const MapServices({
    required this.lookup,
    required this.locate,
    this.showTiles = true,
  });
  final EmirateLookup lookup;
  final LocationProvider locate;
  final bool showTiles;
}
