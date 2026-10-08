// Models for the signed-in PATIENT's own record (`GET /api/v1/me/patient`). The record is resolved by the server from
// the login — the app never sends, stores or trusts a patient id for authorization.

String? _s(Object? v) => v is String && v.isNotEmpty ? v : null;

class EmergencyContact {
  const EmergencyContact({
    required this.name,
    required this.relationship,
    required this.phone,
    required this.kind,
    this.alternatePhone,
    required this.priority,
  });

  factory EmergencyContact.fromJson(Map<String, dynamic> j) => EmergencyContact(
    name: j['name'] as String,
    relationship: (j['relationship'] as String?) ?? 'other',
    phone: j['phone'] as String,
    kind: (j['kind'] as String?) ?? 'emergency',
    alternatePhone: _s(j['alternatePhone']),
    priority: (j['priority'] as num?)?.toInt() ?? 1,
  );

  final String name;
  final String relationship;
  final String phone;
  final String kind;
  final String? alternatePhone;
  final int priority;

  String get relationshipLabel => relationship.isEmpty
      ? ''
      : '${relationship[0].toUpperCase()}${relationship.substring(1)}';
}

class PatientIdentifier {
  const PatientIdentifier({
    required this.type,
    required this.value,
    required this.masked,
  });

  factory PatientIdentifier.fromJson(Map<String, dynamic> j) =>
      PatientIdentifier(
        type: j['type'] as String,
        value: j['value'] as String,
        masked: (j['masked'] as bool?) ?? true,
      );

  final String type;
  final String value;
  final bool masked;

  String get typeLabel => type.replaceAll('_', ' ');
}

class Allergy {
  const Allergy({
    required this.substance,
    required this.severity,
    this.reaction,
  });

  factory Allergy.fromJson(Map<String, dynamic> j) => Allergy(
    substance: j['substance'] as String,
    severity: (j['severity'] as String?) ?? 'unknown',
    reaction: _s(j['reaction']),
  );

  final String substance;
  final String severity;
  final String? reaction;
}

class PatientProfile {
  const PatientProfile({
    required this.id,
    required this.mrn,
    required this.status,
    required this.displayName,
    required this.gender,
    required this.dateOfBirth,
    required this.dobPrecision,
    required this.ageText,
    required this.bloodGroup,
    required this.mobile,
    required this.alternatePhone,
    required this.email,
    required this.address,
    required this.identifiers,
    required this.emergencyContacts,
    required this.insurance,
    required this.allergies,
    required this.alerts,
    required this.conditions,
    required this.emergencyNotes,
  });

  factory PatientProfile.fromJson(Map<String, dynamic> j) {
    Map<String, dynamic> map(Object? v) =>
        (v as Map?)?.cast<String, dynamic>() ?? const {};
    List<Map<String, dynamic>> list(Object? v) => ((v as List?) ?? const [])
        .map((e) => (e as Map).cast<String, dynamic>())
        .toList();
    final contact = map(j['contact']);
    final address = map(contact['address']);
    final medical = map(j['medical']);
    final age = map(j['age']);
    return PatientProfile(
      id: j['id'] as String,
      mrn: j['mrn'] as String,
      status: (j['status'] as String?) ?? 'active',
      displayName: (j['displayName'] as String?) ?? '',
      gender: (j['gender'] as String?) ?? '',
      dateOfBirth: _s(j['dateOfBirth']),
      dobPrecision: (j['dobPrecision'] as String?) ?? 'unknown',
      ageText: _s(age['display']),
      bloodGroup: _s(j['bloodGroup']),
      mobile: _s(contact['mobile']),
      alternatePhone: _s(contact['alternatePhone']),
      email: _s(contact['email']),
      address: [
        address['line1'],
        address['line2'],
        address['city'],
        address['state'],
        address['postalCode'],
        address['country'],
      ].whereType<String>().where((s) => s.isNotEmpty).join(', '),
      identifiers: list(
        j['identifiers'],
      ).map(PatientIdentifier.fromJson).toList(),
      emergencyContacts:
          (list(j['emergencyContacts']).map(EmergencyContact.fromJson).toList()
            ..sort((a, b) => a.priority.compareTo(b.priority))),
      insurance: list(j['insurance'])
          .map(
            (i) => [
              i['provider'],
              i['policyNumber'],
            ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
          )
          .where((s) => s.isNotEmpty)
          .toList(),
      allergies: list(
        medical['allergies'],
      ).where((a) => a['status'] != 'inactive').map(Allergy.fromJson).toList(),
      alerts: list(medical['alerts']).map((a) => a['text'] as String).toList(),
      conditions: list(
        medical['conditions'],
      ).map((c) => c['text'] as String).toList(),
      emergencyNotes: _s(medical['emergencyNotes']),
    );
  }

  final String id;
  final String mrn;
  final String status;
  final String displayName;
  final String gender;
  final String? dateOfBirth;
  final String dobPrecision;
  final String? ageText;
  final String? bloodGroup;
  final String? mobile;
  final String? alternatePhone;
  final String? email;
  final String address;
  final List<PatientIdentifier> identifiers;
  final List<EmergencyContact> emergencyContacts;
  final List<String> insurance;
  final List<Allergy> allergies;
  final List<String> alerts;
  final List<String> conditions;
  final String? emergencyNotes;

  String get genderLabel => gender.isEmpty
      ? '—'
      : '${gender[0].toUpperCase()}${gender.substring(1).replaceAll('_', ' ')}';
  String get dobText => dobPrecision == 'unknown' || dateOfBirth == null
      ? 'Unknown'
      : (dobPrecision == 'approximate'
            ? '$dateOfBirth (approximate)'
            : dateOfBirth!);
}

class PatientDocumentInfo {
  const PatientDocumentInfo({
    required this.id,
    required this.title,
    required this.filename,
    required this.classification,
    required this.size,
    required this.createdAt,
  });

  factory PatientDocumentInfo.fromJson(Map<String, dynamic> j) =>
      PatientDocumentInfo(
        id: j['id'] as String,
        title: _s(j['title']) ?? (j['filename'] as String),
        filename: j['filename'] as String,
        classification: (j['classification'] as String?) ?? 'other',
        size: (j['size'] as num?)?.toInt() ?? 0,
        createdAt: _s(j['createdAt']),
      );

  final String id;
  final String title;
  final String filename;
  final String classification;
  final int size;
  final String? createdAt;

  String get sizeText => size >= 1024 * 1024
      ? '${(size / 1024 / 1024).toStringAsFixed(1)} MB'
      : '${(size / 1024).ceil()} KB';
}
