import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/network/api_exception.dart';
import '../../core/widgets/app_widgets.dart';
import 'auth_controller.dart';

/// Shown when the account must set a new password (e.g. after an administrator reset).
class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({super.key});

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();
  String? _currentError;
  String? _nextError;
  String? _confirmError;
  String? _formError;
  bool _submitting = false;

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _currentError = _current.text.isEmpty
          ? 'Enter your current password'
          : null;
      _nextError = _next.text.length >= 12
          ? null
          : 'Use at least 12 characters';
      _confirmError = _confirm.text == _next.text
          ? null
          : 'Passwords do not match';
      _formError = null;
    });
    if (_currentError != null || _nextError != null || _confirmError != null) {
      return;
    }

    setState(() => _submitting = true);
    try {
      await context.read<AuthController>().changePassword(
        _current.text,
        _next.text,
      );
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _currentError = e.issueFor('currentPassword');
        _nextError = e.issueFor('newPassword');
        if (_currentError == null && _nextError == null) _formError = e.message;
      });
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthController>();
    return Scaffold(
      appBar: AppBar(
        title: const Text('Change password'),
        actions: [
          TextButton(onPressed: auth.logout, child: const Text('Sign out')),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            Text(
              auth.mustChangePassword
                  ? 'You must set a new password before you can continue.'
                  : 'Changing your password signs you out of other devices.',
            ),
            const SizedBox(height: 16),
            if (_formError != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text(
                  _formError!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
            AppTextField(
              controller: _current,
              label: 'Current password',
              obscure: true,
              errorText: _currentError,
              autofillHints: const [AutofillHints.password],
              enabled: !_submitting,
            ),
            const SizedBox(height: 16),
            AppTextField(
              controller: _next,
              label: 'New password',
              obscure: true,
              errorText: _nextError,
              autofillHints: const [AutofillHints.newPassword],
              enabled: !_submitting,
            ),
            const SizedBox(height: 16),
            AppTextField(
              controller: _confirm,
              label: 'Confirm new password',
              obscure: true,
              errorText: _confirmError,
              autofillHints: const [AutofillHints.newPassword],
              enabled: !_submitting,
            ),
            const SizedBox(height: 24),
            AppButton(
              label: 'Change password',
              onPressed: _submit,
              loading: _submitting,
            ),
          ],
        ),
      ),
    );
  }
}
