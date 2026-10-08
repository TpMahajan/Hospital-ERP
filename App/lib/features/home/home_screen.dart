import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/network/api_client.dart';
import '../../core/widgets/app_widgets.dart';
import 'package:go_router/go_router.dart';
import '../appointments/next_appointment_card.dart';
import '../auth/auth_controller.dart';

/// Phase 0 home: identity, access summary and a live connectivity check against the API.
/// The patient journey (appointments, reports, prescriptions, billing) arrives in Phases 2–15.
class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthController>();
    final user = auth.user;
    // Signing out clears the user a frame before the router redirects away from this screen.
    if (user == null) return const SizedBox.shrink();
    return Scaffold(
      appBar: AppBar(
        title: const Text('Hospital ERP'),
        actions: [
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout),
            onPressed: () => context.read<AuthController>().logout(),
          ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Semantics(
              header: true,
              child: Text(
                'Welcome, ${user.firstName}',
                style: Theme.of(context).textTheme.headlineSmall,
              ),
            ),
            const SizedBox(height: 4),
            Text(user.email),
            const SizedBox(height: 16),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Your access',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 8),
                    if (auth.grants.isEmpty)
                      const Text('No roles are assigned to your account yet.')
                    else
                      for (final g in auth.grants)
                        Text(
                          '• ${g.roleKey} — ${g.organizationWide
                              ? 'entire platform'
                              : g.facilityCount > 0
                              ? '${g.facilityCount} facilit${g.facilityCount == 1 ? 'y' : 'ies'}'
                              : 'one organization'}',
                        ),
                    const SizedBox(height: 8),
                    Text(
                      '${auth.permissions.length} permissions granted',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ),
            if (user.userType == 'patient') ...[
              const SizedBox(height: 12),
              const NextAppointmentCard(),
              const SizedBox(height: 12),
              Card(
                child: ListTile(
                  key: const Key('open-profile'),
                  leading: const Icon(Icons.person_outline),
                  title: const Text('My profile'),
                  subtitle: const Text(
                    'Personal details, emergency contacts and documents',
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/profile'),
                ),
              ),
            ],
            const SizedBox(height: 12),
            const _ConnectivityCard(),
          ],
        ),
      ),
    );
  }
}

class _ConnectivityCard extends StatefulWidget {
  const _ConnectivityCard();

  @override
  State<_ConnectivityCard> createState() => _ConnectivityCardState();
}

class _ConnectivityCardState extends State<_ConnectivityCard> {
  late Future<ApiResponse> _future = _load();

  Future<ApiResponse> _load() => context.read<ApiClient>().get('/api/v1');

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: FutureBuilder<ApiResponse>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return Semantics(
                liveRegion: true,
                child: Row(
                  children: [
                    SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                    SizedBox(width: 12),
                    Text('Checking server…'),
                  ],
                ),
              );
            }
            if (snap.hasError) {
              return ErrorView(
                title: 'Cannot reach the server',
                error: snap.error!,
                onRetry: () => setState(() {
                  _future = _load();
                }),
              );
            }
            final data = snap.data!.asMap;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Server', style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Icon(
                      Icons.check_circle,
                      color: Theme.of(context).colorScheme.primary,
                      size: 18,
                    ),
                    const SizedBox(width: 8),
                    Text('Connected · API ${data['version']}'),
                  ],
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
