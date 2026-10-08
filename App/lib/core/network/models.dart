class UserProfile {
  const UserProfile({
    required this.id,
    required this.email,
    required this.firstName,
    this.lastName,
    required this.userType,
  });

  factory UserProfile.fromJson(Map<String, dynamic> json) {
    final name = (json['name'] as Map?)?.cast<String, dynamic>() ?? const {};
    return UserProfile(
      id: json['id'] as String,
      email: json['email'] as String,
      firstName: (name['first'] as String?) ?? '',
      lastName: name['last'] as String?,
      userType: (json['userType'] as String?) ?? 'staff',
    );
  }

  final String id;
  final String email;
  final String firstName;
  final String? lastName;
  final String userType;

  String get displayName => [
    firstName,
    lastName,
  ].whereType<String>().where((s) => s.isNotEmpty).join(' ');
}

class RoleGrant {
  const RoleGrant({
    required this.roleKey,
    required this.organizationWide,
    required this.facilityCount,
  });

  factory RoleGrant.fromJson(Map<String, dynamic> json) {
    final scope = (json['scope'] as Map).cast<String, dynamic>();
    return RoleGrant(
      roleKey: json['roleKey'] as String,
      organizationWide: scope['organizationId'] == null,
      facilityCount: (scope['facilityIds'] as List?)?.length ?? 0,
    );
  }

  final String roleKey;
  final bool organizationWide;
  final int facilityCount;
}

/// Result of login / refresh. `accessToken` stays in memory; `refreshToken` goes to the TokenStore.
class AuthSession {
  const AuthSession({
    required this.accessToken,
    required this.refreshToken,
    required this.user,
    required this.permissions,
    required this.grants,
    required this.mustChangePassword,
  });

  factory AuthSession.fromJson(Map<String, dynamic> json) => AuthSession(
    accessToken: json['accessToken'] as String,
    refreshToken: json['refreshToken'] as String,
    user: UserProfile.fromJson((json['user'] as Map).cast<String, dynamic>()),
    permissions: ((json['permissions'] as List?) ?? const []).cast<String>(),
    grants: ((json['grants'] as List?) ?? const [])
        .map((g) => RoleGrant.fromJson((g as Map).cast<String, dynamic>()))
        .toList(),
    mustChangePassword: (json['mustChangePassword'] as bool?) ?? false,
  );

  final String accessToken;
  final String refreshToken;
  final UserProfile user;
  final List<String> permissions;
  final List<RoleGrant> grants;
  final bool mustChangePassword;
}
