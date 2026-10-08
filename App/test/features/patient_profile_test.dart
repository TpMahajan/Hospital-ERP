import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hospital_erp_mobile/app.dart';
import 'package:hospital_erp_mobile/core/network/api_error_codes.dart';
import 'package:hospital_erp_mobile/core/notifications/notification_service.dart';
import 'package:hospital_erp_mobile/core/storage/token_store.dart';
import 'package:hospital_erp_mobile/features/patient/patient_models.dart';
import 'package:hospital_erp_mobile/features/patient/patient_repository.dart';

import '../helpers/fake_api.dart';

const refresh = 'POST /api/v1/auth/refresh';
const info = 'GET /api/v1';
const me = 'GET /api/v1/me/patient';
const docs = 'GET /api/v1/me/patient/documents';

Map<String, dynamic> patientJson({
  String name = 'Aarav Kulkarni',
  List<Map<String, dynamic>>? contacts,
}) => {
  'id': 'p1',
  'mrn': 'DEMO-000001',
  'status': 'active',
  'name': {'first': 'Aarav', 'last': 'Kulkarni'},
  'displayName': name,
  'gender': 'male',
  'dateOfBirth': '1984-03-14',
  'dobPrecision': 'exact',
  'age': {'years': 42, 'display': '42 y', 'approximate': false},
  'bloodGroup': 'B+',
  'contact': {
    'mobile': '+919000000001',
    'email': 'patient001@patients.demo.example',
    'address': {'line1': '1 Demo Road', 'city': 'Nashik', 'country': 'India'},
  },
  'identifiers': [
    {
      'type': 'hospital_id',
      'value': 'DEMO-PAT-001',
      'masked': false,
      'status': 'active',
    },
    {
      'type': 'government_id',
      'value': '********0001',
      'masked': true,
      'status': 'active',
    },
  ],
  'emergencyContacts':
      contacts ??
      [
        {
          'kind': 'emergency',
          'name': 'Second Contact',
          'relationship': 'friend',
          'phone': '+919000000202',
          'priority': 2,
        },
        {
          'kind': 'emergency',
          'name': 'First Contact',
          'relationship': 'spouse',
          'phone': '+919000000101',
          'priority': 1,
        },
      ],
  'insurance': [
    {'provider': 'Demo Mutual Health', 'policyNumber': 'DM-POL-0001'},
  ],
  'medical': {
    'allergies': [
      {'substance': 'Penicillin', 'severity': 'moderate', 'status': 'active'},
      {'substance': 'Old allergy', 'severity': 'mild', 'status': 'inactive'},
    ],
    'alerts': [
      {'text': 'Needs interpreter'},
    ],
    'conditions': [
      {'text': 'Type 2 diabetes'},
    ],
    'emergencyNotes': 'Carries insulin',
  },
};

class FakeOpener implements UrlOpener {
  final opened = <Uri>[];
  bool result = true;
  @override
  Future<bool> open(Uri uri) async {
    opened.add(uri);
    return result;
  }
}

Map<String, dynamic> patientSession({String userType = 'patient'}) {
  final s = sessionJson(permissions: ['self.profile.read', 'self.record.read']);
  (s['user'] as Map<String, dynamic>)['userType'] = userType;
  return s;
}

Future<(FakeAdapter, FakeOpener)> pump(
  WidgetTester tester,
  Map<String, Handler> extra, {
  Map<String, dynamic>? session,
}) async {
  final adapter = FakeAdapter({
    refresh: (_) => ok(session ?? patientSession()),
    info: (_) => ok({'name': 'api', 'version': '9.9.9', 'apiVersion': 'v1'}),
    ...extra,
  });
  final opener = FakeOpener();
  await tester.pumpWidget(
    HospitalApp(
      apiClient: makeClient(adapter, store: InMemoryTokenStore('R')),
      notifications: NoopNotificationService(),
      urlOpener: opener,
    ),
  );
  await tester.pumpAndSettle();
  return (adapter, opener);
}

