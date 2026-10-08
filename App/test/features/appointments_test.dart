import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hospital_erp_mobile/app.dart';
import 'package:hospital_erp_mobile/core/network/api_exception.dart';
import 'package:hospital_erp_mobile/core/notifications/notification_service.dart';
import 'package:hospital_erp_mobile/core/storage/token_store.dart';
import 'package:hospital_erp_mobile/features/appointments/appointment_models.dart';
import 'package:hospital_erp_mobile/features/appointments/appointment_repository.dart';
import 'package:hospital_erp_mobile/features/appointments/paged_feed.dart';
import 'package:hospital_erp_mobile/features/patient/patient_repository.dart';

import '../helpers/fake_api.dart';

const refresh = 'POST /api/v1/auth/refresh';
const info = 'GET /api/v1';
const upcomingKey = 'GET /api/v1/me/appointments';
const visitsKey = 'GET /api/v1/me/visits';

Map<String, dynamic> apptJson({
  String id = 'a1',
  String status = 'confirmed',
  String date = '2026-10-05',
  String time = '10:00',
  String? reason = 'Fever and cough',
  String? cancelledBy,
  String? movedTo,
  String? phone = '+91 253 000 0000',
}) => {
  'id': id,
  'number': 'APT-000001',
  'status': status,
  'type': 'consultation',
  'startAt': '2026-10-05T04:30:00.000Z',
  'endAt': '2026-10-05T04:45:00.000Z',
  'localDate': date,
  'startTime': time,
  'timezone': 'Asia/Kolkata',
  'reason': reason,
  'provider': {
    'displayName': 'Vikram Singh',
    'designation': 'General Physician',
  },
  'department': {'name': 'General Medicine'},
  'facility': {
    'name': 'Main Campus',
    'address': {'line1': '1 Demo Road', 'city': 'Nashik'},
    'phone': phone,
  },
  'checkedInAt': null,
  'cancelledBy': cancelledBy,
  'rescheduledToId': movedTo,
};

Map<String, dynamic> pageMeta({int page = 1, int pages = 1, int total = 1}) => {
  'pagination': {
    'page': page,
    'limit': 20,
    'total': total,
    'totalPages': pages,
  },
};

class FakeOpener implements UrlOpener {
  final opened = <Uri>[];
  @override
  Future<bool> open(Uri uri) async {
    opened.add(uri);
    return true;
  }
}

Map<String, dynamic> patientSession({String userType = 'patient'}) {
  final s = sessionJson(
    permissions: [
      'self.profile.read',
      'self.record.read',
      'self.appointment.read',
    ],
  );
  (s['user'] as Map<String, dynamic>)['userType'] = userType;
  return s;
}

