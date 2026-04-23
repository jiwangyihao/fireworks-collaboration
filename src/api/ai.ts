import { invoke } from "@/api/tauri";
import { listen } from "@tauri-apps/api/event";
import type { StructuredCommitMessage } from "@/utils/git-types";

const SHARED_AI_PROGRESS_EVENT = "ai://progress";

export interface SharedAiStatus {
  available: boolean;
  reason: string | null;
}

export type SharedAiProgressEvent = {
  requestId: string;
  kind: "commit_message" | "pr_description";
  status: string;
};

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  model: string;
}

export interface GenerateCommitMessageResult extends StructuredCommitMessage {
  usage: AiUsage;
}

export interface GeneratePrDescriptionResult {
  title: string;
  body: string;
  usage: AiUsage;
}

export async function getSharedAiStatus(): Promise<SharedAiStatus> {
  return invoke<SharedAiStatus>("get_shared_ai_status");
}

export async function generateAiCommitMessage(input: {
  requestId: string;
  diff: string;
}): Promise<GenerateCommitMessageResult> {
  return invoke<GenerateCommitMessageResult>("generate_commit_message", {
    input,
  });
}

export async function generateAiPrDescription(input: {
  requestId: string;
  commits: string[];
  context?: string;
}): Promise<GeneratePrDescriptionResult> {
  return invoke<GeneratePrDescriptionResult>("generate_pr_description", {
    input,
  });
}

export async function listenSharedAiProgress(
  requestId: string,
  kind: SharedAiProgressEvent["kind"],
  onStatus: (status: string) => void,
): Promise<() => void> {
  return listen<SharedAiProgressEvent>(SHARED_AI_PROGRESS_EVENT, (event) => {
    const payload = event.payload;

    if (payload.requestId !== requestId || payload.kind !== kind) {
      return;
    }

    onStatus(payload.status);
  });
}
