import 'package:flutter/material.dart';

import '../../core/widgets/app_widgets.dart';

class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      const Scaffold(body: LoadingView(label: 'Restoring your session…'));
}
