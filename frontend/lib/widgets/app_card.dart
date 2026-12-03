import 'package:flutter/material.dart';

/// Outlined container using the theme's card style. Children keep their own
/// semantics nodes (Card would otherwise merge them into one).
class AppCard extends StatelessWidget {
  const AppCard({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) =>
      Card(semanticContainer: false, child: child);
}
