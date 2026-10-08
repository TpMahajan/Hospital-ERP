import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/widgets/resume_refresh.dart';
import 'appointment_models.dart';
import 'appointment_repository.dart';
import 'appointment_widgets.dart';

/// Home-screen preview of the patient's next appointment, with a way into the full list. Its loading, empty and error
/// states are all compact so a hiccup here never takes over the home screen.
class NextAppointmentCard extends StatefulWidget {
  const NextAppointmentCard({super.key});

  @override
  State<NextAppointmentCard> createState() => _NextAppointmentCardState();
}

class _NextAppointmentCardState extends State<NextAppointmentCard> {
  late Future<PageResult<SelfAppointment>> _future = _load();
  // The last good answer stays on screen while a newer one loads (app resume): no spinner flash, and a failed refresh
  // never replaces it with an error.
  PageResult<SelfAppointment>? _last;
  DateTime? _loadedAt;

  Future<PageResult<SelfAppointment>> _load() => context
      .read<AppointmentRepository>()
      .appointments(upcoming: true, limit: 1)
      .then((r) {
        _last = r;
        _loadedAt = DateTime.now();
        return r;
      });

  void _refreshIfStale() {
    final at = _loadedAt;
    if (at == null ||
        DateTime.now().difference(at) < const Duration(minutes: 1)) {
      return;
    }
    setState(() => _future = _load());
  }

  @override
  Widget build(BuildContext context) {
    return ResumeRefresh(
      onResume: _refreshIfStale,
      child: FutureBuilder<PageResult<SelfAppointment>>(
        future: _future,
        builder: (context, snap) {
          final text = Theme.of(context).textTheme;
          final data = snap.data ?? _last;
          Widget body;
          if (data == null && snap.connectionState != ConnectionState.done) {
            body = Semantics(
              liveRegion: true,
              child: const Row(
                children: [
                  SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  SizedBox(width: 12),
                  Expanded(child: Text('Loading your next appointment…')),
                ],
              ),
            );
          } else if (data == null) {
            body = Row(
              children: [
                const Expanded(
                  child: Text('Could not load your appointments.'),
                ),
                TextButton(
                  onPressed: () => setState(() {
                    _future = _load();
                  }),
                  child: const Text('Retry'),
                ),
              ],
            );
          } else if (data.items.isEmpty) {
            body = const Text('You have no upcoming appointments.');
          } else {
            final a = data.items.first;
            body = InkWell(
              key: const Key('next-appointment'),
              onTap: () => context.push('/appointments/${a.id}'),
              child: Row(
                children: [
                  DateTile(localDate: a.localDate),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          formatClinicTime(a.startTime),
                          style: text.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        Text(
                          a.providerText,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                        Text(
                          a.place.facility,
                          style: text.bodySmall,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        const SizedBox(height: 6),
                        AppointmentStatusChip(status: a.status),
                      ],
                    ),
                  ),
                  const Icon(Icons.chevron_right),
                ],
              ),
            );
          }
          return Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Next appointment', style: text.titleMedium),
                  const SizedBox(height: 10),
                  body,
                  const SizedBox(height: 4),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      key: const Key('all-appointments'),
                      onPressed: () => context.push('/appointments'),
                      child: const Text('All appointments & visits'),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
