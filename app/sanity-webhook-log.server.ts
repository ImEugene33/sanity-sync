export type SanityWebhookLogLevel = "info" | "error";

export type SanityWebhookLogEntry = {
  id: string;
  at: string;
  level: SanityWebhookLogLevel;
  message: string;
  data?: unknown;
};

const MAX_ENTRIES = 200;
const entries: SanityWebhookLogEntry[] = [];

function makeId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function addSanityWebhookLog(
  level: SanityWebhookLogLevel,
  message: string,
  data?: unknown,
) {
  entries.unshift({
    id: makeId(),
    at: new Date().toISOString(),
    level,
    message,
    data,
  });

  if (entries.length > MAX_ENTRIES) {
    entries.length = MAX_ENTRIES;
  }
}

export function listSanityWebhookLogs(limit = 50): SanityWebhookLogEntry[] {
  return entries.slice(0, Math.max(0, Math.min(limit, MAX_ENTRIES)));
}

