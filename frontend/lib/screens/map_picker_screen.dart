import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../l10n/app_localizations.dart';
import '../services/emirate_lookup.dart';
import 'record_activity_screen.dart' show emirateLabel;

const Color _background = Color(0xFF101812);
const Color _cardColor = Color(0xFF18241C);
const Color _primaryGreen = Color(0xFF2B7A50);
const Color _borderColor = Color(0xFF3A4A3F);
const Color _mutedText = Color(0xFFA9B8AE);
const Color _errorColor = Color(0xFFFF8A80);

/// Optional map picker for the activity area (FR-012). It opens on the
/// participant's current location when the device allows it (otherwise on the
/// UAE); the participant taps a point and confirms it, and OpenStreetMap
/// Nominatim names the area and its emirate. Pops with that result, or null
/// when cancelled (the form keeps its values). The device position only
/// centres the map on the phone; the confirmed pin goes only to
/// OpenStreetMap. Neither is stored or sent to the Juthoor backend (NFR-007).
class MapPickerScreen extends StatefulWidget {
  const MapPickerScreen({super.key, required this.services});

  final MapServices services;

  /// Opens the picker; resolves to the confirmed area or null.
  static Future<EmirateFound?> open(
          BuildContext context, MapServices services) =>
      Navigator.of(context).push<EmirateFound>(
        MaterialPageRoute(builder: (_) => MapPickerScreen(services: services)),
      );

  @override
  State<MapPickerScreen> createState() => _MapPickerScreenState();
}

class _MapPickerScreenState extends State<MapPickerScreen> {
  static const _uaeCenter = LatLng(24.3, 54.4);
  static const _nearbyZoom = 15.0;
  final _map = MapController();
  bool _mapReady = false;
  LatLng? _me;
  bool _locating = true;
  LatLng? _pin;
  bool _busy = false;
  EmirateLookupResult? _result;

  @override
  void initState() {
    super.initState();
    _locate();
  }

  @override
  void dispose() {
    _map.dispose();
    super.dispose();
  }

  /// Centres the map on the device position, when permission is granted and
  /// the position is in the UAE. The position never leaves the phone.
  Future<void> _locate() async {
    setState(() => _locating = true);
    final p = await widget.services.locate.currentPosition();
    if (!mounted) return;
    final me =
        p != null && insideUaeBox(p.lat, p.lng) ? LatLng(p.lat, p.lng) : null;
    setState(() {
      _locating = false;
      _me = me;
    });
    if (me != null && _mapReady) _map.move(me, _nearbyZoom);
  }

  void _onMapReady() {
    _mapReady = true;
    final me = _me;
    if (me != null) _map.move(me, _nearbyZoom);
  }

  void _recenter() {
    final me = _me;
    if (me == null) {
      _locate();
    } else if (_mapReady) {
      _map.move(me, _nearbyZoom);
    }
  }

  void _place(LatLng p) {
    if (_busy) return;
    setState(() {
      _pin = p;
      _result = null;
    });
  }

