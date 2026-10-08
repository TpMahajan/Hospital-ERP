/// Build-time configuration, injected with `--dart-define`. Nothing secret belongs here: every
/// value is readable from the shipped app binary.
///
///   flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000      # Android emulator
///   flutter run --dart-define=API_BASE_URL=http://localhost:4000     # iOS simulator
///   flutter build apk --dart-define=API_BASE_URL=https://api.example.org --dart-define=APP_ENV=production
///
/// Environments: development | staging | production (see docs/ENVIRONMENT.md).
class AppConfig {
  const AppConfig({required this.apiBaseUrl, required this.environment});

  factory AppConfig.fromEnvironment() => const AppConfig(
    apiBaseUrl: String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: 'http://localhost:4000',
    ),
    environment: String.fromEnvironment('APP_ENV', defaultValue: 'development'),
  );

  final String apiBaseUrl;
  final String environment;

  bool get isProduction => environment == 'production';
  bool get isHardened =>
      environment == 'production' || environment == 'staging';

  /// Fails fast on a configuration that must never ship: staging/production over cleartext HTTP.
  void validate() {
    final uri = Uri.tryParse(apiBaseUrl);
    if (uri == null || !uri.hasScheme || uri.host.isEmpty) {
      throw StateError('API_BASE_URL is not a valid URL: "$apiBaseUrl"');
    }
    if (isHardened && uri.scheme != 'https') {
      throw StateError('API_BASE_URL must use https:// in $environment builds');
    }
  }
}
