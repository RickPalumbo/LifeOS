"use client";

import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckSquare,
  Loader2,
  Plus,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type {
  GoogleTaskItem,
  TodoCategory,
  TodoPriority,
  TodoRow,
} from "@/types/lifeos";

interface TodosPanelProps {
  defaultDate: string;
  todos: TodoRow[];
  googleTasks: GoogleTaskItem[];
  googleTasksConnected: boolean;
  googleTasksErrorHint: string | null;
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

type TodoFilter = "open" | "all" | "done";
type TodoTarget = "lifeos" | "google";

const CATEGORY_LABELS: Record<TodoCategory, string> = {
  STUDIO: "Studio",
  CORSA: "Corsa",
  SALUTE: "Salute",
  PERSONALE: "Personale",
};

const PRIORITY_STYLES: Record<TodoPriority, string> = {
  HIGH: "border-rose-500/40 bg-rose-500/12 text-rose-300",
  MEDIUM: "border-amber-500/40 bg-amber-500/12 text-amber-300",
  LOW: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

const PRIORITY_LABELS: Record<TodoPriority, string> = {
  HIGH: "Alta",
  MEDIUM: "Media",
  LOW: "Bassa",
};

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split("-");
  return `${parts[2] ?? ""}/${parts[1] ?? ""}`;
}

export function TodosPanel({
  defaultDate,
  todos,
  googleTasks,
  googleTasksConnected,
  googleTasksErrorHint,
  onRefresh,
  onNotify,
}: TodosPanelProps) {
  const [filter, setFilter] = useState<TodoFilter>("open");
  const [showForm, setShowForm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [target, setTarget] = useState<TodoTarget>("lifeos");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<TodoCategory>("STUDIO");
  const [priority, setPriority] = useState<TodoPriority>("MEDIUM");
  const [dueDate, setDueDate] = useState(defaultDate);

  const openCount =
    todos.filter((t) => !t.completed).length +
    googleTasks.filter((t) => !t.completed).length;
  const doneCount =
    todos.filter((t) => t.completed).length +
    googleTasks.filter((t) => t.completed).length;
  const totalCount = todos.length + googleTasks.length;

  const visibleLocalTodos = todos.filter((t) => {
    if (filter === "open") return !t.completed;
    if (filter === "done") return t.completed;
    return true;
  });

  const visibleGoogleTasks = googleTasks.filter((t) => {
    if (filter === "open") return !t.completed;
    if (filter === "done") return t.completed;
    return true;
  });

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!title.trim()) return;
    setIsSaving(true);
    try {
      if (target === "google" && googleTasksConnected) {
        const response = await fetch("/api/google-tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            dueDate: dueDate || null,
          }),
        });
        const body = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(body.error || "Errore creazione Google Task");
        }
        onNotify("success", "Attività salvata su Google Tasks.");
      } else {
        const response = await fetch("/api/todos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            category,
            priority,
            dueDate: dueDate || null,
          }),
        });
        const body = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(body.error || "Errore creazione attività");
        }
        onNotify("success", "Attività aggiunta alla lista To-Do.");
      }

      setTitle("");
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore creazione attività."
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleToggleLocal(todo: TodoRow) {
    setBusyId(`local-${todo.id}`);
    try {
      const response = await fetch(`/api/todos/${encodeURIComponent(todo.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: !todo.completed }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Errore aggiornamento attività");
      }
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore aggiornamento attività."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteLocal(id: string) {
    setBusyId(`local-${id}`);
    try {
      const response = await fetch(`/api/todos/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Errore eliminazione attività");
      }
      onNotify("info", "Attività eliminata.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Errore eliminazione attività."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleGoogle(task: GoogleTaskItem) {
    setBusyId(`gtask-${task.id}`);
    try {
      const response = await fetch(
        `/api/google-tasks/${encodeURIComponent(task.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskListId: task.taskListId,
            completed: !task.completed,
          }),
        }
      );
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Errore aggiornamento Google Task");
      }
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error
          ? err.message
          : "Errore aggiornamento Google Task."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteGoogle(task: GoogleTaskItem) {
    setBusyId(`gtask-${task.id}`);
    try {
      const response = await fetch(
        `/api/google-tasks/${encodeURIComponent(task.id)}?taskListId=${encodeURIComponent(task.taskListId)}`,
        {
          method: "DELETE",
        }
      );
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Errore eliminazione Google Task");
      }
      onNotify("info", "Attività eliminata da Google Tasks.");
      await onRefresh();
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error
          ? err.message
          : "Errore eliminazione Google Task."
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      aria-label="Lista To-Do personale"
      className="rounded-2xl border border-zinc-800/80 bg-[#18181B] p-5 shadow-xl shadow-black/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
            <CheckSquare className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-100">
              To-Do &amp; Google Tasks
            </h3>
            <p className="font-mono text-[11px] tabular-nums text-zinc-400">
              {openCount} da fare · {doneCount} completate
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
        >
          {showForm ? (
            <>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chiudi</span>
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Nuovo To-Do</span>
            </>
          )}
        </button>
      </div>

      {googleTasksErrorHint && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <span>{googleTasksErrorHint}</span>
        </div>
      )}

      {/* Filter Pills */}
      <div className="mt-3.5 flex flex-wrap gap-1.5">
        {(
          [
            { id: "open", label: `Da fare (${openCount})` },
            { id: "all", label: `Tutti (${totalCount})` },
            { id: "done", label: `Completati (${doneCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              filter === tab.id
                ? "bg-zinc-100 text-zinc-950"
                : "border border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Add Form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="mt-4 space-y-3 rounded-xl border border-emerald-500/30 bg-zinc-950/80 p-4"
        >
          {googleTasksConnected && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-zinc-400">Salva su:</span>
              <button
                type="button"
                onClick={() => setTarget("lifeos")}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  target === "lifeos"
                    ? "bg-emerald-500 text-zinc-950"
                    : "border border-zinc-700 bg-zinc-900 text-zinc-300"
                }`}
              >
                LifeOS
              </button>
              <button
                type="button"
                onClick={() => setTarget("google")}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  target === "google"
                    ? "bg-sky-500 text-zinc-950"
                    : "border border-zinc-700 bg-zinc-900 text-zinc-300"
                }`}
              >
                Google Tasks
              </button>
            </div>
          )}

          <label className="block space-y-1 text-xs">
            <span className="text-zinc-400">Titolo attività</span>
            <input
              type="text"
              maxLength={160}
              required
              placeholder="Es. Ripassare appunti Analisi / Preparare scarpe"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-emerald-500"
            />
          </label>

          <div className="grid grid-cols-3 gap-2">
            {target === "lifeos" && (
              <>
                <label className="space-y-1 text-xs">
                  <span className="text-zinc-400">Categoria</span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as TodoCategory)}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-zinc-400">Priorità</span>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TodoPriority)}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                  >
                    {Object.entries(PRIORITY_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            <label className="space-y-1 text-xs">
              <span className="text-zinc-400">Scadenza</span>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
          >
            {isSaving && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            )}
            <span>
              {isSaving
                ? "Salvataggio…"
                : target === "google"
                  ? "Aggiungi su Google Tasks"
                  : "Aggiungi To-Do"}
            </span>
          </button>
        </form>
      )}

      {/* Combined List */}
      {visibleLocalTodos.length === 0 && visibleGoogleTasks.length === 0 ? (
        <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
          Nessuna attività in questa vista.
        </div>
      ) : (
        <div className="mt-4 max-h-80 space-y-2 overflow-y-auto pr-1">
          {visibleGoogleTasks.map((task) => {
            const isBusy = busyId === `gtask-${task.id}`;
            return (
              <div
                key={`gtask-${task.taskListId}-${task.id}`}
                className={`flex items-start justify-between gap-2.5 rounded-xl border p-3 transition ${
                  task.completed
                    ? "border-zinc-800/60 bg-zinc-950/40 opacity-65"
                    : "border-sky-500/25 bg-sky-950/15"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleToggleGoogle(task)}
                  disabled={isBusy}
                  aria-label={
                    task.completed
                      ? `Segna "${task.title}" come da fare`
                      : `Segna "${task.title}" come completato`
                  }
                  className="mt-0.5 shrink-0 text-sky-400 transition hover:text-sky-300 disabled:opacity-40"
                >
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : task.completed ? (
                    <CheckSquare className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Square className="h-4 w-4 text-zinc-500" aria-hidden="true" />
                  )}
                </button>

                <div className="min-w-0 flex-1 space-y-1">
                  <p
                    className={`text-xs font-medium leading-snug ${
                      task.completed
                        ? "line-through text-zinc-500"
                        : "text-zinc-100"
                    }`}
                  >
                    {task.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    <span className="rounded border border-sky-500/35 bg-sky-500/12 px-1.5 py-0.5 text-sky-300">
                      Google Tasks
                    </span>
                    {task.dueDate && (
                      <span className="text-zinc-400">
                        entro {formatShortDate(task.dueDate)}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDeleteGoogle(task)}
                  disabled={isBusy}
                  aria-label={`Elimina ${task.title}`}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-500 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}

          {visibleLocalTodos.map((todo) => {
            const isBusy = busyId === `local-${todo.id}`;
            return (
              <div
                key={todo.id}
                className={`flex items-start justify-between gap-2.5 rounded-xl border p-3 transition ${
                  todo.completed
                    ? "border-zinc-800/60 bg-zinc-950/40 opacity-65"
                    : "border-zinc-800/90 bg-zinc-950/70"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleToggleLocal(todo)}
                  disabled={isBusy}
                  aria-label={
                    todo.completed
                      ? `Segna "${todo.title}" come da fare`
                      : `Segna "${todo.title}" come completato`
                  }
                  className="mt-0.5 shrink-0 text-emerald-400 transition hover:text-emerald-300 disabled:opacity-40"
                >
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : todo.completed ? (
                    <CheckSquare className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Square className="h-4 w-4 text-zinc-500" aria-hidden="true" />
                  )}
                </button>

                <div className="min-w-0 flex-1 space-y-1">
                  <p
                    className={`text-xs font-medium leading-snug ${
                      todo.completed
                        ? "line-through text-zinc-500"
                        : "text-zinc-100"
                    }`}
                  >
                    {todo.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                      {CATEGORY_LABELS[todo.category] ?? todo.category}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 ${PRIORITY_STYLES[todo.priority]}`}
                    >
                      {PRIORITY_LABELS[todo.priority]}
                    </span>
                    {todo.due_date && (
                      <span className="text-zinc-400">
                        entro {formatShortDate(todo.due_date)}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDeleteLocal(todo.id)}
                  disabled={isBusy}
                  aria-label={`Elimina ${todo.title}`}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-500 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
