/**
 * Token Usage Tracker
 *
 * 追踪 AI Token 用量，与 worktree 生命周期绑定。
 * - 使用后端 KV 存储进行持久化（存储在 app_config_dir/kv/ 目录下）
 * - Token 数据随 worktree 创建而初始化，随 worktree 删除而清理
 * - 不再限制历史条数，保留完整的 worktree 生命周期内所有记录
 */

import { invoke } from "@tauri-apps/api/core";

// ============================================================================
// Types
// ============================================================================

export interface TokenUsageRecord {
  timestamp: number;
  promptTokens: number;
  completionTokens: number;
  model: string;
  action: "commit_message" | "other"; // 扩展点：未来可追踪不同 AI 操作
}

// 简单的事件总线
type TokenUpdateListener = (usage: WorktreeTokenUsage) => void;
const listeners: TokenUpdateListener[] = [];

/**
 * 注册 Token 更新监听器
 */
export function onTokenUpdate(listener: TokenUpdateListener) {
  listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index > -1) listeners.splice(index, 1);
  };
}

/**
 * 触发更新事件
 */
function notifyListeners(usage: WorktreeTokenUsage) {
  listeners.forEach((listener) => listener(usage));
}

export interface WorktreeTokenUsage {
  worktreePath: string;
  branch: string;
  createdAt: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  history: TokenUsageRecord[];
}

// ============================================================================
// Constants
// ============================================================================

const STORAGE_PREFIX = "ai-tokens:";

// ============================================================================
// In-Memory Cache
// ============================================================================

const cache = new Map<string, WorktreeTokenUsage>();

/**
 * Normalize worktree path for consistent storage keys.
 * Converts backslashes to forward slashes and lowercases for case-insensitive matching.
 */
function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

/**
 * Get the storage key for a worktree.
 */
function getStorageKey(worktreePath: string): string {
  return `${STORAGE_PREFIX}${normalizePath(worktreePath)}`;
}

// ============================================================================
// Backend KV API Wrappers
// ============================================================================

async function kvGet(key: string): Promise<string | null> {
  try {
    return await invoke<string | null>("kv_get", { key });
  } catch (e) {
    console.warn(`KV get failed for key ${key}:`, e);
    return null;
  }
}

async function kvSet(key: string, value: string): Promise<void> {
  try {
    await invoke("kv_set", { key, value });
  } catch (e) {
    console.warn(`KV set failed for key ${key}:`, e);
  }
}

async function kvDelete(key: string): Promise<void> {
  try {
    await invoke("kv_delete", { key });
  } catch (e) {
    console.warn(`KV delete failed for key ${key}:`, e);
  }
}

async function kvListPrefix(prefix: string): Promise<string[]> {
  try {
    return await invoke<string[]>("kv_list_prefix", { prefix });
  } catch (e) {
    console.warn(`KV list prefix failed for ${prefix}:`, e);
    return [];
  }
}

// ============================================================================
// Core API
// ============================================================================

/**
 * Initialize token tracking for a new worktree.
 * Should be called when a worktree is created.
 *
 * @param worktreePath - The path to the worktree
 * @param branch - The branch name
 */
export function initTokenTracking(
  worktreePath: string,
  branch: string
): WorktreeTokenUsage {
  const key = getStorageKey(worktreePath);
  const normalizedPath = normalizePath(worktreePath);

  // Check cache first
  if (cache.has(normalizedPath)) {
    return cache.get(normalizedPath)!;
  }

  const usage: WorktreeTokenUsage = {
    worktreePath,
    branch,
    createdAt: Date.now(),
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    history: [],
  };

  cache.set(normalizedPath, usage);

  // Persist to backend (fire and forget)
  kvSet(key, JSON.stringify(usage));

  return usage;
}

/**
 * Get token usage for a specific worktree.
 * This is synchronous and returns cached data if available.
 * For fresh data, use loadTokenUsage() first.
 *
 * @param worktreePath - The path to the worktree
 * @returns The token usage data, or null if not found
 */
export function getTokenUsage(worktreePath: string): WorktreeTokenUsage | null {
  const normalizedPath = normalizePath(worktreePath);
  return cache.get(normalizedPath) || null;
}

/**
 * Load token usage from backend storage.
 * Use this to populate the cache when entering a worktree.
 *
 * @param worktreePath - The path to the worktree
 * @returns The token usage data, or null if not found
 */
export async function loadTokenUsage(
  worktreePath: string
): Promise<WorktreeTokenUsage | null> {
  const key = getStorageKey(worktreePath);
  const normalizedPath = normalizePath(worktreePath);

  // Check cache first
  if (cache.has(normalizedPath)) {
    return cache.get(normalizedPath)!;
  }

  // Load from backend
  const data = await kvGet(key);
  if (!data) return null;

  try {
    const usage = JSON.parse(data) as WorktreeTokenUsage;
    cache.set(normalizedPath, usage);
    return usage;
  } catch (e) {
    console.warn(`Failed to parse token usage for ${worktreePath}:`, e);
    return null;
  }
}

