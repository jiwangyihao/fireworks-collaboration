/**
 * Git related types shared across modules.
 */

export interface FileDiff {
  path: string;
  oldPath?: string; // For renames
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  hunks: string[]; // Individual change hunks
  tokenCount?: number; // Exact token count (populated async)
  isDiscarded?: boolean; // Whether content is discarded due to size
  summary?: string; // AI generated summary for this file
}

export interface StructuredDiff {
  files: FileDiff[];
  totalAdditions: number;
  totalDeletions: number;
  summary: string;
  tokenCount?: number; // Total token count
}

export interface StructuredCommitMessage {
  type: string;
  scope: string;
  subject: string;
  details: string[];
}
