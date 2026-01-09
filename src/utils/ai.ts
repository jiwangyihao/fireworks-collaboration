export interface AIConfig {
  endpoint: string;
  model: string;
  apiKey: string;
}

/**
 * Generate a commit message using AI based on the provided diff.
 *
 * @param diff The git diff content
 * @param config AI configuration (endpoint, model, apiKey)
 * @returns The generated commit message
 */
export async function generateCommitMessage(
  diff: string,
  config: AIConfig
): Promise<string> {
  const prompt = `
You are a senior developer. Generate a Conventional Commits compliant commit message for the following Git Diff.

Requirements:
1. Format: <type>(<scope>): <subject>
   - <detailed bullet point 1>
   - <detailed bullet point 2>
2. Language: Type/Scope in English, Subject/Details in Chinese.
3. Content:
   - Subject: Concise summary (under 50 chars).
   - Details: Detailed list of changes.
4. Output: Only the commit message, no explanation.

Diff context:
${diff.slice(0, 4000)}
    `;

  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      }),
    });

    if (!response.ok) {
      throw new Error(`AI API request failed: ${response.statusText}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || "";
    return content.trim();
  } catch (error) {
    console.error("Failed to generate commit message:", error);
    throw error;
  }
}
