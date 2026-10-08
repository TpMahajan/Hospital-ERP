import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  ErrorBoundary,
  FormError,
  Modal,
  TextField,
  ToastProvider,
  useFormState,
  useToast,
} from './components/index.js';
import { ApiError } from '../lib/apiClient.js';

const columns = [
  { key: 'name', header: 'Name', sortable: true },
  { key: 'role', header: 'Role' },
];
const rows = [
  { id: '1', name: 'Asha', role: 'Doctor' },
  { id: '2', name: 'Ravi', role: 'Nurse' },
];

describe('DataTable', () => {
  it('renders rows with an accessible caption and column headers', () => {
    render(<DataTable caption="Staff" columns={columns} rows={rows} />);
    expect(screen.getByRole('table', { name: 'Staff' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getByText('Asha')).toBeInTheDocument();
  });

  it('shows a loading skeleton and marks the table busy', () => {
    render(<DataTable caption="Staff" columns={columns} rows={[]} loading />);
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('No records found')).not.toBeInTheDocument();
  });

  it('shows an empty state when there are no rows', () => {
    render(
      <DataTable
        caption="Staff"
        columns={columns}
        rows={[]}
        emptyTitle="Nobody here"
        emptyDescription="Add someone"
      />,
    );
    expect(screen.getByText('Nobody here')).toBeInTheDocument();
    expect(screen.getByText('Add someone')).toBeInTheDocument();
  });

  it('shows an error state with retry and the request reference', async () => {
    const onRetry = vi.fn();
    const error = new ApiError({
      status: 500,
      code: 'INTERNAL_ERROR',
      message: 'Boom',
      requestId: 'req-42',
    });
    render(
      <DataTable caption="Staff" columns={columns} rows={[]} error={error} onRetry={onRetry} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Boom');
    expect(screen.getByText(/req-42/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('sortable headers expose aria-sort and toggle direction', async () => {
    const onSortChange = vi.fn();
    const { rerender } = render(
      <DataTable
        caption="Staff"
        columns={columns}
        rows={rows}
        sort={{ field: 'name', direction: 'asc' }}
        onSortChange={onSortChange}
      />,
    );
    const th = screen.getByRole('columnheader', { name: /Name/ });
    expect(th).toHaveAttribute('aria-sort', 'ascending');
    await userEvent.click(within(th).getByRole('button'));
    expect(onSortChange).toHaveBeenCalledWith({ field: 'name', direction: 'desc' });
    rerender(
      <DataTable
        caption="Staff"
        columns={columns}
        rows={rows}
        sort={null}
        onSortChange={onSortChange}
      />,
    );
    expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'none');
    expect(screen.getByRole('columnheader', { name: 'Role' })).not.toHaveAttribute('aria-sort');
  });

  it('paginates with disabled bounds and row click handler', async () => {
    const onPageChange = vi.fn();
    const onRowClick = vi.fn();
    render(
      <DataTable
        caption="Staff"
        columns={columns}
        rows={rows}
        pagination={{ page: 1, limit: 2, total: 5, totalPages: 3 }}
        onPageChange={onPageChange}
        onRowClick={onRowClick}
      />,
    );
    expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPageChange).toHaveBeenCalledWith(2);
    await userEvent.click(screen.getByText('Ravi'));
    expect(onRowClick).toHaveBeenCalledWith(rows[1]);
  });
});

describe('Modal / ConfirmDialog', () => {
  it('opens and closes the native dialog and renders its title', () => {
    const { rerender } = render(
      <Modal open={false} onClose={() => {}} title="Details">
        body
      </Modal>,
    );
    expect(screen.queryByText('body')).not.toBeInTheDocument();
    rerender(
      <Modal open onClose={() => {}} title="Details">
        body
      </Modal>,
    );
    expect(screen.getByRole('dialog', { name: 'Details' })).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });

  it('close button and backdrop click call onClose', async () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="T">
        x
      </Modal>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('dialog', { hidden: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('ConfirmDialog requires an explicit confirm and can be cancelled', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete?"
        message="Really?"
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('ConfirmDialog disables both actions while loading', () => {
    render(
      <ConfirmDialog
        open
        title="T"
        message="m"
        confirmLabel="Go"
        loading
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Go/ })).toBeDisabled();
  });
});

describe('Toasts', () => {
  function Trigger({ tone, duration }) {
    const toast = useToast();
    return (
      <button onClick={() => toast.show({ title: 'Saved', message: 'All good', tone, duration })}>
        fire
      </button>
    );
  }

  it('shows a toast in a live region and auto-dismisses non-errors', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger tone="success" />
      </ToastProvider>,
    );
    act(() => screen.getByText('fire').click());
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    act(() => vi.advanceTimersByTime(5100));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('error toasts persist until dismissed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
      <ToastProvider>
        <Trigger tone="error" />
      </ToastProvider>,
    );
    act(() => screen.getByText('fire').click());
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('useToast outside a provider is a clear programming error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Trigger />)).toThrow(/ToastProvider/);
    spy.mockRestore();
  });
});

describe('forms', () => {
  it('wires label, hint, error and aria-invalid for assistive tech', () => {
    render(<TextField label="Email" hint="Work email" error="Required" required />);
    const input = screen.getByLabelText(/Email/);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Required');
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
    expect(screen.queryByText('Work email')).not.toBeInTheDocument(); // error replaces the hint
  });

  function Demo({ onSubmit }) {
    const form = useFormState({ email: '', name: '' });
    const submit = form.handleSubmit(
      (v) => ({ email: v.email ? undefined : 'Email is required' }),
      onSubmit,
    );
    return (
      <form onSubmit={submit} noValidate>
        <FormError>{form.formError}</FormError>
        <TextField label="Email" {...form.field('email')} />
        <TextField label="Name" {...form.field('name')} />
        <button type="submit" disabled={form.submitting}>
          go
        </button>
      </form>
    );
  }

  it('blocks submit on local validation errors and clears them as the user types', async () => {
    const run = vi.fn();
    render(<Demo onSubmit={run} />);
    await userEvent.click(screen.getByText('go'));
    expect(screen.getByText('Email is required')).toBeInTheDocument();
    expect(run).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Email'), 'a');
    expect(screen.queryByText('Email is required')).not.toBeInTheDocument();
  });

  it('maps API VALIDATION_ERROR details onto the matching fields', async () => {
    const run = vi.fn().mockRejectedValue(
      new ApiError({
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'Invalid',
        details: [{ path: 'name', message: 'Too short' }],
      }),
    );
    render(<Demo onSubmit={run} />);
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByText('go'));
    expect(await screen.findByText('Too short')).toBeInTheDocument();
  });

  it('shows non-field API errors in a form-level alert', async () => {
    const run = vi
      .fn()
      .mockRejectedValue(
        new ApiError({ status: 500, code: 'INTERNAL_ERROR', message: 'Server exploded' }),
      );
    render(<Demo onSubmit={run} />);
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByText('go'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server exploded');
  });
});

describe('ErrorBoundary', () => {
  function Bomb({ explode }) {
    if (explode) throw new Error('kaboom');
    return <p>fine</p>;
  }

  it('shows a recoverable fallback instead of a blank page and can retry', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary>
        <Bomb explode />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('unexpected error');
    rerender(
      <ErrorBoundary>
        <Bomb explode={false} />
      </ErrorBoundary>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('fine')).toBeInTheDocument();
    spy.mockRestore();
  });

  it('resets automatically when resetKey changes (navigation)', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary resetKey="/a">
        <Bomb explode />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    rerender(
      <ErrorBoundary resetKey="/b">
        <Bomb explode={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
    spy.mockRestore();
  });
});

describe('Badge', () => {
  it('falls back to neutral for unknown tones', () => {
    render(<Badge tone="nonsense">x</Badge>);
    expect(screen.getByText('x')).toHaveClass('badge--neutral');
  });
});
