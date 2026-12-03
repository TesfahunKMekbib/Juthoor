import 'package:flutter_test/flutter_test.dart';
import 'package:juthoor/l10n/app_localizations_ar.dart';
import 'package:juthoor/l10n/app_localizations_en.dart';
import 'package:juthoor/services/api_exception.dart';
import 'package:juthoor/services/error_messages.dart';

/// Every code in plan section 1 (FR-023, NFR-016).
const planCodes = [
  'request.malformed',
  'request.idempotencyKeyMissing',
  'auth.required',
  'upload.tooLarge',
  'validation.failed',
  'activityType.notFound',
  'activity.notFound',
  'activityType.required',
  'activityType.unavailable',
  'description.required',
  'description.tooLong',
  'doneAt.required',
  'doneAt.future',
  'location.sourceInvalid',
  'location.emirateInvalid',
  'location.outsideUae',
  'location.coordinatesInvalid',
  'location.areaTooLong',
  'answers.required',
  'answers.notNumber',
  'answers.invalidChoice',
  'answers.tooLong',
  'amount.required',
  'amount.outOfRange',
  'amount.unitRequired',
  'amount.unitInvalid',
  'photos.tooFew',
  'photos.tooMany',
  'photos.kindMissing',
  'photos.kindUnknown',
  'photos.typeNotAllowed',
  'photos.tooLarge',
  'photos.unreadable',
  'verification.evidenceUnclear',
  'verification.evidenceUnrelated',
  'verification.suspectedManipulation',
  'verification.unrelatedScene',
  'verification.beforeAfterInconsistent',
  'verification.descriptionMismatch',
  'verification.amountImplausible',
  'verification.dateImplausible',
  'verification.criteriaUnmet',
  'verification.lowRelevance',
  'verification.lowConfidence',
  'verification.notEnvironmental',
  'processing.retrying',
  'processing.failedPermanently',
  'request.rateLimited',
  'service.unavailable',
  'service.timeout',
  'resource.notFound',
];

void main() {
  final en = AppLocalizationsEn();
  final ar = AppLocalizationsAr();

  test('maps every backend error code to its own text in en and ar (FR-023)',
      () {
    for (final code in planCodes) {
      expect(messageForCode(en, code), isNot(en.errGeneric),
          reason: 'en $code');
      expect(messageForCode(ar, code), isNot(ar.errGeneric),
          reason: 'ar $code');
      expect(messageForCode(ar, code), isNot(messageForCode(en, code)),
          reason: 'ar differs from en for $code');
    }
    expect(knownMessageCodes, containsAll(planCodes));
  });

  test('unknown codes fall back to the generic message', () {
    expect(messageForCode(en, 'something.new'), en.errGeneric);
    expect(messageForCode(ar, 'something.new'), ar.errGeneric);
  });

  test('amount.outOfRange uses params and the localised unit', () {
    final params = {'min': 1, 'max': 50, 'unit': 'trees'};
    expect(messageForCode(en, 'amount.outOfRange', params),
        'Enter between 1 and 50 trees.');
    expect(messageForCode(ar, 'amount.outOfRange', params), contains('أشجار'));
  });

  group('gateway codes', () {
    test('rate limit message includes the Retry-After seconds', () {
      expect(
          messageForCode(en, 'request.rateLimited', {'retryAfterSeconds': 30}),
          'Too many attempts. Try again in 30 seconds.');
      expect(
          messageForCode(en, 'request.rateLimited', {'retryAfterSeconds': 1}),
          'Too many attempts. Try again in 1 second.');
      expect(
          messageForCode(ar, 'request.rateLimited', {'retryAfterSeconds': 30}),
          contains('30'));
    });

    test('rate limit message has no number when Retry-After is missing', () {
      for (final p in [
        <String, dynamic>{},
        {'retryAfterSeconds': null},
        {'retryAfterSeconds': 0},
        {'retryAfterSeconds': 'abc'},
      ]) {
        expect(messageForCode(en, 'request.rateLimited', p),
            en.errRateLimitedNoWait);
        expect(messageForCode(ar, 'request.rateLimited', p),
            ar.errRateLimitedNoWait);
      }
      expect(en.errRateLimitedNoWait, isNot(contains(RegExp(r'\d'))));
    });

    test('Retry-After parsing accepts seconds and rejects the rest', () {
      expect(ApiException.parseRetryAfter('12'), 12);
      expect(ApiException.parseRetryAfter(' 5 '), 5);
      expect(ApiException.parseRetryAfter(null), isNull);
      expect(ApiException.parseRetryAfter(''), isNull);
      expect(ApiException.parseRetryAfter('soon'), isNull);
      expect(ApiException.parseRetryAfter('-3'), isNull);
      expect(ApiException.parseRetryAfter('0'), isNull);
      expect(ApiException.parseRetryAfter('1e9'), isNull);
      expect(ApiException.parseRetryAfter('99999'), isNull);
    });

    test('statuses map to gateway codes when the body has no code', () {
      expect(ApiException.codeForStatus(429), 'request.rateLimited');
      expect(ApiException.codeForStatus(503), 'service.unavailable');
      expect(ApiException.codeForStatus(504), 'service.timeout');
      expect(ApiException.codeForStatus(413), 'upload.tooLarge');
      expect(ApiException.codeForStatus(404), 'resource.notFound');
      expect(ApiException.codeForStatus(502), 'unknown');
    });

    test('503, 504, 413 and gateway 404 have their own text', () {
      expect(
          messageForCode(en, 'service.unavailable'), en.errServiceUnavailable);
      expect(messageForCode(en, 'service.timeout'), en.errServiceTimeout);
      expect(messageForCode(en, 'upload.tooLarge'),
          'The photos are too large. Use fewer or smaller photos.');
      expect(messageForCode(en, 'resource.notFound'), en.errActivityNotFound);
    });
  });
}
