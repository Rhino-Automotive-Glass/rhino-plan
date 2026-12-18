"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { updateTask } from "@/app/actions";
import { formatDueDate } from "@/lib/due-date";
import { COLUMNS } from "@/types";
import type { OriginSheet, Task } from "@/types";
import OriginSheetSearch from "./OriginSheetSearch";

interface TaskDialogProps {
  task: Task;
  canEdit: boolean;
  /** Change or remove the origin sheet; needs both origin link permissions. */
  canEditOriginLink: boolean;
  onClose: () => void;
  onSaved: (task: Task) => void;
  onDelete?: (task: Task) => void;
}

/** The sheet a task links to, in the shape the search shows a choice. */
const linkedSheet = ({ origin_sheet_id, origin_sheet_code }: Task): OriginSheet | null =>
  origin_sheet_id
    ? { id: origin_sheet_id, rhino_code: origin_sheet_code, descripcion: null, clave_externa: null, data: {} }
    : null;

const columnLabel = (task: Task) => COLUMNS.find(({ id }) => id === task.column)?.label ?? task.column;

const labelClass = "text-xs font-medium text-gray-600 dark:text-gray-400";

/** A whole task: everyone can read it, people with plan.edit.tasks change it. */
export default function TaskDialog({
  task,
  canEdit,
  canEditOriginLink,
  onClose,
  onSaved,
  onDelete,
}: TaskDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [sheet, setSheet] = useState(() => linkedSheet(task));
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // No cleanup: leaving the page closes the dialog without a close event, and
  // closing it here would close it again right after opening in development,
  // where React runs effects twice.
  useEffect(() => {
    const dialog = dialogRef.current!;
    if (!dialog.open) dialog.showModal();
  }, []);

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await updateTask(task.id, formData);
      if (result.error) {
        setError(`The task was not saved: ${result.error}`);
      } else if (result.task) {
        onSaved(result.task);
      }
    });
  }

  const deleteButton = onDelete && (
    <button
      type="button"
      onClick={() => onDelete(task)}
      disabled={isPending}
      className="btn btn-md mr-auto border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
    >
      Delete task
    </button>
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={onClose}
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-xl border border-gray-200 dark:border-gray-700
        bg-white dark:bg-gray-800 p-6 text-gray-900 dark:text-white shadow-xl backdrop:bg-black/50"
    >
      {canEdit ? (
        <form action={handleSubmit} className="flex flex-col gap-4">
          <h2 id={headingId} className="text-lg font-semibold">Edit task</h2>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${headingId}-title`} className={labelClass}>Title *</label>
            <input id={`${headingId}-title`} name="title" required defaultValue={task.title} className="input-base" />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${headingId}-description`} className={labelClass}>Description</label>
            <textarea
              id={`${headingId}-description`}
              name="description"
              rows={4}
              defaultValue={task.description ?? ""}
              className="input-base"
            />
          </div>

          <div className="flex flex-wrap gap-4">
            <div className="flex flex-1 flex-col gap-1">
              <label htmlFor={`${headingId}-column`} className={labelClass}>Column</label>
              <select id={`${headingId}-column`} name="column" defaultValue={task.column} className="input-base">
                {COLUMNS.map((column) => (
                  <option key={column.id} value={column.id}>{column.label}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-1 flex-col gap-1">
              <label htmlFor={`${headingId}-due`} className={labelClass}>Entrega</label>
              <input
                id={`${headingId}-due`}
                name="due_date"
                type="date"
                defaultValue={task.due_date ?? ""}
                className="input-base"
              />
            </div>
          </div>

          {canEditOriginLink ? (
            <>
              <OriginSheetSearch selected={sheet} onSelect={setSheet} />
              <input type="hidden" name="origin_sheet_id" value={sheet?.id ?? ""} />
            </>
          ) : (
            task.origin_sheet_code && (
              <div className="flex flex-col gap-1">
                <span className={labelClass}>Hoja de origen</span>
                <span>{task.origin_sheet_code}</span>
              </div>
            )
          )}

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            {deleteButton}
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="btn btn-md border border-gray-300 dark:border-gray-600"
            >
              Cancel
            </button>
            <button type="submit" disabled={isPending} className="btn btn-primary btn-md">
              {isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          <h2 id={headingId} className="text-lg font-semibold break-words">{task.title}</h2>
          {task.description && (
            <p className="whitespace-pre-wrap break-words text-gray-700 dark:text-gray-300">{task.description}</p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-gray-500 dark:text-gray-400">Column</dt>
            <dd>{columnLabel(task)}</dd>
            {task.due_date && (
              <>
                <dt className="text-gray-500 dark:text-gray-400">Entrega</dt>
                <dd>{formatDueDate(task.due_date)}</dd>
              </>
            )}
            {task.origin_sheet_code && (
              <>
                <dt className="text-gray-500 dark:text-gray-400">Hoja de origen</dt>
                <dd>{task.origin_sheet_code}</dd>
              </>
            )}
          </dl>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            {deleteButton}
            <button
              type="button"
              autoFocus
              onClick={() => dialogRef.current?.close()}
              className="btn btn-md border border-gray-300 dark:border-gray-600"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
