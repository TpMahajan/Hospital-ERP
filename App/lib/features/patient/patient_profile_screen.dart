import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/network/api_exception.dart';
import '../../core/widgets/app_widgets.dart';
import 'patient_models.dart';
import 'patient_repository.dart';

typedef _Loaded = ({
  PatientProfile profile,
  List<PatientDocumentInfo>? documents,
});

/// "My profile": identity, contact, identification (masked), emergency contacts, insurance reference, medical
/// information and basic documents of the signed-in patient. Read-only in Phase 2.
class PatientProfileScreen extends StatefulWidget {
  const PatientProfileScreen({super.key});

  @override
  State<PatientProfileScreen> createState() => _PatientProfileScreenState();
}

class _PatientProfileScreenState extends State<PatientProfileScreen> {
  late Future<_Loaded> _future = _load();

  Future<_Loaded> _load() async {
    final repo = context.read<PatientRepository>();
    final profile = await repo.profile();
    List<PatientDocumentInfo>? docs;
    try {
      docs = await repo.documents();
    } on ApiException catch (e) {
      // Documents are optional for the screen: a role without record access simply shows none.
      if (e.status != 403 && e.status != 404) rethrow;
    }
    return (profile: profile, documents: docs);
  }

  Future<void> _refresh() async {
    final next = _load();
    setState(() {
      _future = next;
    });
    await next.then((_) {}, onError: (_) {});
  }

  Future<void> _open(PatientDocumentInfo doc) async {
    final messenger = ScaffoldMessenger.of(context);
    final repo = context.read<PatientRepository>();
    final opener = context.read<UrlOpener>();
    try {
      final uri = await repo.documentUrl(doc.id);
      final opened = await opener.open(uri);
      if (!opened) {
        messenger.showSnackBar(
          const SnackBar(content: Text('No app can open this document.')),
        );
      }
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('My profile')),
      body: SafeArea(
        child: FutureBuilder<_Loaded>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return Semantics(
                liveRegion: true,
                child: const Center(child: CircularProgressIndicator()),
              );
            }
            if (snap.hasError) {
              return Padding(
                padding: const EdgeInsets.all(16),
                child: ErrorView(
                  title: 'Could not load your profile',
                  error: snap.error!,
                  onRetry: _refresh,
                ),
              );
            }
            final p = snap.data!.profile;
            final docs = snap.data!.documents;
            return RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Semantics(
                    header: true,
                    child: Text(
                      p.displayName,
                      style: Theme.of(context).textTheme.headlineSmall,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'MRN ${p.mrn} · ${p.genderLabel}${p.ageText == null ? '' : ' · ${p.ageText}'}',
                    key: const Key('patient-identity-line'),
                  ),
                  if (p.alerts.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    _Section(
                      title: 'Alerts',
                      children: [for (final a in p.alerts) Text('• $a')],
                    ),
                  ],
                  _Section(
                    title: 'Personal information',
                    children: [
                      _Row('Date of birth', p.dobText),
                      _Row('Blood group', p.bloodGroup ?? '—'),
                      _Row('Status', p.status),
                    ],
                  ),
                  _Section(
                    title: 'Contact',
                    children: [
                      _Row('Mobile', p.mobile ?? '—'),
                      if (p.alternatePhone != null)
                        _Row('Alternate', p.alternatePhone!),
                      _Row('E-mail', p.email ?? '—'),
                      _Row('Address', p.address.isEmpty ? '—' : p.address),
                    ],
                  ),
                  _Section(
                    title: 'Identification',
                    children: p.identifiers.isEmpty
                        ? const [Text('None recorded.')]
                        : [
                            for (final i in p.identifiers)
                              _Row(i.typeLabel, i.value),
                          ],
                  ),
                  _Section(
                    title: 'Emergency contacts',
                    children: p.emergencyContacts.isEmpty
                        ? const [Text('No emergency contact recorded.')]
                        : [
                            for (final c in p.emergencyContacts)
                              ListTile(
                                contentPadding: EdgeInsets.zero,
                                title: Text(c.name),
                                subtitle: Text(
                                  '${c.relationshipLabel} · ${c.phone}',
                                ),
                              ),
                          ],
                  ),
                  if (p.insurance.isNotEmpty)
                    _Section(
                      title: 'Insurance',
                      children: [for (final i in p.insurance) Text(i)],
                    ),
                  _Section(
                    title: 'Medical information',
                    children: [
                      if (p.allergies.isEmpty &&
                          p.conditions.isEmpty &&
                          p.emergencyNotes == null)
                        const Text('Nothing recorded.'),
                      for (final a in p.allergies)
                        Text(
                          'Allergy: ${a.substance}${a.severity == 'unknown' ? '' : ' (${a.severity})'}',
                        ),
                      for (final c in p.conditions) Text('Condition: $c'),
                      if (p.emergencyNotes != null) Text(p.emergencyNotes!),
                    ],
                  ),
                  if (docs != null)
                    _Section(
                      title: 'Documents',
                      children: docs.isEmpty
                          ? const [Text('No documents yet.')]
                          : [
                              for (final d in docs)
                                ListTile(
                                  key: Key('doc-${d.id}'),
                                  contentPadding: EdgeInsets.zero,
                                  leading: const Icon(
                                    Icons.description_outlined,
                                  ),
                                  title: Text(d.title),
                                  subtitle: Text(
                                    '${d.classification.replaceAll('_', ' ')} · ${d.sizeText}',
                                  ),
                                  trailing: const Icon(Icons.open_in_new),
                                  onTap: () => _open(d),
                                ),
                            ],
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

class _Row extends StatelessWidget {
  const _Row(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 2),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 110,
          child: Text(label, style: Theme.of(context).textTheme.bodySmall),
        ),
        Expanded(child: Text(value)),
      ],
    ),
  );
}
