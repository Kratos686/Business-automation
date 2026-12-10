import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { FieldSpec } from "./types";

type Props = {
  title: string;
  fields: FieldSpec[];
  initial?: Record<string, unknown>;
  submitLabel: string;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (values: Record<string, string>) => void;
};

function initialValue(value: unknown, type: FieldSpec["type"]): string {
  if (value === undefined || value === null) return "";
  if (type === "datetime-local") {
    const date = new Date(String(value));
    if (!Number.isNaN(date.valueOf())) {
      const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
      return local.toISOString().slice(0, 16);
    }
  }
  return String(value);
}

export default function RecordDialog({
  title,
  fields,
  initial,
  submitLabel,
  busy = false,
  onClose,
  onSubmit,
}: Props) {
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setValues(
      Object.fromEntries(
        fields.map((field) => [
          field.name,
          initialValue(initial?.[field.name], field.type),
        ]),
      ),
    );
  }, [fields, initial]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = { ...values };
    for (const field of fields) {
      if (field.type === "datetime-local" && normalized[field.name]) {
        normalized[field.name] = new Date(normalized[field.name]).toISOString();
      }
    }
    onSubmit(normalized);
  }

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="record-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <div className="dialog-heading">
          <h2 id="dialog-title">{title}</h2>
          <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}>×</button>
        </div>
        <form onSubmit={submit}>
          <div className="dialog-fields">
            {fields.map((field) => (
              <label className="form-field" key={field.name}>
                <span>{field.label}</span>
                {field.type === "textarea" ? (
                  <textarea
                    value={values[field.name] ?? ""}
                    onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                    required={field.required}
                    rows={4}
                  />
                ) : field.type === "select" ? (
                  <select
                    value={values[field.name] ?? ""}
                    onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                    required={field.required}
                  >
                    <option value="">Select…</option>
                    {field.options?.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={field.type ?? "text"}
                    step={field.step}
                    value={values[field.name] ?? ""}
                    onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                    required={field.required}
                  />
                )}
              </label>
            ))}
          </div>
          <div className="dialog-actions">
            <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={busy}>
              {busy ? "Saving…" : submitLabel}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
