import 'package:url_launcher/url_launcher.dart';

import '../../core/network/api_client.dart';
import 'patient_models.dart';

/// Opens a (short-lived, signed) document URL outside the app. Injected so tests never touch the platform.
abstract class UrlOpener {
  Future<bool> open(Uri uri);
}

class SystemUrlOpener implements UrlOpener {
  const SystemUrlOpener();
  @override
  Future<bool> open(Uri uri) =>
      launchUrl(uri, mode: LaunchMode.externalApplication);
}

/// The patient's own record. Every call goes to `/api/v1/me/patient…`, which takes NO patient id: the server resolves
/// the record from the authenticated login, so there is nothing here a user (or a tampered app) could change to read
/// someone else's record.
class PatientRepository {
  PatientRepository(this._api);
  final ApiClient _api;

  Future<PatientProfile> profile() async =>
      PatientProfile.fromJson((await _api.get('/api/v1/me/patient')).asMap);

  Future<List<PatientDocumentInfo>> documents() async =>
      (await _api.get('/api/v1/me/patient/documents')).asList
          .map(
            (d) => PatientDocumentInfo.fromJson(
              (d as Map).cast<String, dynamic>(),
            ),
          )
          .toList();

  /// Signed URL for one of the patient's own documents; valid for minutes, authorizes only that file.
  Future<Uri> documentUrl(String documentId) async {
    final res = await _api.get('/api/v1/me/patient/documents/$documentId/url');
    return Uri.parse(res.asMap['url'] as String);
  }
}
