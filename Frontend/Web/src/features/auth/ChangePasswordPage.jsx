import { useNavigate } from 'react-router';
import {
  Button,
  Card,
  FormError,
  PageHeader,
  PasswordField,
  useFormState,
} from '../../design-system/components/index.js';
import { useToast } from '../../design-system/components/index.js';
import { useAuth } from './auth-context.js';

export function ChangePasswordPage() {
  const auth = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const form = useFormState({ currentPassword: '', newPassword: '', confirm: '' });

  const submit = form.handleSubmit(
    ({ currentPassword, newPassword, confirm }) => ({
      currentPassword: currentPassword ? undefined : 'Enter your current password',
      newPassword: newPassword.length >= 12 ? undefined : 'Use at least 12 characters',
      confirm: confirm === newPassword ? undefined : 'Passwords do not match',
    }),
    async ({ currentPassword, newPassword }) => {
      await auth.changePassword(currentPassword, newPassword);
      toast.show({
        tone: 'success',
        title: 'Password changed',
        message: 'Other devices were signed out.',
      });
      navigate('/', { replace: true });
    },
  );

  return (
    <div className="stack" style={{ maxWidth: '32rem' }}>
      <PageHeader
        title="Change password"
        description={
          auth.mustChangePassword
            ? 'You must set a new password before you can continue.'
            : 'Changing your password signs you out of all other devices.'
        }
      />
      <Card>
        <form className="form" onSubmit={submit} noValidate>
          <FormError>{form.formError}</FormError>
          <PasswordField
            label="Current password"
            autoComplete="current-password"
            required
            {...form.field('currentPassword')}
          />
          <PasswordField
            label="New password"
            autoComplete="new-password"
            hint="At least 12 characters. A passphrase works well."
            required
            {...form.field('newPassword')}
          />
          <PasswordField
            label="Confirm new password"
            autoComplete="new-password"
            required
            {...form.field('confirm')}
          />
          <Button type="submit" loading={form.submitting}>
            Change password
          </Button>
        </form>
      </Card>
    </div>
  );
}
