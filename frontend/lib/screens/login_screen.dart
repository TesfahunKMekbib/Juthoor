import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../auth/auth_controller.dart';
import '../l10n/app_localizations.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import '../widgets/brand.dart';

final _emailPattern = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

/// Sign-in page. Split layout on wide windows (photograph and form), stacked
/// on narrow ones. Placeholder sign-in until FR-001; see [AuthController].
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _obscure = true;
  bool _busy = false;
  bool _failed = false;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    setState(() => _failed = false);
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final auth = context.read<AuthController>();
    setState(() => _busy = true);
    final ok = await auth.signIn(_email.text, _password.text);
    if (!mounted) return;
    // On success the app root swaps this screen for the home page.
    if (!ok) {
      setState(() {
        _busy = false;
        _failed = true;
      });
    }
  }

  Widget _form(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return AutofillGroup(
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child:
                  Text(l10n.signInTitle, style: theme.textTheme.headlineMedium),
            ),
            const SizedBox(height: Gap.s),
            Text(l10n.signInSubtitle,
                style: theme.textTheme.bodyMedium
                    ?.copyWith(color: scheme.onSurfaceVariant)),
            const SizedBox(height: Gap.l),
            Text(l10n.emailLabel, style: theme.textTheme.labelLarge),
            const SizedBox(height: Gap.s),
            TextFormField(
              key: const ValueKey('login-email'),
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              textInputAction: TextInputAction.next,
              autofillHints: const [
                AutofillHints.username,
                AutofillHints.email
              ],
              autocorrect: false,
              enableSuggestions: false,
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.mail_outline),
              ),
              validator: (v) {
                final t = (v ?? '').trim();
                if (t.isEmpty) return l10n.errEmailRequired;
                if (!_emailPattern.hasMatch(t)) return l10n.errEmailInvalid;
                return null;
              },
            ),
            const SizedBox(height: Gap.m),
            Text(l10n.passwordLabel, style: theme.textTheme.labelLarge),
            const SizedBox(height: Gap.s),
            TextFormField(
              key: const ValueKey('login-password'),
              controller: _password,
              obscureText: _obscure,
              keyboardType: TextInputType.visiblePassword,
              textInputAction: TextInputAction.done,
              autofillHints: const [AutofillHints.password],
              autocorrect: false,
              enableSuggestions: false,
              onFieldSubmitted: (_) => _submit(),
              decoration: InputDecoration(
                prefixIcon: const Icon(Icons.lock_outline),
                suffixIcon: IconButton(
                  tooltip: _obscure ? l10n.showPassword : l10n.hidePassword,
                  icon: Icon(_obscure
                      ? Icons.visibility_outlined
                      : Icons.visibility_off_outlined),
                  onPressed: () => setState(() => _obscure = !_obscure),
                ),
              ),
              validator: (v) =>
                  (v ?? '').isEmpty ? l10n.errPasswordRequired : null,
            ),
            if (_failed) ...[
              const SizedBox(height: Gap.m),
              Semantics(
                liveRegion: true,
                child: Container(
                  padding: const EdgeInsets.all(Gap.m - 4),
                  decoration: BoxDecoration(
                    color: scheme.errorContainer,
                    borderRadius: BorderRadius.circular(AppTheme.radiusControl),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline, color: scheme.onErrorContainer),
                      const SizedBox(width: Gap.s + 4),
                      Expanded(
                        child: Text(l10n.errInvalidCredentials,
                            style: theme.textTheme.bodyMedium
                                ?.copyWith(color: scheme.onErrorContainer)),
                      ),
                    ],
                  ),
                ),
              ),
            ],
            const SizedBox(height: Gap.l),
            FilledButton(
              onPressed: _busy ? null : _submit,
              style: FilledButton.styleFrom(minimumSize: const Size(0, 52)),
              child: _busy
                  ? Semantics(
                      label: l10n.signingIn,
                      child: const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                    )
                  : Text(l10n.signInButton),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final overlay = SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: theme.brightness == Brightness.light
          ? Brightness.dark
          : Brightness.light,
    );
    final wide = WindowSize.ofContext(context) == WindowSize.expanded;

    final photo = ExcludeSemantics(
      child: Image.asset(
        'assets/images/forest.jpg',
        fit: BoxFit.cover,
        width: double.infinity,
        height: double.infinity,
        cacheWidth: 900,
        filterQuality: FilterQuality.medium,
      ),
    );

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: overlay,
      child: Scaffold(
        backgroundColor: scheme.surface,
        body: wide
            ? Row(
                children: [
                  Expanded(
                    flex: 5,
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        photo,
                        ColoredBox(
                            color: AppTheme.band(theme.brightness)
                                .withValues(alpha: 0.72)),
                        Padding(
                          padding: const EdgeInsets.all(Gap.xxl),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              const Brand(onColor: Colors.white),
                              ConstrainedBox(
                                constraints:
                                    const BoxConstraints(maxWidth: 440),
                                child: Text(
                                  l10n.heroTitle,
                                  style: theme.textTheme.displaySmall
                                      ?.copyWith(color: AppTheme.onBand),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    flex: 4,
                    child: SafeArea(
                      child: Center(
                        child: SingleChildScrollView(
                          padding: const EdgeInsets.all(Gap.xl),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 420),
                            child: _form(context),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              )
            : SafeArea(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      SizedBox(
                        height: 160,
                        child: Stack(
                          fit: StackFit.expand,
                          children: [
                            photo,
                            ColoredBox(
                                color: AppTheme.band(theme.brightness)
                                    .withValues(alpha: 0.72)),
                            const Padding(
                              padding: EdgeInsets.all(Gap.l),
                              child: Align(
                                alignment: AlignmentDirectional.bottomStart,
                                child: Brand(onColor: Colors.white),
                              ),
                            ),
                          ],
                        ),
                      ),
                      Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 480),
                          child: Padding(
                            padding: const EdgeInsets.all(Gap.l),
                            child: _form(context),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
      ),
    );
  }
}
