import type { StructuredCommitMessage } from "@/utils/git-types";

const DEFAULT_COMMIT_TYPE = "feat";

export function parseCommitMessage(text: string): StructuredCommitMessage {
  const lines = text.trim().split("\n");
  const headerLine = lines[0] || "";
  const headerMatch = headerLine.match(/^(\w+)(?:\(([^)]*)\))?:\s*(.+)$/);
  const detailMatches = text.matchAll(/^-\s*(.+)$/gm);
  const details = [...detailMatches].map((match) => match[1].trim());

  return {
    type: headerMatch?.[1] || DEFAULT_COMMIT_TYPE,
    scope: headerMatch?.[2] || "",
    subject: headerMatch?.[3]?.trim() || "",
    details,
  };
}

export function formatCommitMessage(msg: StructuredCommitMessage): string {
  const header = msg.scope
    ? `${msg.type}(${msg.scope}): ${msg.subject}`
    : `${msg.type}: ${msg.subject}`;

  if (msg.details.length === 0) {
    return header;
  }

  const body = msg.details.map((detail) => `- ${detail}`).join("\n");
  return `${header}\n\n${body}`;
}
