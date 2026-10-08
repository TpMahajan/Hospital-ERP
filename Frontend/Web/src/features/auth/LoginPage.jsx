import { Navigate, useLocation, useNavigate } from 'react-router';
import {
  Button,
  TextField,
  PasswordField,
  FormError,
  useFormState,
} from '../../design-system/components/index.js';
import { PageLoader } from '../../design-system/components/index.js';
import { config } from '../../config/env.js';
import { useAuth } from './auth-context.js';

const MESSAGES = {
  INVALID_CREDENTIALS: 'The email or password is incorrect.',
  ACCOUNT_LOCKED:
    'This account is temporarily locked after too many failed attempts. Try again later.',
  ACCOUNT_INACTIVE: 'This account is not active. Contact your administrator.',
  RATE_LIMITED: 'Too many attempts. Please wait a minute and try again.',
};

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const form = useFormState({ email: '', password: '' });
  const from = location.state?.from ?? '/';

  if (auth.status === 'loading') return <PageLoader label="Checking your session…" />;
  if (auth.status === 'authenticated') return <Navigate to={from} replace />;

  const submit = form.handleSubmit(
    ({ email, password }) => ({
      email: email.trim() ? undefined : 'Enter your email address',
      password: password ? undefined : 'Enter your password',
    }),
    async ({ email, password }) => {
      try {
        await auth.login(email.trim(), password);
        navigate(from, { replace: true });
      } catch (err) {
        // Prefer our own wording for known codes; fall back to the server message.
        throw Object.assign(new Error(MESSAGES[err.code] ?? err.message), { code: err.code });
      }
    },
  );

  return (
    <main className="auth-page" id="main">
      <section className="auth-card card" aria-labelledby="login-title">
        <div className="card__body stack">
          <div>
            <p className="auth-brand">{config.appName}</p>
            <h1 id="login-title">Sign in</h1>
          </div>
          {auth.notice && (
            <p className="form-error" role="status">
              {auth.notice}
            </p>
          )}
          <form className="form" onSubmit={submit} noValidate>
            <FormError>{form.formError}</FormError>
            <TextField
              label="Email"
              type="email"
              autoComplete="username"
              inputMode="email"
              required
              autoFocus
              {...form.field('email')}
            />
            <PasswordField
              label="Password"
              autoComplete="current-password"
              required
              {...form.field('password')}
            />
            <Button type="submit" loading={form.submitting}>
              Sign in
            </Button>
          </form>
        </div>
      </section>
    </main>
  );
}