  Future<void> _confirmPin() async {
    final p = _pin;
    if (p == null || _busy) return;
    setState(() => _busy = true);
    final lang = Localizations.localeOf(context).languageCode;
    final r = await widget.services.lookup
        .lookup(p.latitude, p.longitude, lang: lang);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _result = r;
    });
  }

  Widget _status(AppLocalizations l10n) {
    final r = _result;
    final (String text, Color color) = switch (r) {
      null when _busy => (l10n.mapLookingUp, _mutedText),
      null when _pin == null && _locating => (l10n.mapLocating, _mutedText),
      null when _pin == null && _me == null => (
          l10n.mapLocationUnavailable,
          _mutedText
        ),
      null when _pin == null => (l10n.mapTapToPlace, _mutedText),
      null => (l10n.mapPinPlaced, _mutedText),
      EmirateFound(:final emirate, :final area?) => (
          l10n.mapDetectedArea(area, emirateLabel(l10n, emirate)),
          Colors.white
        ),
      EmirateFound(:final emirate) => (
          l10n.mapDetectedEmirate(emirateLabel(l10n, emirate)),
          Colors.white
        ),
      OutsideUae() => (l10n.mapOutsideUae, _errorColor),
      EmirateUnknown() => (l10n.mapLookupFailed, _errorColor),
    };
    return Semantics(
      liveRegion: true,
      child: Text(
        text,
        key: const ValueKey('map-status'),
        style: TextStyle(color: color, fontSize: 14),
      ),
    );
  }

  Widget _actions(AppLocalizations l10n) {
    final r = _result;
    final ButtonStyle primary = ElevatedButton.styleFrom(
      backgroundColor: _primaryGreen,
      foregroundColor: Colors.white,
      minimumSize: const Size(0, 52),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    );
    if (r is EmirateFound) {
      return ElevatedButton(
        key: const ValueKey('map-use-emirate'),
        style: primary,
        onPressed: () => Navigator.of(context).pop(r),
        child: Text(r.area != null
            ? l10n.mapUseArea
            : l10n.mapUseEmirate(emirateLabel(l10n, r.emirate))),
      );
    }
    if (r is EmirateUnknown) {
      return OutlinedButton(
        key: const ValueKey('map-choose-manually'),
        style: OutlinedButton.styleFrom(
          foregroundColor: Colors.white,
          minimumSize: const Size(0, 52),
          side: const BorderSide(color: _borderColor),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
        onPressed: () => Navigator.of(context).pop(),
        child: Text(l10n.mapChooseManually),
      );
    }
    return ElevatedButton(
      key: const ValueKey('map-confirm-pin'),
      style: primary,
      onPressed: _pin == null || _busy || r != null ? null : _confirmPin,
      child: _busy
          ? Semantics(
              label: l10n.mapLookingUp,
              child: const SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            )
          : Text(l10n.mapConfirmPin),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final pin = _pin;
    final me = _me;
    return Scaffold(
      backgroundColor: _background,
      appBar: AppBar(
        backgroundColor: _background,
        foregroundColor: Colors.white,
        title: Text(
          l10n.mapPickerTitle,
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
        ),
      ),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(
              margin: const EdgeInsetsDirectional.fromSTEB(16, 0, 16, 12),
              padding: const EdgeInsetsDirectional.all(12),
              decoration: BoxDecoration(
                color: const Color(0xFF1C3326),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                l10n.mapPrivacyNotice,
                key: const ValueKey('map-privacy-notice'),
                style: const TextStyle(fontSize: 13),
              ),
            ),
            Expanded(
              // Map content stays left-to-right in both languages.
              child: Stack(children: [
                Directionality(
                  textDirection: TextDirection.ltr,
                  child: FlutterMap(
                    key: const ValueKey('map'),
                    mapController: _map,
                    options: MapOptions(
                      onMapReady: _onMapReady,
                      initialCenter: _uaeCenter,
                      initialZoom: 6.5,
                      minZoom: 4,
                      maxZoom: 18,
                      interactionOptions: const InteractionOptions(
                        flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
                      ),
                      onTap: (_, p) => _place(p),
                    ),
                    children: [
                      if (widget.services.showTiles)
                        TileLayer(
                          urlTemplate:
                              'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                          userAgentPackageName: 'com.example.juthoor',
                          maxNativeZoom: 19,
                        ),
                      if (me != null)
                        MarkerLayer(markers: [
                          Marker(
                            point: me,
                            width: 22,
                            height: 22,
                            child: Container(
                              key: const ValueKey('map-my-location-dot'),
                              decoration: BoxDecoration(
                                color: const Color(0xFF2F80ED),
                                shape: BoxShape.circle,
                                border:
                                    Border.all(color: Colors.white, width: 3),
                              ),
                            ),
                          ),
                        ]),
                      if (pin != null)
                        MarkerLayer(markers: [
                          Marker(
                            point: pin,
                            width: 44,
                            height: 44,
                            alignment: Alignment.topCenter,
                            child: const Icon(Icons.location_pin,
                                size: 44, color: _errorColor),
                          ),
                        ]),
                      // Required by the OpenStreetMap tile usage policy.
                      SimpleAttributionLayer(
                        backgroundColor: Colors.white70,
                        foregroundColor: Colors.black87,
                        builder: (_) => Text(l10n.mapAttribution),
                      ),
                    ],
                  ),
                ),
                PositionedDirectional(
                  top: 12,
                  end: 12,
                  child: Tooltip(
                    message: l10n.mapMyLocation,
                    child: FloatingActionButton.small(
                      key: const ValueKey('map-my-location'),
                      heroTag: null,
                      backgroundColor: _cardColor,
                      foregroundColor: Colors.white,
                      onPressed: _locating ? null : _recenter,
                      child: const Icon(Icons.my_location),
                    ),
                  ),
                ),
              ]),
            ),
            Container(
              color: _cardColor,
              padding: const EdgeInsetsDirectional.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  _status(l10n),
                  const SizedBox(height: 12),
                  _actions(l10n),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
