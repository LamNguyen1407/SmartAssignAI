"use client";

import type { ReactNode } from "react";

// Label, control and error of one react-hook-form field around an antd control.
// The control gets `id` and, when there is an error, `aria-describedby={errorId(id)}`.
export const errorId = (id: string) => `${id}-error`;

export function FormField({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error && (
        <p id={errorId(id)} role="alert" className="m-0 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
