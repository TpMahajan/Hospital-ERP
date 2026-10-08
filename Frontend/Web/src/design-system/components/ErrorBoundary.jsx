import { Component } from 'react';
import { Button } from './Button.jsx';

/**
 * Catches render errors so one broken page never white-screens the app. Shows a recoverable
 * fallback; the error itself goes to the console (hook for error tracking, see backlog).
 * `resetKey` (e.g. the route path) clears the error when the user navigates away.
 */
export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('UI error boundary caught:', error, info?.componentStack);
  }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="state state--error" role="alert">
        <p className="state__title">This page hit an unexpected error</p>
        <p>Your data is safe. You can try again or reload the application.</p>
        <div className="page-header__actions">
          <Button variant="secondary" onClick={() => this.setState({ error: null })}>
            Try again
          </Button>
          <Button onClick={() => window.location.reload()}>Reload</Button>
        </div>
      </div>
    );
  }
}
