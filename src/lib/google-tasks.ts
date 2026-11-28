import { google } from "googleapis";
import {
  getAuthenticatedOAuth2Client,
  getGrantedGoogleScopes,
  GoogleCalendarAuthError,
  hasGoogleTasksScope,
  isGoogleOAuthConfigured,
  isInvalidGrantError,
  clearStoredGoogleTokens,
} from "@/lib/google-calendar";
import type { GoogleTaskItem, GoogleTasksResult } from "@/types/lifeos";

function extractGoogleErrorStatus(err: unknown): number | null {
  if (typeof err === "object" && err !== null) {
    const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown } };
    if (typeof e.code === "number") return e.code;
    if (typeof e.status === "number") return e.status;
    if (typeof e.response?.status === "number") return e.response.status;
  }
  return null;
}

export async function getGoogleTasks(): Promise<GoogleTasksResult> {
  if (!isGoogleOAuthConfigured()) {
    return { connected: false, enabled: false, tasks: [] };
  }

  try {
    const scopes = await getGrantedGoogleScopes();
    if (!hasGoogleTasksScope(scopes)) {
      return { connected: false, enabled: false, tasks: [] };
    }

    const handle = await getAuthenticatedOAuth2Client();
    if (!handle) {
      return { connected: false, enabled: false, tasks: [] };
    }

    const tasksApi = google.tasks({ version: "v1", auth: handle.oauth2Client });
    const listsRes = await tasksApi.tasklists.list({ maxResults: 10 });
    const taskLists = listsRes.data.items ?? [];

    const perList = await Promise.allSettled(
      taskLists
        .filter((list) => Boolean(list.id))
        .map(async (list) => {
          const res = await tasksApi.tasks.list({
            tasklist: list.id!,
            showCompleted: true,
            showHidden: false,
            maxResults: 50,
          });
          return {
            listId: list.id!,
            listTitle: list.title || "Google Tasks",
            items: res.data.items ?? [],
          };
        })
    );

    await handle.flushPendingPersistence();

    const tasks: GoogleTaskItem[] = [];
    for (const outcome of perList) {
      if (outcome.status !== "fulfilled") continue;
      const { listId, listTitle, items } = outcome.value;
      for (const item of items) {
        if (!item.id || !item.title?.trim()) continue;
        tasks.push({
          id: item.id,
          taskListId: listId,
          taskListTitle: listTitle,
          title: item.title.trim(),
          notes: item.notes ?? null,
          dueDate: item.due ? item.due.slice(0, 10) : null,
          completed: item.status === "completed",
        });
      }
    }

    tasks.sort((a, b) => Number(a.completed) - Number(b.completed));

    return {
      connected: true,
      enabled: true,
      tasks,
    };
  } catch (err) {
    if (isInvalidGrantError(err)) {
      await clearStoredGoogleTokens();
      return { connected: false, enabled: false, tasks: [] };
    }
    const status = extractGoogleErrorStatus(err);
    if (status === 403 || status === 401) {
      return {
        connected: true,
        enabled: false,
        tasks: [],
        errorHint:
          "Abilita 'Google Tasks API' su Google Cloud Console (e ricollega Google) per sincronizzare i To-Do di Google.",
      };
    }
    return {
      connected: true,
      enabled: false,
      tasks: [],
      errorHint:
        err instanceof Error
          ? err.message
          : "Impossibile leggere Google Tasks.",
    };
  }
}

export async function createGoogleTask(params: {
  title: string;
  dueDate?: string | null;
  notes?: string;
  taskListId?: string;
}): Promise<GoogleTaskItem> {
  const handle = await getAuthenticatedOAuth2Client();
  if (!handle) {
    throw new GoogleCalendarAuthError("Account Google non connesso.");
  }

  const tasksApi = google.tasks({ version: "v1", auth: handle.oauth2Client });
  const targetListId = params.taskListId || "@default";

  const response = await tasksApi.tasks.insert({
    tasklist: targetListId,
    requestBody: {
      title: params.title,
      ...(params.notes ? { notes: params.notes } : {}),
      ...(params.dueDate ? { due: `${params.dueDate}T00:00:00.000Z` } : {}),
    },
  });

  await handle.flushPendingPersistence();

  const created = response.data;
  if (!created.id) {
    throw new Error("Google Tasks non ha restituito un ID valido.");
  }

  return {
    id: created.id,
    taskListId: targetListId,
    taskListTitle: "Google Tasks",
    title: created.title ?? params.title,
    notes: created.notes ?? null,
    dueDate: created.due ? created.due.slice(0, 10) : null,
    completed: created.status === "completed",
  };
}

export async function toggleGoogleTask(
  taskListId: string,
  taskId: string,
  completed: boolean
): Promise<void> {
  const handle = await getAuthenticatedOAuth2Client();
  if (!handle) {
    throw new GoogleCalendarAuthError("Account Google non connesso.");
  }

  const tasksApi = google.tasks({ version: "v1", auth: handle.oauth2Client });
  await tasksApi.tasks.patch({
    tasklist: taskListId,
    task: taskId,
    requestBody: {
      status: completed ? "completed" : "needsAction",
      completed: completed ? new Date().toISOString() : null,
    },
  });

  await handle.flushPendingPersistence();
}

export async function deleteGoogleTask(
  taskListId: string,
  taskId: string
): Promise<void> {
  const handle = await getAuthenticatedOAuth2Client();
  if (!handle) {
    throw new GoogleCalendarAuthError("Account Google non connesso.");
  }

  const tasksApi = google.tasks({ version: "v1", auth: handle.oauth2Client });
  await tasksApi.tasks.delete({
    tasklist: taskListId,
    task: taskId,
  });

  await handle.flushPendingPersistence();
}
