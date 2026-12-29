"use client";

import { useId, useRef, useState } from "react";
import { Check, X } from "lucide-react";

type InlineEditFormProps = {
  initialValue: string;
  onSave: (value: string) => Promise<boolean>;
  onClose: () => void;
  label: string;
  saveLabel?: string;
  cancelLabel?: string;
  multiline?: boolean;
  maxLength?: number;
  className?: string;
  hint?: string;
};

/** A small, shared inline editor used for titles and user messages. */
export default function InlineEditForm({
  initialValue,
  onSave,
  onClose,
  label,
  saveLabel = "Save",
  cancelLabel = "Cancel",
  multiline = false,
  maxLength,
  className = "",
  hint,
}: InlineEditFormProps) {
  const [draft, setDraft] = useState(initialValue);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const finishedRef = useRef(false);
  const draftRef = useRef(initialValue);
  const errorId = useId();
  const hintId = useId();

  const updateDraft = (value: string) => {
    draftRef.current = value;
    setDraft(value);
    if (error) setError("");
  };

  const close = () => {
    if (!savingRef.current && !finishedRef.current) {
      finishedRef.current = true;
      onClose();
    }
  };

  const save = async () => {
    if (savingRef.current || finishedRef.current) return;
    const value = draftRef.current;
    if (!value.trim()) {
      setError(multiline ? "Message cannot be empty." : "Title cannot be empty.");
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const saved = await onSave(value);
      if (saved) {
        finishedRef.current = true;
        onClose();
      } else {
        setError("Could not save. Try again.");
      }
    } catch {
      setError("Could not save. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <form
      className={`inline-edit-form ${className}`.trim()}
      onSubmit={event => {
        event.preventDefault();
        void save();
      }}
      onBlur={event => {
        if (multiline) return;
        const nextTarget = event.relatedTarget as Node | null;
        if (nextTarget && event.currentTarget.contains(nextTarget)) return;
        // Outside clicks and tabbing away use the same save behavior as Enter
        // for single-line title edits. Multiline message edits require an
        // explicit save so copying text elsewhere cannot mark replies stale.
        if (!savingRef.current && !finishedRef.current) void save();
      }}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
          return;
        }
        const target = event.target as HTMLElement;
        const isField = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
        if (
          isField &&
          event.key === "Enter" &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }
      }}
    >
      {multiline ? (
        <textarea
          className="inline-edit-textarea"
          value={draft}
          autoFocus
          rows={4}
          aria-label={label}
          aria-invalid={Boolean(error)}
          aria-describedby={`${error ? errorId : ""} ${hintId}`.trim()}
          onChange={event => updateDraft(event.target.value)}
        />
      ) : (
        <input
          className="inline-edit-input"
          value={draft}
          autoFocus
          maxLength={maxLength}
          aria-label={label}
          aria-invalid={Boolean(error)}
          aria-describedby={`${error ? errorId : ""} ${hintId}`.trim()}
          onChange={event => updateDraft(event.target.value)}
          onFocus={event => {
            if (!multiline) event.currentTarget.select();
          }}
        />
      )}

      {error && (
        <p className="inline-edit-error" id={errorId} role="alert">
          {error}
        </p>
      )}

      <div className="inline-edit-footer">
        <span className="inline-edit-hint" id={hintId}>
          {hint ??
            (multiline
              ? "Enter to save · Shift+Enter for a new line · Esc to cancel"
              : "Enter to save · Esc to cancel · Click outside to save")}
        </span>
        <div className="inline-edit-actions">
          <button
            type="button"
            className="inline-edit-button inline-edit-cancel"
            aria-label={cancelLabel}
            title={cancelLabel}
            disabled={saving}
            onMouseDown={event => event.preventDefault()}
            onClick={close}
          >
            <X size={13} /> {cancelLabel}
          </button>
          <button
            type="submit"
            className="inline-edit-button inline-edit-save"
            aria-label={saveLabel}
            title={saveLabel}
            disabled={saving}
            onMouseDown={event => event.preventDefault()}
          >
            <Check size={13} /> {saving ? "Saving…" : saveLabel}
          </button>
        </div>
      </div>
    </form>
  );
}
