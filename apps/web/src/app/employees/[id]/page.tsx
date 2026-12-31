'use client';

import { use } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Employee360Panel } from '@/components/Employee360Panel';

export default function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);

  return (
    <div className="space-y-4">
      <Link
        href="/employees"
        className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
        style={{ color: 'var(--accent-primary)' }}
      >
        <ChevronLeft className="h-3.5 w-3.5" />
        Quay lại Danh sách Nhân sự
      </Link>
      <Employee360Panel employeeId={id} />
    </div>
  );
}
