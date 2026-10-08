import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/network/api_exception.dart';
import '../../core/widgets/app_widgets.dart';
import '../patient/patient_repository.dart';
import 'appointment_models.dart';
import 'appointment_repository.dart';
import 'appointment_widgets.dart';

/// One appointment of the signed-in patient: when, who, where and what happens next. The id comes from the list the server
/// built for THIS patient; if it were ever tampered with, the server answers 404 and the screen says it cannot be found.
class AppointmentDetailScreen extends StatefulWidget {
  const AppointmentDetailScreen({super.key, required this.appointmentId});
  final String appointmentId;

  @override
  State<AppointmentDetailScreen> createState() =>
      _AppointmentDetailScreenState();
}

class _AppointmentDetailScreenState extends State<AppointmentDetailScreen> {
  late Future<SelfAppointment> _future = _load();

  Future<SelfAppointment> _load() =>
      context.read<AppointmentRepository>().appointment(widget.appointmentId);

  Future<void> _refresh() async {
    final next = _load();
    setState(() {
      _future = next;
    });
    await next.then((_) {}, onError: (_) {});
  }

  Future<void> _call(String phone) async {
    final messenger = ScaffoldMessenger.of(context);
    final opener = context.read<UrlOpener>();
    final opened = await opener.open(Uri(scheme: 'tel', path: phone));
    if (!opened) {
      messenger.showSnackBar(
        const SnackBar(content: Text('Could not start the call.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Appointment')),
      body: SafeArea(
        child: FutureBuilder<SelfAppointment>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const ListSkeleton(count: 2);
            }
            if (snap.hasError) {
              final notFound =
                  snap.error is ApiException &&
                  (snap.error as ApiException).status == 404;
              return ErrorView(
                title: notFound
                    ? 'Appointment not found'
                    : 'Could not load the appointment',
                error: snap.error!,
                onRetry: notFound ? null : _refresh,
              );
            }
            final a = snap.data!;
            final text = Theme.of(context).textTheme;
            return RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(16),
                children: [
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              DateTile(
                                localDate: a.localDate,
                                muted: !a.status.isActive,
                              ),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Semantics(
                                      header: true,
                                      child: Text(
                                        a.whenText,
                                        key: const Key('detail-when'),
                                        style: text.titleLarge?.copyWith(
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                    Text(a.typeLabel, style: text.bodyMedium),
                                  ],
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          AppointmentStatusChip(status: a.status),
                          const SizedBox(height: 8),
                          Text(
                            a.cancellationText ?? a.status.hint,
                            key: const Key('detail-hint'),
                            style: text.bodyMedium,
                          ),
                        ],
                      ),
                    ),
                  ),
                  _Section(title: 'Doctor', children: [Text(a.providerText)]),
                  _Section(
                    title: 'Where',
                    children: [
                      Text(
                        a.place.facility,
                        style: text.bodyLarge?.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (a.place.department.isNotEmpty)
                        Text(a.place.department),
                      if (a.place.address != null) ...[
                        const SizedBox(height: 4),
                        Text(a.place.address!, style: text.bodySmall),
                      ],
                      if (a.place.phone != null) ...[
                        const SizedBox(height: 8),
                        AppButton(
                          key: const Key('call-hospital'),
                          label: 'Call ${a.place.phone}',
                          secondary: true,
                          onPressed: () => _call(a.place.phone!),
                        ),
                      ],
                    ],
                  ),
                  if (a.reason != null)
                    _Section(
                      title: 'Reason for visit',
                      children: [Text(a.reason!)],
                    ),
                  if (a.rescheduledToId != null)
                    _Section(
                      title: 'New time',
                      children: [
                        const Text('This appointment was moved.'),
                        const SizedBox(height: 8),
                        AppButton(
                          key: const Key('open-new-appointment'),
                          label: 'See the new appointment',
                          secondary: true,
                          onPressed: () => context.pushReplacement(
                            '/appointments/${a.rescheduledToId}',
                          ),
                        ),
                      ],
                    ),
                  if (a.status.isActive)
                    Padding(
                      padding: const EdgeInsets.only(top: 16),
                      child: Text(
                        'Need to change or cancel? Please call the hospital — changes from the app are coming soon.',
                        style: text.bodySmall,
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text('Reference ${a.number}', style: text.bodySmall),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            ...children,
          ],
        ),
      ),
    ),
  );
}
