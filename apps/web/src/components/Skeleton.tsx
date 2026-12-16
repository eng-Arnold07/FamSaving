'use client';

import React from 'react';

export function HomeSkeleton() {
  return (
    <div className="space-y-4 py-2" aria-busy="true" aria-label="Loading dashboard">
      <div className="skeleton h-40 w-full rounded-[20px]" />
      <div className="skeleton h-6 w-48" />
      <div className="grid grid-cols-3 gap-2.5">
        <div className="skeleton h-20 rounded-[16px]" />
        <div className="skeleton h-20 rounded-[16px]" />
        <div className="skeleton h-20 rounded-[16px]" />
      </div>
      <div className="skeleton h-12 w-full rounded-[12px]" />
    </div>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading list">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="skeleton h-16 w-full rounded-[16px]" />
      ))}
    </div>
  );
}
