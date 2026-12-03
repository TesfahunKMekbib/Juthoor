import 'package:flutter/material.dart';

import '../theme/breakpoints.dart';
import 'page_body.dart';

/// Top bar for pushed pages. Its title and actions line up with the
/// content column of [PageBody] (same max width and margins), and a back
/// button shows whenever the page can be popped.
class PageAppBar extends StatelessWidget implements PreferredSizeWidget {
  const PageAppBar({
    super.key,
    required this.title,
    this.actions = const [],
    this.maxWidth = Gap.contentMaxWidth,
  });

  final String title;
  final List<Widget> actions;
  final double maxWidth;

  @override
  Size get preferredSize => const Size.fromHeight(64);

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final canPop = Navigator.canPop(context);
    return Material(
      color: theme.colorScheme.surface,
      child: SafeArea(
        bottom: false,
        child: Align(
          alignment: AlignmentDirectional.topCenter,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: maxWidth),
            child: LayoutBuilder(
              builder: (context, c) {
                // Content margin minus the 8 dp inside icon buttons.
                final margin = PageBody.horizontalMargin(c.maxWidth) - 8;
                return SizedBox(
                  height: 64,
                  child: Padding(
                    padding:
                        EdgeInsetsDirectional.symmetric(horizontal: margin),
                    child: Row(
                      children: [
                        if (canPop)
                          IconButton(
                            tooltip: MaterialLocalizations.of(context)
                                .backButtonTooltip,
                            icon: const BackButtonIcon(),
                            onPressed: () => Navigator.maybePop(context),
                          ),
                        Expanded(
                          child: Padding(
                            padding: EdgeInsetsDirectional.only(
                                start: canPop ? Gap.xs : Gap.s),
                            child: Semantics(
                              header: true,
                              child: Text(title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: theme.textTheme.titleLarge),
                            ),
                          ),
                        ),
                        ...actions,
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}
