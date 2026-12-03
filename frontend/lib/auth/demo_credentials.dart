/// Placeholder sign-in until FR-001 (real authentication) is implemented; the
/// backend still uses the dev participant.
///
/// The single account accepted by [AuthController]. Nothing else in the app
/// refers to these values, and the password is never stored or sent.
class DemoCredentials {
  DemoCredentials._();

  static const String email = 'participant@juthoor.ae';
  static const String password = 'Juthoor@2026';
}
