import { Button } from './Button.jsx';
import { EmptyState, ErrorState } from './States.jsx';
import { Skeleton } from './Loading.jsx';

/**
 * Server-driven data table (sort/pagination are API concerns, see docs/API_CONVENTIONS.md).
 *
 * columns: [{ key, header, render?(row), sortable?, width? }]
 * sort:    { field, direction: 'asc' | 'desc' } | null
 * pagination: { page, limit, total, totalPages }
 *
 * Renders explicit loading, error and empty states so no list page ships without them. `loading` = nothing to show yet
 * (skeleton rows); `replacing` = the rows on screen belong to the previous page / filter and are being replaced — they stay, slightly
 * dimmed. A quiet background refresh of the same rows changes nothing visible.
 */
export function DataTable({
  caption,
  columns,
  rows,
  getRowId = (row) => row.id,
  loading = false,
  replacing = false,
  error = null,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription,
  sort = null,
  onSortChange,
  pagination,
  onPageChange,
  onRowClick,
}) {
  if (error) return <ErrorState title="Could not load data" error={error} onRetry={onRetry} />;

  const ariaSort = (col) => {
    if (!col.sortable) return undefined;
    if (sort?.field !== col.key) return 'none';
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  };

  const toggleSort = (col) => {
    if (!onSortChange) return;
    const direction = sort?.field === col.key && sort.direction === 'asc' ? 'desc' : 'asc';
    onSortChange({ field: col.key, direction });
  };

  const showEmpty = !loading && rows.length === 0;

  return (
    <div>
      <div
        className="table-wrap"
        data-replacing={replacing || undefined}
        aria-busy={replacing || undefined}
      >
        <table className="table" aria-busy={loading || undefined}>
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  aria-sort={ariaSort(col)}
                  style={{ width: col.width }}
                >
                  {col.sortable ? (
                    <button type="button" className="table__sort" onClick={() => toggleSort(col)}>
                      {col.header}
                      <span aria-hidden="true">
                        {sort?.field === col.key ? (sort.direction === 'asc' ? '▲' : '▼') : '↕'}
                      </span>
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading &&
              Array.from({ length: 5 }, (_, i) => (
                <tr key={`sk-${i}`} aria-hidden="true">
                  {columns.map((col) => (
                    <td key={col.key}>
                      <Skeleton />
                    </td>
                  ))}
                </tr>
              ))}
            {!loading &&
              rows.map((row) => (
                <tr
                  key={getRowId(row)}
                  data-clickable={onRowClick ? 'true' : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((col) => (
                    <td key={col.key}>{col.render ? col.render(row) : row[col.key]}</td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
        {showEmpty && <EmptyState title={emptyTitle} description={emptyDescription} />}
      </div>
      {pagination && !showEmpty && (
        <nav className="pager" aria-label="Pagination">
          <span>
            Page {pagination.page} of {pagination.totalPages} · {pagination.total} total
          </span>
          <div className="pager__buttons">
            <Button
              variant="secondary"
              size="sm"
              disabled={loading || pagination.page <= 1}
              onClick={() => onPageChange(pagination.page - 1)}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={loading || pagination.page >= pagination.totalPages}
              onClick={() => onPageChange(pagination.page + 1)}
            >
              Next
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
