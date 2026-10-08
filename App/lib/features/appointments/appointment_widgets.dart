import 'package:flutter/material.dart';

import 'appointment_models.dart';

/// Status as text + icon + colour (never colour alone), the same words the web application uses.
class AppointmentStatusChip extends StatelessWidget {
  const AppointmentStatusChip({super.key, required this.status});
  final AppointmentStatus status;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final (bg, fg, icon) = switch (status) {
      AppointmentStatus.scheduled => (
        scheme.secondaryContainer,
        scheme.onSecondaryContainer,
        Icons.schedule,
      ),
      AppointmentStatus.confirmed => (
        scheme.primaryContainer,
        scheme.onPrimaryContainer,
        Icons.check_circle_outline,
      ),
      AppointmentStatus.checkedIn || AppointmentStatus.inProgress => (
        scheme.tertiaryContainer,
        scheme.onTertiaryContainer,
        Icons.directions_walk,
      ),
      AppointmentStatus.completed => (
        scheme.surfaceContainerHighest,
        scheme.onSurfaceVariant,
        Icons.done_all,
      ),
      AppointmentStatus.cancelled || AppointmentStatus.noShow => (
        scheme.errorContainer,
        scheme.onErrorContainer,
        Icons.event_busy,
      ),
      AppointmentStatus.rescheduled => (
        scheme.surfaceContainerHighest,
        scheme.onSurfaceVariant,
        Icons.update,
      ),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: fg),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              status.label,
              softWrap: true,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: fg,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// A calendar "tile": the day number over the month, so a list can be scanned by date.
class DateTile extends StatelessWidget {
  const DateTile({super.key, required this.localDate, this.muted = false});
  final String localDate;
  final bool muted;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final parts = localDate.split('-');
    final day = parts.length == 3 ? int.tryParse(parts[2])?.toString() : null;
    final month = parts.length == 3
        ? formatClinicDay(localDate).split(' ').last
        : '';
    return ExcludeSemantics(
      child: Container(
        width: 52,
        padding: const EdgeInsets.symmetric(vertical: 8),
        decoration: BoxDecoration(
          color: muted
              ? scheme.surfaceContainerHighest
              : scheme.primaryContainer,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              day ?? '–',
              style: Theme.of(context).textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w700,
                color: muted
                    ? scheme.onSurfaceVariant
                    : scheme.onPrimaryContainer,
              ),
            ),
            Text(
              month.toUpperCase(),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: muted
                    ? scheme.onSurfaceVariant
                    : scheme.onPrimaryContainer,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class AppointmentCard extends StatelessWidget {
  const AppointmentCard({super.key, required this.appointment, this.onTap});
  final SelfAppointment appointment;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final a = appointment;
    final text = Theme.of(context).textTheme;
    return Semantics(
      container: true,
      button: onTap != null,
      label:
          '${a.typeLabel} ${a.whenText}, ${a.providerText}, ${a.place.department} ${a.place.facility}, ${a.status.label}',
      excludeSemantics: true,
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                DateTile(localDate: a.localDate, muted: !a.status.isActive),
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
                      const SizedBox(height: 2),
                      Text(
                        a.providerText,
                        style: text.bodyMedium,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      Text(
                        [
                          a.place.department,
                          a.place.facility,
                        ].where((s) => s.isNotEmpty).join(' · '),
                        style: text.bodySmall,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const SizedBox(height: 8),
                      AppointmentStatusChip(status: a.status),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class VisitCard extends StatelessWidget {
  const VisitCard({super.key, required this.visit});
  final VisitSummary visit;

  @override
  Widget build(BuildContext context) {
    final v = visit;
    final text = Theme.of(context).textTheme;
    return Semantics(
      container: true,
      label:
          'Visit ${v.dateText}, ${v.department} ${v.facility}${v.providerName == null ? '' : ', ${v.providerName}'}, ${v.statusLabel}',
      excludeSemantics: true,
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              DateTile(localDate: v.date, muted: true),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      v.providerName ?? 'Outpatient visit',
                      style: text.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    Text(
                      [
                        v.department,
                        v.facility,
                      ].where((s) => s.isNotEmpty).join(' · '),
                      style: text.bodySmall,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${v.statusLabel} · ${v.viaAppointment ? 'Appointment' : 'Walk-in'}',
                      style: text.bodySmall,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Placeholder rows shown while a list loads (never a blank screen). Gently pulses; honours reduced motion.
class ListSkeleton extends StatefulWidget {
  const ListSkeleton({super.key, this.count = 3});
  final int count;

  @override
  State<ListSkeleton> createState() => _ListSkeletonState();
}

class _ListSkeletonState extends State<ListSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduce = MediaQuery.of(context).disableAnimations;
    if (reduce) {
      _c.stop();
    } else if (!_c.isAnimating) {
      _c.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    Widget bar(double w, double h) => Container(
      width: w,
      height: h,
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(6),
      ),
    );
    return Semantics(
      liveRegion: true,
      label: 'Loading',
      child: ExcludeSemantics(
        child: FadeTransition(
          opacity: Tween(begin: 0.45, end: 1.0).animate(_c),
          child: ListView(
            physics: const NeverScrollableScrollPhysics(),
            padding: const EdgeInsets.all(16),
            children: [
              for (var i = 0; i < widget.count; i++)
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Row(
                      children: [
                        bar(52, 58),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              bar(80, 16),
                              const SizedBox(height: 8),
                              bar(double.infinity, 12),
                              const SizedBox(height: 6),
                              bar(160, 12),
                              const SizedBox(height: 10),
                              bar(90, 22),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
