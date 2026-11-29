export interface WebhookAttemptLog {
  timestampIso: string;
  status: number;
  summary: string;
  topLevelKeys: string[];
  syncedDays: number;
  syncedWorkouts: number;
  error?: string;
}

let lastWebhookAttempt: WebhookAttemptLog | null = null;

export function recordWebhookAttempt(entry: WebhookAttemptLog): void {
  lastWebhookAttempt = {
    ...entry,
    topLevelKeys: entry.topLevelKeys.slice(0, 20),
  };
}

export function getLastWebhookAttempt(): WebhookAttemptLog | null {
  return lastWebhookAttempt;
}