/**
 * Record token usage for a worktree.
 * Creates tracking entry if it doesn't exist.
 *
 * @param worktreePath - The path to the worktree
 * @param branch - The current branch name
 * @param promptTokens - Number of prompt tokens used
 * @param completionTokens - Number of completion tokens used
 * @param model - The AI model used
 * @param action - The type of AI action (default: "commit_message")
 * @returns The updated token usage data
 */
export function recordTokenUsage(
  worktreePath: string,
  branch: string,
  promptTokens: number,
  completionTokens: number,
  model: string,
  action: TokenUsageRecord["action"] = "commit_message"
): WorktreeTokenUsage {
  const key = getStorageKey(worktreePath);
  const normalizedPath = normalizePath(worktreePath);

  // Get existing or create new
  let usage = cache.get(normalizedPath);

  if (!usage) {
    usage = {
      worktreePath: normalizedPath, // 存储规范化后的路径
      branch,
      createdAt: Date.now(),
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      history: [],
    };
  }

  // Create new record
  const record: TokenUsageRecord = {
    timestamp: Date.now(),
    promptTokens,
    completionTokens,
    model,
    action,
  };

  // Update totals
  usage.totalPromptTokens += promptTokens;
  usage.totalCompletionTokens += completionTokens;
  usage.branch = branch; // Update to current branch
  usage.history.push(record);

  // Update cache
  cache.set(normalizedPath, usage);

  // Notify listeners
  notifyListeners(usage);

  // Persist to backend (fire and forget)
  kvSet(key, JSON.stringify(usage));

  return usage;
}

/**
 * Get total tokens used for a worktree.
 *
 * @param worktreePath - The path to the worktree
 * @returns The total number of tokens used
 */
export function getTotalTokens(worktreePath: string): number {
  const usage = getTokenUsage(worktreePath);
  if (!usage) return 0;
  return usage.totalPromptTokens + usage.totalCompletionTokens;
}

/**
 * Clear token usage for a specific worktree.
 * Should be called when a worktree is deleted.
 *
 * @param worktreePath - The path to the worktree
 */
export function clearTokenUsage(worktreePath: string): void {
  const key = getStorageKey(worktreePath);
  const normalizedPath = normalizePath(worktreePath);

  // Remove from cache
  cache.delete(normalizedPath);

  // Remove from backend (fire and forget)
  kvDelete(key);
}

/**
 * Get all tracked worktrees.
 *
 * @returns Array of worktree paths that have token tracking data
 */
export async function getAllTrackedWorktrees(): Promise<string[]> {
  const keys = await kvListPrefix(STORAGE_PREFIX);
  return keys.map((key) => key.substring(STORAGE_PREFIX.length));
}

/**
 * Get all token usages.
 *
 * @returns Array of all worktree token usage data
 */
export async function getAllTokenUsages(): Promise<WorktreeTokenUsage[]> {
  const keys = await kvListPrefix(STORAGE_PREFIX);
  const usages: WorktreeTokenUsage[] = [];

  for (const key of keys) {
    const data = await kvGet(key);
    if (data) {
      try {
        usages.push(JSON.parse(data) as WorktreeTokenUsage);
      } catch {
        // Skip corrupted entries
      }
    }
  }

  return usages;
}

// ============================================================================
// Formatting Utilities
// ============================================================================

/**
 * Format token count for display (e.g., "12.5K").
 *
 * @param tokens - The number of tokens
 * @returns Formatted string
 */
export function formatTokenCount(tokens: number): string {
  if (tokens < 1000) return tokens.toString();
  if (tokens < 1000000) return (tokens / 1000).toFixed(1) + "K";
  return (tokens / 1000000).toFixed(2) + "M";
}

/**
 * Estimate cost based on token usage (rough estimate).
 * Uses DeepSeek V3 pricing as reference: ~$0.27/1M input, ~$1.10/1M output
 *
 * @param usage - The token usage data
 * @returns Estimated cost in USD
 */
export function estimateCost(usage: WorktreeTokenUsage): number {
  const inputCost = (usage.totalPromptTokens / 1000000) * 0.27;
  const outputCost = (usage.totalCompletionTokens / 1000000) * 1.1;
  return inputCost + outputCost;
}

/**
 * Format cost for display.
 *
 * @param cost - The cost in USD
 * @returns Formatted string (e.g., "$0.01")
 */
export function formatCost(cost: number): string {
  if (cost < 0.01) return "<$0.01";
  return `$${cost.toFixed(2)}`;
}
