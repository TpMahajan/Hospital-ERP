import '../../core/network/api_client.dart';
import 'appointment_models.dart';

/// The signed-in patient's own appointments and visits. Every call goes to `/api/v1/me/…`, which takes NO patient id: the
/// server resolves the patient from the login, and an appointment id is only ever looked up among that patient's own
/// appointments (someone else's id is simply "not found"). The app has nothing to tamper with to see another record.
class AppointmentRepository {
  AppointmentRepository(this._api);
  final ApiClient _api;

  Future<PageResult<SelfAppointment>> appointments({
    required bool upcoming,
    int page = 1,
    int limit = 20,
  }) async {
    final res = await _api.get(
      '/api/v1/me/appointments',
      query: {
        'scope': upcoming ? 'upcoming' : 'history',
        'page': page,
        'limit': limit,
      },
    );
    return _page(res, (m) => SelfAppointment.fromJson(m));
  }

  Future<SelfAppointment> appointment(String id) async =>
      SelfAppointment.fromJson(
        (await _api.get('/api/v1/me/appointments/$id')).asMap,
      );

  Future<PageResult<VisitSummary>> visits({
    int page = 1,
    int limit = 20,
  }) async {
    final res = await _api.get(
      '/api/v1/me/visits',
      query: {'page': page, 'limit': limit},
    );
    return _page(res, (m) => VisitSummary.fromJson(m));
  }

  PageResult<T> _page<T>(
    ApiResponse res,
    T Function(Map<String, dynamic>) parse,
  ) {
    final pagination =
        (res.meta?['pagination'] as Map?)?.cast<String, dynamic>() ?? const {};
    final items = res.asList
        .map((e) => parse((e as Map).cast<String, dynamic>()))
        .toList();
    return PageResult(
      items: items,
      page: (pagination['page'] as num?)?.toInt() ?? 1,
      totalPages: (pagination['totalPages'] as num?)?.toInt() ?? 1,
      total: (pagination['total'] as num?)?.toInt() ?? items.length,
    );
  }
}
