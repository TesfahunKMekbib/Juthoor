/// One coded field error from a 422 body (FR-023, NFR-016). [message] is an
/// English fallback; the app renders ARB text by [code] and [params].
class FieldError {
  final String field;
  final String code;
  final String? message;
  final Map<String, dynamic> params;
  const FieldError({
    required this.field,
    required this.code,
    this.message,
    this.params = const {},
  });

  factory FieldError.fromJson(Map<String, dynamic> j) => FieldError(
        field: (j['field'] as String?) ?? '',
        code: (j['code'] as String?) ?? '',
        message: j['message'] as String?,
        params: ((j['params'] as Map?) ?? const {}).cast<String, dynamic>(),
      );
}

/// Failure from the activity API. [status] is 0 when the server was not
/// reached.
class ApiException implements Exception {
  final int status;
  final String code;
  final String? message;
  final List<FieldError> fieldErrors;

  /// Seconds from the `Retry-After` header (429), when present and valid.
  final int? retryAfterSeconds;
  const ApiException({
    required this.status,
    required this.code,
    this.message,
    this.fieldErrors = const [],
    this.retryAfterSeconds,
  });

  /// Parameters for the localised message of [code].
  Map<String, dynamic> get messageParams => retryAfterSeconds == null
      ? const {}
      : {'retryAfterSeconds': retryAfterSeconds};

  /// Parses a `Retry-After` value given in seconds; null when missing or not
  /// a sensible positive number (1 to 3600).
  static int? parseRetryAfter(String? value) {
    final n = int.tryParse(value?.trim() ?? '');
    return n != null && n >= 1 && n <= 3600 ? n : null;
  }

  /// Gateway code for [status] when the body carries no `code`.
  static String codeForStatus(int status) => switch (status) {
        429 => 'request.rateLimited',
        503 => 'service.unavailable',
        504 => 'service.timeout',
        413 => 'upload.tooLarge',
        404 => 'resource.notFound',
        _ => 'unknown',
      };

  /// Code used when the server could not be reached.
  static const networkCode = 'network.unavailable';

  @override
  String toString() => 'ApiException($status, $code)';
}
