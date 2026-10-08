import 'package:flutter/widgets.dart';

/// Calls [onResume] when the app returns to the foreground. The callback decides whether anything is old enough to be
/// worth refreshing (see `PagedFeed.refreshIfStale`) — resuming never reloads everything blindly, and no timer runs while
/// the app is in the background.
class ResumeRefresh extends StatefulWidget {
  const ResumeRefresh({super.key, required this.onResume, required this.child});

  final VoidCallback onResume;
  final Widget child;

  @override
  State<ResumeRefresh> createState() => _ResumeRefreshState();
}

class _ResumeRefreshState extends State<ResumeRefresh>
    with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) widget.onResume();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
