import 'package:flutter/foundation.dart';

import 'demo_credentials.dart';

/// In-memory signed-in state (placeholder until FR-001). Nothing is persisted
/// and the password is never kept after the check.
class AuthController extends ChangeNotifier {
  AuthController({
    bool initiallySignedIn = false,
    this.signInDelay = const Duration(milliseconds: 600),
  }) : _email = initiallySignedIn ? DemoCredentials.email : null;

  /// Short wait that makes the sign-in feel like a real request.
  final Duration signInDelay;
  String? _email;

  bool get signedIn => _email != null;

  /// Email of the signed-in participant, or null.
  String? get email => _email;

  /// Returns true when [email] and [password] match the single account.
  Future<bool> signIn(String email, String password) async {
    await Future<void>.delayed(signInDelay);
    final ok = email.trim().toLowerCase() == DemoCredentials.email &&
        password == DemoCredentials.password;
    if (ok) {
      _email = DemoCredentials.email;
      notifyListeners();
    }
    return ok;
  }

  void signOut() {
    if (_email == null) return;
    _email = null;
    notifyListeners();
  }
}
