'use client';

export function CardGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="apple-card animate-pulse p-5">
          <div className="h-3 w-24 rounded" style={{ background: 'var(--surface-subtle)' }} />
          <div className="mt-3 h-7 w-28 rounded" style={{ background: 'var(--surface-subtle)' }} />
          <div className="mt-2 h-3 w-36 rounded" style={{ background: 'var(--surface-subtle)' }} />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="apple-card animate-pulse overflow-hidden p-5 space-y-3">
      <div className="h-4 w-48 rounded" style={{ background: 'var(--surface-subtle)' }} />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-11 w-full rounded-xl" style={{ background: 'var(--surface-subtle)' }} />
      ))}
    </div>
  );
}
