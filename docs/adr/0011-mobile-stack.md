# ADR-0011 — Mobile: Provider + go_router + Dio + secure storage

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Flutter app for iOS/Android (Tech Stack §4) needing auth shell, API client, token handling, theming, reusable components and a notification foundation.

## Decision

`provider` (ChangeNotifier) for state, `go_router` with a pure redirect function, `dio` for HTTP (manual envelope parsing, single-flight refresh), `flutter_secure_storage` for the refresh token (Keychain `first_unlock_this_device`, no iCloud sync; Android Keystore), Material 3 theme from the web design tokens' brand colour, `NotificationService` interface with a no-op implementation. Configuration via `--dart-define`; staging/production require `https`.

## Consequences

- Few dependencies, simple tests with a fake Dio adapter (54 tests). − `provider` may be outgrown by complex features (Riverpod/Bloc can be adopted per feature without rewriting `core/`).
  − Unsigned simulator builds cannot use the Keychain; the app degrades to an in-memory session (tested) — signed builds/devices are verified in BL-D-19.

## Alternatives considered

Riverpod/Bloc (deferred: not needed for the shell); `http` package (rejected: no interceptors/cancellation needed later); storing the token in shared preferences (rejected).