Future<(FakeAdapter, FakeOpener)> pump(
  WidgetTester tester,
  Map<String, Handler> extra, {
  Map<String, dynamic>? session,
  Size size = const Size(400, 900),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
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
  group('formatting and models', () {
    test(
      'the clinic’s own date and clock time are formatted without time-zone conversion',
      () {
        expect(formatClinicDay('2026-10-05'), 'Mon, 5 Oct');
        expect(formatClinicDay('2026-12-31'), 'Thu, 31 Dec');
        expect(formatClinicTime('09:30'), '9:30 AM');
        expect(formatClinicTime('12:00'), '12:00 PM');
        expect(formatClinicTime('00:15'), '12:15 AM');
        expect(formatClinicTime('23:45'), '11:45 PM');
        expect(formatClinicDay('garbage'), 'garbage');
        expect(formatClinicTime('x'), 'x');
      },
    );

    test(
      'appointment parses the narrow patient shape and explains cancellations in plain words',
      () {
        final a = SelfAppointment.fromJson(
          apptJson(status: 'cancelled', cancelledBy: 'hospital'),
        );
        expect(a.status, AppointmentStatus.cancelled);
        expect(a.status.isActive, isFalse);
        expect(a.cancellationText, 'Cancelled by the hospital.');
        expect(a.providerText, 'Vikram Singh · General Physician');
        expect(a.whenText, 'Mon, 5 Oct · 10:00 AM');
        expect(a.place.address, '1 Demo Road, Nashik');
        expect(
          SelfAppointment.fromJson(
            apptJson(status: 'cancelled', cancelledBy: 'patient'),
          ).cancellationText,
          'Cancelled by you.',
        );
        expect(SelfAppointment.fromJson(apptJson()).cancellationText, isNull);
      },
    );

    test(
      'every API status maps to a label and an unknown status never crashes the screen',
      () {
        for (final code in [
          'scheduled',
          'confirmed',
          'checked_in',
          'in_progress',
          'completed',
          'cancelled',
          'no_show',
          'rescheduled',
        ]) {
          final s = AppointmentStatus.parse(code);
          expect(s.label, isNotEmpty);
          expect(s.hint, isNotEmpty);
        }
        expect(
          AppointmentStatus.parse('from_the_future'),
          AppointmentStatus.scheduled,
        );
        expect(AppointmentStatus.checkedIn.isActive, isTrue);
        expect(AppointmentStatus.noShow.isActive, isFalse);
      },
    );

    test(
      'a missing provider and missing facility details degrade gracefully',
      () {
        final a = SelfAppointment.fromJson({
          'id': 'x',
          'status': 'scheduled',
          'localDate': '2026-10-05',
          'startTime': '10:00',
          'provider': null,
          'facility': {'name': 'Main'},
          'department': {},
        });
        expect(a.providerText, 'Doctor to be confirmed');
        expect(a.place.phone, isNull);
        expect(a.place.address, isNull);
      },
    );

    test('a visit shows when, where and with whom — and nothing clinical', () {
      final v = VisitSummary.fromJson({
        'id': 'v1',
        'number': 'ENC-1',
        'status': 'completed',
        'date': '2026-10-04',
        'facility': {'name': 'Main'},
        'department': {'name': 'General Medicine'},
        'provider': {'displayName': 'Dr X'},
        'type': 'walk_in',
      });
      expect(v.dateText, 'Sun, 4 Oct');
      expect(v.viaAppointment, isFalse);
      expect(v.statusLabel, 'Completed');
    });
  });

  group('repository', () {
    test(
      'only the /me endpoints are called, with scope and paging — never a patient id',
      () async {
        final adapter = FakeAdapter({
          refresh: (_) => ok(patientSession()),
          upcomingKey: (_) =>
              ok([apptJson()], meta: pageMeta(total: 41, pages: 3)),
          'GET /api/v1/me/appointments/a1': (_) => ok(apptJson()),
          visitsKey: (_) => ok([]),
        });
        final repo = AppointmentRepository(
          makeClient(adapter, store: InMemoryTokenStore('R')),
        );
        final page = await repo.appointments(upcoming: true, page: 2);
        expect(page.total, 41);
        expect(page.hasMore, isTrue);
        await repo.appointments(upcoming: false);
        await repo.appointment('a1');
        await repo.visits();
        for (final call in adapter.calls.where(
          (c) => !c.path.contains('/auth/'),
        )) {
          expect(call.path, startsWith('/api/v1/me/'));
          expect(call.queryParameters.keys, isNot(contains('patientId')));
          expect(
            call.uri.toString().toLowerCase(),
            isNot(contains('patientid')),
          );
        }
        expect(
          adapter.calls
              .where((c) => c.path == '/api/v1/me/appointments')
              .map((c) => c.queryParameters['scope']),
          ['upcoming', 'history'],
        );
      },
    );
  });

  group('paged feed', () {
    test(
      'appends pages, keeps items when loading more fails, and refresh restarts',
      () async {
        var failNext = false;
        final feed = PagedFeed<int>((page) async {
          if (failNext) {
            throw const ApiException(
              status: 0,
              code: 'NETWORK_ERROR',
              message: 'offline',
            );
          }
          return PageResult(
            items: [page * 10, page * 10 + 1],
            page: page,
            totalPages: 3,
            total: 6,
          );
        });
        await feed.refresh();
        expect(feed.items, [10, 11]);
        expect(feed.hasMore, isTrue);
        await feed.loadMore();
        expect(feed.items, [10, 11, 20, 21]);
        failNext = true;
        await feed.loadMore();
        expect(feed.items, [
          10,
          11,
          20,
          21,
        ], reason: 'a failed page never wipes what is on screen');
        expect(feed.moreError, isNotNull);
        failNext = false;
        await feed.refresh();
        expect(feed.items, [10, 11]);
        expect(feed.moreError, isNull);
      },
    );

    test(
      'a refresh failure with nothing on screen is an error state; with items it keeps them',
      () async {
        var fail = true;
        final feed = PagedFeed<int>((page) async {
          if (fail) {
            throw const ApiException(
              status: 500,
              code: 'INTERNAL_ERROR',
              message: 'boom',
            );
          }
          return const PageResult(items: [1], page: 1, totalPages: 1, total: 1);
        });
        await feed.refresh();
        expect(feed.state, FeedState.error);
        fail = false;
        await feed.refresh();
        expect(feed.state, FeedState.ready);
        fail = true;
        await feed.refresh();
        expect(feed.state, FeedState.ready);
        expect(feed.items, [1]);
      },
    );
  });

  group('app resume', () {
    test(
      'refreshIfStale reloads only data older than the limit and keeps items on screen',
      () async {
        var now = DateTime(2026, 10, 7, 9, 0);
        var version = 1;
        final feed = PagedFeed<int>(
          (page) async =>
              PageResult(items: [version], page: 1, totalPages: 1, total: 1),
          clock: () => now,
        );
        await feed.refresh();
        expect(feed.items, [1]);

        version = 2;
        now = now.add(const Duration(seconds: 30));
        await feed.refreshIfStale();
        expect(feed.items, [1], reason: 'young data is left alone');

        now = now.add(const Duration(minutes: 2));
        final pending = feed.refreshIfStale();
        expect(
          feed.state,
          FeedState.ready,
          reason: 'no skeleton on a quiet refresh',
        );
        expect(feed.items, [1]);
        await pending;
        expect(feed.items, [2]);
      },
    );

    test(
      'refreshIfStale does nothing before the first load has finished',
      () async {
        var calls = 0;
        final feed = PagedFeed<int>((page) async {
          calls++;
          return const PageResult(items: [1], page: 1, totalPages: 1, total: 1);
        });
        await feed.refreshIfStale();
        expect(calls, 0);
      },
    );
  });

  group('screens', () {
    testWidgets('home shows the next appointment and opens the details', (
      tester,
    ) async {
      await pump(tester, {
        upcomingKey: (o) => ok([
          apptJson(status: 'checked_in', time: '21:00', date: '2026-10-04'),
        ], meta: pageMeta()),
        'GET /api/v1/me/appointments/a1': (_) => ok(
          apptJson(status: 'checked_in', time: '21:00', date: '2026-10-04'),
        ),
      });
      expect(find.text('Next appointment'), findsOneWidget);
      expect(find.text('9:00 PM'), findsOneWidget);
      expect(find.text('Checked in'), findsOneWidget);
      await tester.tap(find.byKey(const Key('next-appointment')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('detail-when')), findsOneWidget);
      expect(find.text('Sun, 4 Oct · 9:00 PM'), findsOneWidget);
      expect(find.byKey(const Key('detail-hint')), findsOneWidget);
      expect(find.textContaining('checked in'), findsWidgets);
    });

    testWidgets(
      'home says so plainly when there is nothing upcoming, and offers a retry when it fails',
      (tester) async {
        var fail = true;
        await pump(tester, {
          upcomingKey: (_) => fail
              ? apiError(500, 'INTERNAL_ERROR', 'Boom')
              : ok([], meta: pageMeta(total: 0)),
        });
        expect(find.text('Could not load your appointments.'), findsOneWidget);
        fail = false;
        await tester.tap(find.text('Retry'));
        await tester.pumpAndSettle();
        expect(find.text('You have no upcoming appointments.'), findsOneWidget);
      },
    );

    testWidgets('staff accounts get no appointment card on the home screen', (
      tester,
    ) async {
      final adapter = (await pump(
        tester,
        {},
        session: patientSession(userType: 'staff'),
      )).$1;
      expect(find.text('Next appointment'), findsNothing);
      expect(adapter.calls.where((c) => c.path.contains('/me/')), isEmpty);
    });

    testWidgets(
      'the list has three tabs; upcoming shows cards, empty tabs explain themselves',
      (tester) async {
        await pump(tester, {
          upcomingKey: (o) => o.queryParameters['scope'] == 'history'
              ? ok([], meta: pageMeta(total: 0))
              : ok([
                  apptJson(),
                  apptJson(id: 'a2', date: '2026-10-07', time: '14:30'),
                ], meta: pageMeta(total: 2)),
          visitsKey: (_) => ok([], meta: pageMeta(total: 0)),
        });
        await tester.tap(find.byKey(const Key('all-appointments')));
        await tester.pumpAndSettle();
        expect(find.text('My appointments'), findsOneWidget);
        expect(find.byKey(const Key('appt-a1')), findsOneWidget);
        expect(find.byKey(const Key('appt-a2')), findsOneWidget);
        expect(find.text('2 in total'), findsOneWidget);
        await tester.tap(find.text('History'));
        await tester.pumpAndSettle();
        expect(find.text('No past appointments yet'), findsOneWidget);
        await tester.tap(find.text('Visits'));
        await tester.pumpAndSettle();
        expect(find.text('No visits yet'), findsOneWidget);
      },
    );

    testWidgets(
      'upcoming list: skeleton while loading, error with retry, pull-to-refresh, load more',
      (tester) async {
        var mode = 'error';
        var calls = 0;
        await pump(tester, {
          upcomingKey: (o) {
            if (o.queryParameters['limit'] == 1) {
              return ok([], meta: pageMeta(total: 0));
            }
            calls++;
            if (mode == 'error') {
              return apiError(503, 'SERVICE_UNAVAILABLE', 'Down');
            }
            final page = o.queryParameters['page'] as int;
            return ok([
              apptJson(id: 'p$page'),
            ], meta: pageMeta(page: page, pages: 2, total: 2));
          },
          visitsKey: (_) => ok([], meta: pageMeta(total: 0)),
        });
        await tester.tap(find.byKey(const Key('all-appointments')));
        await tester.pumpAndSettle();
        expect(find.text('Could not load your appointments'), findsOneWidget);
        mode = 'ok';
        await tester.tap(find.text('Try again'));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('appt-p1')), findsOneWidget);
        await tester.ensureVisible(find.byKey(const Key('load-more')));
        await tester.tap(find.byKey(const Key('load-more')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('appt-p2')), findsOneWidget);
        final before = calls;
        await tester.fling(
          find.byType(ListView).first,
          const Offset(0, 400),
          1000,
        );
        await tester.pumpAndSettle();
        expect(
          calls,
          greaterThan(before),
          reason: 'pulling down refreshes from page 1',
        );
      },
    );

    testWidgets(
      'detail: place, call button (tel:), reason, reference — and the hospital’s own wording on a cancellation',
      (tester) async {
        final (_, opener) = await pump(tester, {
          upcomingKey: (_) => ok([
            apptJson(status: 'cancelled', cancelledBy: 'hospital'),
          ], meta: pageMeta()),
          'GET /api/v1/me/appointments/a1': (_) =>
              ok(apptJson(status: 'cancelled', cancelledBy: 'hospital')),
        });
        await tester.tap(find.byKey(const Key('next-appointment')));
        await tester.pumpAndSettle();
        expect(find.text('Cancelled by the hospital.'), findsOneWidget);
        expect(find.text('Main Campus'), findsOneWidget);
        expect(find.text('1 Demo Road, Nashik'), findsOneWidget);
        expect(find.text('Fever and cough'), findsOneWidget);
        expect(find.text('Reference APT-000001'), findsOneWidget);
        await tester.ensureVisible(find.byKey(const Key('call-hospital')));
        await tester.tap(find.byKey(const Key('call-hospital')));
        await tester.pumpAndSettle();
        expect(opener.opened.single.scheme, 'tel');
        // no "change or cancel" nudge on an appointment that is already over
        expect(find.textContaining('Need to change or cancel'), findsNothing);
      },
    );

    testWidgets(
      'detail: a moved appointment links to the new one; an unknown id is "not found" without a retry loop',
      (tester) async {
        await pump(tester, {
          upcomingKey: (_) => ok([
            apptJson(status: 'rescheduled', movedTo: 'a9'),
          ], meta: pageMeta()),
          'GET /api/v1/me/appointments/a1': (_) =>
              ok(apptJson(status: 'rescheduled', movedTo: 'a9')),
          'GET /api/v1/me/appointments/a9': (_) =>
              apiError(404, 'NOT_FOUND', 'Appointment not found'),
        });
        await tester.tap(find.byKey(const Key('next-appointment')));
        await tester.pumpAndSettle();
        await tester.ensureVisible(
          find.byKey(const Key('open-new-appointment')),
        );
        await tester.tap(find.byKey(const Key('open-new-appointment')));
        await tester.pumpAndSettle();
        expect(find.text('Appointment not found'), findsWidgets);
        expect(find.text('Try again'), findsNothing);
      },
    );

    testWidgets(
      'an upcoming appointment reminds the patient how to change it; the hospital phone is optional',
      (tester) async {
        await pump(tester, {
          upcomingKey: (_) => ok([apptJson(phone: null)], meta: pageMeta()),
          'GET /api/v1/me/appointments/a1': (_) => ok(apptJson(phone: null)),
        });
        await tester.tap(find.byKey(const Key('next-appointment')));
        await tester.pumpAndSettle();
        await tester.ensureVisible(
          find.textContaining('Need to change or cancel'),
        );
        expect(find.textContaining('Need to change or cancel'), findsOneWidget);
        expect(find.byKey(const Key('call-hospital')), findsNothing);
      },
    );

    testWidgets('small phones and large text do not overflow the card layout', (
      tester,
    ) async {
      tester.platformDispatcher.textScaleFactorTestValue = 1.8;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await pump(tester, {
        upcomingKey: (_) => ok([apptJson()], meta: pageMeta()),
        visitsKey: (_) => ok([], meta: pageMeta(total: 0)),
      }, size: const Size(320, 640));
      // at this size the home screen scrolls: bring the link into view the way a person would
      await tester.scrollUntilVisible(
        find.byKey(const Key('all-appointments')),
        120,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('all-appointments')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.byKey(const Key('appt-a1')), findsOneWidget);
    });

    testWidgets('the cards are readable by a screen reader as one sentence', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      await pump(tester, {
        upcomingKey: (_) => ok([apptJson()], meta: pageMeta()),
        visitsKey: (_) => ok([], meta: pageMeta(total: 0)),
      });
      await tester.tap(find.byKey(const Key('all-appointments')));
      await tester.pumpAndSettle();
      expect(
        find.bySemanticsLabel(
          RegExp(
            r'Consultation Mon, 5 Oct · 10:00 AM, Vikram Singh · General Physician, General Medicine Main Campus, Confirmed',
          ),
        ),
        findsOneWidget,
      );
      handle.dispose();
    });
  });
}