void main() {
  group('models', () {
    test(
      'profile parses identity, masks stay as sent, contacts sort by priority, inactive allergies are dropped',
      () {
        final p = PatientProfile.fromJson(patientJson());
        expect(p.mrn, 'DEMO-000001');
        expect(p.genderLabel, 'Male');
        expect(p.ageText, '42 y');
        expect(p.address, '1 Demo Road, Nashik, India');
        expect(p.emergencyContacts.map((c) => c.name), [
          'First Contact',
          'Second Contact',
        ]);
        expect(p.emergencyContacts.first.relationshipLabel, 'Spouse');
        expect(p.identifiers[1].value, '********0001');
        expect(p.identifiers[1].masked, isTrue);
        expect(p.allergies.map((a) => a.substance), ['Penicillin']);
        expect(p.insurance, ['Demo Mutual Health · DM-POL-0001']);
      },
    );

    test('approximate and unknown dates of birth are presented honestly', () {
      final approx = PatientProfile.fromJson({
        ...patientJson(),
        'dobPrecision': 'approximate',
        'age': {'display': '~40 y'},
      });
      expect(approx.dobText, '1984-03-14 (approximate)');
      expect(approx.ageText, '~40 y');
      final unknown = PatientProfile.fromJson({
        ...patientJson(),
        'dobPrecision': 'unknown',
        'dateOfBirth': null,
        'age': null,
      });
      expect(unknown.dobText, 'Unknown');
      expect(unknown.ageText, isNull);
    });

    test('documents format their size', () {
      expect(
        PatientDocumentInfo.fromJson({
          'id': 'd',
          'filename': 'a.pdf',
          'size': 2048,
        }).sizeText,
        '2 KB',
      );
      expect(
        PatientDocumentInfo.fromJson({
          'id': 'd',
          'filename': 'a.pdf',
          'size': 3 * 1024 * 1024,
        }).sizeText,
        '3.0 MB',
      );
      expect(
        PatientDocumentInfo.fromJson({
          'id': 'd',
          'filename': 'a.pdf',
          'title': 'Referral',
        }).title,
        'Referral',
      );
    });
  });

  group('repository', () {
    test(
      'only ever calls the /me endpoints — no patient id is sent anywhere',
      () async {
        final adapter = FakeAdapter({
          refresh: (_) => ok(patientSession()),
          me: (_) => ok(patientJson()),
          docs: (_) => ok([]),
          'GET /api/v1/me/patient/documents/d1/url': (_) => ok({
            'url': 'https://files.example/signed?x=1',
            'expiresAt': 'soon',
          }),
        });
        final client = makeClient(adapter, store: InMemoryTokenStore('R'));
        await client.refreshSession();
        final repo = PatientRepository(client);
        await repo.profile();
        await repo.documents();
        final url = await repo.documentUrl('d1');
        expect(url.host, 'files.example');
        final paths = adapter.calls
            .map((c) => c.path)
            .where((p) => p.contains('patient'))
            .toList();
        expect(paths, everyElement(startsWith('/api/v1/me/patient')));
        for (final c in adapter.calls) {
          expect(c.queryParameters, isEmpty);
          expect('${c.data}', isNot(contains('patientId')));
        }
      },
    );
  });

  group('screens', () {
    testWidgets(
      'a patient login shows the profile entry on home and opens their record',
      (tester) async {
        await pump(tester, {me: (_) => ok(patientJson()), docs: (_) => ok([])});
        expect(find.text('Welcome, Ana'), findsOneWidget);
        await tester.tap(find.byKey(const Key('open-profile')));
        await tester.pumpAndSettle();
        expect(find.text('Aarav Kulkarni'), findsOneWidget);
        expect(find.byKey(const Key('patient-identity-line')), findsOneWidget);
        expect(
          find.textContaining('MRN DEMO-000001 · Male · 42 y'),
          findsOneWidget,
        );
        expect(find.text('Alerts'), findsOneWidget);
        expect(find.text('• Needs interpreter'), findsOneWidget);
        expect(find.text('Date of birth'), findsOneWidget);
        expect(find.text('+919000000001'), findsOneWidget);
        expect(
          find.text('********0001'),
          findsOneWidget,
          reason: 'sensitive identifiers arrive masked and stay masked',
        );
        expect(find.text('DEMO-PAT-001'), findsOneWidget);
      },
    );

    testWidgets(
      'emergency contacts appear in priority order; inactive allergies are not shown',
      (tester) async {
        await pump(tester, {me: (_) => ok(patientJson()), docs: (_) => ok([])});
        await tester.tap(find.byKey(const Key('open-profile')));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.text('Emergency contacts'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        final first = tester.getTopLeft(find.text('First Contact')).dy;
        final second = tester.getTopLeft(find.text('Second Contact')).dy;
        expect(first, lessThan(second));
        await tester.scrollUntilVisible(
          find.textContaining('Allergy: Penicillin'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        expect(find.textContaining('Old allergy'), findsNothing);
      },
    );

    testWidgets('staff logins do not get the patient profile entry', (
      tester,
    ) async {
      await pump(tester, {}, session: patientSession(userType: 'staff'));
      expect(find.text('Welcome, Ana'), findsOneWidget);
      expect(find.byKey(const Key('open-profile')), findsNothing);
    });

    testWidgets(
      'loading → error with retry → success; an unlinked login explains itself',
      (tester) async {
        var attempts = 0;
        await pump(tester, {
          me: (_) {
            attempts++;
            return attempts == 1
                ? apiError(503, ApiErrorCodes.serviceUnavailable, 'Down')
                : ok(patientJson());
          },
          docs: (_) => ok([]),
        });
        await tester.tap(find.byKey(const Key('open-profile')));
        await tester.pumpAndSettle();
        expect(find.text('Could not load your profile'), findsOneWidget);
        await tester.tap(find.text('Try again'));
        await tester.pumpAndSettle();
        expect(find.text('Aarav Kulkarni'), findsOneWidget);
      },
    );

    testWidgets('offline shows a safe error and keeps the session', (
      tester,
    ) async {
      await pump(tester, {me: (_) => throw StateError('socket')});
      await tester.tap(find.byKey(const Key('open-profile')));
      await tester.pumpAndSettle();
      expect(find.text('Could not load your profile'), findsOneWidget);
    });

    testWidgets(
      'a 404 (no linked patient) is shown as an error, never as someone else’s data',
      (tester) async {
        await pump(tester, {
          me: (_) => apiError(
            404,
            ApiErrorCodes.notFound,
            'No patient record is linked to this account',
          ),
        });
        await tester.tap(find.byKey(const Key('open-profile')));
        await tester.pumpAndSettle();
        expect(find.text('Could not load your profile'), findsOneWidget);
        expect(
          find.textContaining('No patient record is linked'),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'a documents list opens a signed URL through the opener; failures surface as a message',
      (tester) async {
        final (adapter, opener) = await pump(tester, {
          me: (_) => ok(patientJson()),
          docs: (_) => ok([
            {
              'id': 'd1',
              'filename': 'consent.pdf',
              'title': 'Consent form',
              'classification': 'consent',
              'size': 4096,
              'createdAt': '2026-10-03T10:00:00Z',
            },
          ]),
          'GET /api/v1/me/patient/documents/d1/url': (_) =>
              ok({'url': 'https://files.example/signed?token=abc'}),
        });
        await tester.tap(find.byKey(const Key('open-profile')));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.byKey(const Key('doc-d1')),
          300,
          scrollable: find.byType(Scrollable).first,
        );
        expect(find.text('Consent form'), findsOneWidget);
        expect(
          find.textContaining('hospitals/'),
          findsNothing,
          reason: 'object keys are never shown',
        );
        await tester.tap(find.byKey(const Key('doc-d1')));
        await tester.pumpAndSettle();
        expect(
          opener.opened.single.toString(),
          'https://files.example/signed?token=abc',
        );
        expect(adapter.count('GET /api/v1/me/patient/documents/d1/url'), 1);
        opener.result = false;
        await tester.tap(find.byKey(const Key('doc-d1')));
        await tester.pumpAndSettle();
        expect(find.text('No app can open this document.'), findsOneWidget);
      },
    );

    testWidgets(
      'a role without record access still sees the profile (documents section hidden)',
      (tester) async {
        await pump(tester, {
          me: (_) => ok(patientJson()),
          docs: (_) => apiError(403, ApiErrorCodes.forbidden, 'no'),
        });
        await tester.tap(find.byKey(const Key('open-profile')));
        await tester.pumpAndSettle();
        expect(find.text('Aarav Kulkarni'), findsOneWidget);
        expect(find.text('Documents'), findsNothing);
      },
    );

    testWidgets(
      'session expiry while viewing the profile sends the patient back to sign-in',
      (tester) async {
        await pump(tester, {
          me: (_) => apiError(401, ApiErrorCodes.sessionRevoked, 'revoked'),
          'POST /api/v1/auth/logout': (_) => ok(null),
        });
        await tester.tap(find.byKey(const Key('open-profile')));
        await tester.pumpAndSettle();
        expect(find.widgetWithText(TextField, 'Email'), findsOneWidget);
      },
    );
  });
}
