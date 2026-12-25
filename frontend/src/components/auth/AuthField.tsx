import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const errorId = (id: string) => `${id}-error`;

// Ties a control to its error text for screen readers.
export const errorProps = (id: string, error: string | undefined) => ({
  "aria-invalid": error !== undefined,
  "aria-describedby": error !== undefined ? errorId(id) : undefined,
});

export function FieldError({ id, error }: { id: string; error: string | undefined }) {
  return error === undefined ? null : (
    <p id={errorId(id)} className="text-sm text-red-500">
      {error}
    </p>
  );
}

export function AuthField({
  id,
  label,
  error,
  ...input
}: ComponentProps<typeof Input> & { id: string; label: string; error: string | undefined }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...input} {...errorProps(id, error)} />
      <FieldError id={id} error={error} />
    </div>
  );
}
