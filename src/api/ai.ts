import { invoke } from "@/api/tauri";
import type { StructuredCommitMessage } from "@/utils/git-types";

export interface SharedAiStatus {
  available: boolean;
  reason: string | null;
}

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
  diff: string;
}): Promise<GenerateCommitMessageResult> {
  return invoke<GenerateCommitMessageResult>("generate_commit_message", {
    input,
  });
}

export async function generateAiPrDescription(input: {
  commits: string[];
  context?: string;
}): Promise<GeneratePrDescriptionResult> {
  return invoke<GeneratePrDescriptionResult>("generate_pr_description", {
    input,
  });
}
