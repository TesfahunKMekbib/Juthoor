import 'package:flutter/material.dart';

import '../theme/app_theme.dart';

/// True when the user asked the platform for reduced motion.
bool reducedMotion(BuildContext context) =>
    MediaQuery.maybeDisableAnimationsOf(context) ?? false;

/// Builds [builder] with `visible == true` once the widget has scrolled into
/// the viewport (or at once under reduced motion). Fires only once.
class OnceVisible extends StatefulWidget {
  const OnceVisible({super.key, required this.builder});
  final Widget Function(BuildContext context, bool visible) builder;

  @override
  State<OnceVisible> createState() => _OnceVisibleState();
}

class _OnceVisibleState extends State<OnceVisible> {
  bool _visible = false;
  ScrollPosition? _position;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (reducedMotion(context)) {
      _visible = true;
      return;
    }
    final next = Scrollable.maybeOf(context)?.position;
    if (next != _position) {
      _position?.removeListener(_check);
      _position = next;
      _position?.addListener(_check);
    }
    WidgetsBinding.instance.addPostFrameCallback((_) => _check());
  }

  @override
  void dispose() {
    _position?.removeListener(_check);
    super.dispose();
  }

  void _check() {
    if (_visible || !mounted) return;
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.attached || !box.hasSize) return;
    final top = box.localToGlobal(Offset.zero).dy;
    final viewport = MediaQuery.sizeOf(context).height;
    if (top < viewport * 0.92) {
      _position?.removeListener(_check);
      setState(() => _visible = true);
    }
  }

  @override
  Widget build(BuildContext context) => widget.builder(context, _visible);
}

/// Gentle fade and 24 dp slide-up the first time [child] scrolls into view.
class Reveal extends StatelessWidget {
  const Reveal({super.key, required this.child, this.delay = Duration.zero});
  final Widget child;
  final Duration delay;

  @override
  Widget build(BuildContext context) {
    if (reducedMotion(context)) return child;
    return OnceVisible(
      builder: (context, visible) => TweenAnimationBuilder<double>(
        tween: Tween(end: visible ? 1 : 0),
        duration: const Duration(milliseconds: 600),
        curve: Curves.easeOutCubic,
        builder: (context, t, child) => Opacity(
          opacity: t,
          child: Transform.translate(
              offset: Offset(0, (1 - t) * 24), child: child),
        ),
        child: child,
      ),
    );
  }
}

/// Integer that counts up from 0 when first visible. The semantics label is
/// always the final value.
class CountUp extends StatelessWidget {
  const CountUp({super.key, required this.value, this.style});
  final int value;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    if (reducedMotion(context)) return Text('$value', style: style);
    return OnceVisible(
      builder: (context, visible) => TweenAnimationBuilder<double>(
        tween: Tween(end: visible ? value.toDouble() : 0),
        duration: const Duration(milliseconds: 1100),
        curve: Curves.easeOutCubic,
        builder: (context, v, _) => Semantics(
          label: '$value',
          excludeSemantics: true,
          child: Text('${v.round()}', style: style),
        ),
      ),
    );
  }
}

/// Raised surface with a hover lift (desktop and web), focus and tap states.
class LiftCard extends StatefulWidget {
  const LiftCard({
    super.key,
    required this.child,
    this.onTap,
    this.color,
    this.radius = AppTheme.radiusContainer,
    this.bordered = true,
    this.semanticsLabel,
  });

  final Widget child;
  final VoidCallback? onTap;
  final Color? color;
  final double radius;
  final bool bordered;
  final String? semanticsLabel;

  @override
  State<LiftCard> createState() => _LiftCardState();
}

class _LiftCardState extends State<LiftCard> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final lift = _hover && widget.onTap != null;
    final radius = BorderRadius.circular(widget.radius);
    Widget card = MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      cursor:
          widget.onTap == null ? MouseCursor.defer : SystemMouseCursors.click,
      child: AnimatedContainer(
        duration: reducedMotion(context)
            ? Duration.zero
            : const Duration(milliseconds: 180),
        curve: Curves.easeOut,
        transform: Matrix4.translationValues(0, lift ? -3 : 0, 0),
        decoration: BoxDecoration(
          color: widget.color ?? scheme.surfaceContainerLowest,
          borderRadius: radius,
          border:
              widget.bordered ? Border.all(color: scheme.outlineVariant) : null,
          boxShadow: AppTheme.shadow(scheme, raised: lift),
        ),
        clipBehavior: Clip.antiAlias,
        child: Material(
          type: MaterialType.transparency,
          child: widget.onTap == null
              ? widget.child
              : InkWell(onTap: widget.onTap, child: widget.child),
        ),
      ),
    );
    if (widget.onTap != null) {
      card = Semantics(
        button: true,
        label: widget.semanticsLabel,
        excludeSemantics: widget.semanticsLabel != null,
        onTap: widget.onTap,
        child: card,
      );
    }
    return card;
  }
}
