// Models for the signed-in PATIENT's own appointments and visits (`/api/v1/me/appointments`, `/api/v1/me/visits`).
// The API answers with a deliberately narrow shape — no internal notes, staff ids, history or cancellation comments —
// and the app never sends a patient id: the server resolves the patient from the login.

String? _s(Object? v) => v is String && v.isNotEmpty ? v : null;
Map<String, dynamic> _m(Object? v) =>
    v is Map ? v.cast<String, dynamic>() : const {};

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/// "Mon, 5 Oct" from the hospital's calendar date `YYYY-MM-DD` (no time-zone conversion: it is the clinic's own date).
String formatClinicDay(String localDate) {
  final p = localDate.split('-');
  if (p.length != 3) return localDate;
  final y = int.tryParse(p[0]);
  final m = int.tryParse(p[1]);
  final d = int.tryParse(p[2]);
  if (y == null || m == null || d == null || m < 1 || m > 12) return localDate;
  final weekday = DateTime.utc(y, m, d).weekday; // 1 = Monday
  return '${_weekdays[weekday - 1]}, $d ${_months[m - 1]}';
}

/// "9:30 AM" from `HH:MM`.
String formatClinicTime(String hhmm) {
  final p = hhmm.split(':');
  if (p.length != 2) return hhmm;
  final h = int.tryParse(p[0]);
  final m = int.tryParse(p[1]);
  if (h == null || m == null) return hhmm;
  final suffix = h >= 12 ? 'PM' : 'AM';
  return '${((h + 11) % 12) + 1}:${m.toString().padLeft(2, '0')} $suffix';
}

enum AppointmentStatus {
  scheduled('Scheduled'),
  confirmed('Confirmed'),
  checkedIn('Checked in'),
  inProgress('In progress'),
  completed('Completed'),
  cancelled('Cancelled'),
  noShow('Missed'),
  rescheduled('Rescheduled');

  const AppointmentStatus(this.label);
  final String label;

  static AppointmentStatus parse(String? code) => switch (code) {
    'scheduled' => scheduled,
    'confirmed' => confirmed,
    'checked_in' => checkedIn,
    'in_progress' => inProgress,
    'completed' => completed,
    'cancelled' => cancelled,
    'no_show' => noShow,
    'rescheduled' => rescheduled,
    _ => scheduled,
  };

  /// Still ahead of the patient or happening now.
  bool get isActive => switch (this) {
    scheduled || confirmed || checkedIn || inProgress => true,
    _ => false,
  };

  /// A short, plain sentence about what happens next — shown under the status.
  String get hint => switch (this) {
    scheduled => 'Waiting for the hospital to confirm.',
    confirmed => 'Confirmed. Please arrive 10 minutes early.',
    checkedIn => 'You are checked in. The doctor will call you shortly.',
    inProgress => 'Your consultation is in progress.',
    completed => 'This visit is complete.',
    cancelled => 'This appointment was cancelled.',
    noShow => 'You did not attend this appointment.',
    rescheduled => 'This appointment was moved to a new time.',
  };
}

class AppointmentPlace {
  const AppointmentPlace({
    required this.facility,
    required this.department,
    this.address,
    this.phone,
  });

  final String facility;
  final String department;
  final String? address;
  final String? phone;
}

class SelfAppointment {
  const SelfAppointment({
    required this.id,
    required this.number,
    required this.status,
    required this.type,
    required this.localDate,
    required this.startTime,
    required this.place,
    this.reason,
    this.providerName,
    this.providerDesignation,
    this.checkedInAt,
    this.cancelledBy,
    this.rescheduledToId,
  });

  factory SelfAppointment.fromJson(Map<String, dynamic> j) {
    final provider = _m(j['provider']);
    final facility = _m(j['facility']);
    final department = _m(j['department']);
    return SelfAppointment(
      id: j['id'] as String,
      number: (j['number'] as String?) ?? '',
      status: AppointmentStatus.parse(j['status'] as String?),
      type: (j['type'] as String?) ?? 'consultation',
      localDate: (j['localDate'] as String?) ?? '',
      startTime: (j['startTime'] as String?) ?? '',
      reason: _s(j['reason']),
      providerName: _s(provider['displayName']),
      providerDesignation: _s(provider['designation']),
      place: AppointmentPlace(
        facility: _s(facility['name']) ?? 'Hospital',
        department: _s(department['name']) ?? '',
        address: _addressLine(facility['address']),
        phone: _s(facility['phone']),
      ),
      checkedInAt: _s(j['checkedInAt']),
      cancelledBy: _s(j['cancelledBy']),
      rescheduledToId: _s(j['rescheduledToId']),
    );
  }

  final String id;
  final String number;
  final AppointmentStatus status;
  final String type;
  final String localDate;
  final String startTime;
  final String? reason;
  final String? providerName;
  final String? providerDesignation;
  final AppointmentPlace place;
  final String? checkedInAt;
  final String? cancelledBy;
  final String? rescheduledToId;

  String get typeLabel => switch (type) {
    'follow_up' => 'Follow-up',
    'review' => 'Review',
    'other' => 'Appointment',
    _ => 'Consultation',
  };
  String get whenText =>
      '${formatClinicDay(localDate)} · ${formatClinicTime(startTime)}';
  String get providerText => providerName == null
      ? 'Doctor to be confirmed'
      : (providerDesignation == null
            ? providerName!
            : '$providerName · $providerDesignation');

  /// Who cancelled, in words the patient understands (the staff comment is never sent to the app).
  String? get cancellationText => switch (cancelledBy) {
    'patient' => 'Cancelled by you.',
    'hospital' => 'Cancelled by the hospital.',
    _ => null,
  };
}

String? _addressLine(Object? raw) {
  final a = _m(raw);
  final parts = [
    a['line1'],
    a['line2'],
    a['city'],
    a['state'],
    a['postalCode'],
  ].map(_s).whereType<String>().toList();
  return parts.isEmpty ? null : parts.join(', ');
}

class VisitSummary {
  const VisitSummary({
    required this.id,
    required this.number,
    required this.status,
    required this.date,
    required this.facility,
    required this.department,
    required this.viaAppointment,
    this.providerName,
  });

  factory VisitSummary.fromJson(Map<String, dynamic> j) => VisitSummary(
    id: j['id'] as String,
    number: (j['number'] as String?) ?? '',
    status: (j['status'] as String?) ?? 'completed',
    date: (j['date'] as String?) ?? '',
    facility: _s(_m(j['facility'])['name']) ?? 'Hospital',
    department: _s(_m(j['department'])['name']) ?? '',
    providerName: _s(_m(j['provider'])['displayName']),
    viaAppointment: j['type'] == 'appointment',
  );

  final String id;
  final String number;
  final String status;
  final String date;
  final String facility;
  final String department;
  final String? providerName;
  final bool viaAppointment;

  String get statusLabel =>
      status == 'in_consultation' ? 'In consultation' : 'Completed';
  String get dateText => formatClinicDay(date);
}

/// One page of a list plus the server's totals.
class PageResult<T> {
  const PageResult({
    required this.items,
    required this.page,
    required this.totalPages,
    required this.total,
  });

  final List<T> items;
  final int page;
  final int totalPages;
  final int total;
  bool get hasMore => page < totalPages;
}
