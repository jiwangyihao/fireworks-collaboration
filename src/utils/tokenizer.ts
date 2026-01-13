/**
 * Tokenizer Service
 *
 * 使用 HuggingFace Transformers.js 提供精确的 token 计数。
 * 支持从环境变量配置 tokenizer 模型 ID。
 */

import {
  AutoTokenizer,
  env,
  type PreTrainedTokenizer,
} from "@huggingface/transformers";

// ============================================================================
// Configuration
// ============================================================================

/**
 * 从环境变量获取 HuggingFace tokenizer 模型 ID。
 * 环境变量: VITE_AI_HF_TOKENIZER
 * 默认值: deepseek-ai/DeepSeek-V3 (使用与 DeepSeek V3 兼容的 tokenizer)
 */
function getTokenizerModelId(): string {
  return import.meta.env.VITE_AI_HF_TOKENIZER || "deepseek-ai/DeepSeek-V3";
}

// ============================================================================
// Tokenizer Instance Management
// ============================================================================

let tokenizer: PreTrainedTokenizer | null = null;
let tokenizerLoading: Promise<PreTrainedTokenizer> | null = null;
let tokenizerError: Error | null = null;

/**
 * 配置 transformers.js 环境。
 * 可以在这里设置本地缓存路径等。
 */
function configureEnvironment(): void {
  // 允许从远程下载模型（首次使用时）
  env.allowRemoteModels = true;

  // 使用浏览器缓存（IndexedDB）
  env.useBrowserCache = true;

  // 如果将来需要本地缓存，可以在这里配置
  // env.localModelPath = '/path/to/local/models';
  // env.allowRemoteModels = false;
}

/**
 * 获取 tokenizer 实例（惰性加载，单例模式）。
 *
 * @returns Promise<PreTrainedTokenizer> tokenizer 实例
 * @throws Error 如果 tokenizer 加载失败
 */
export async function getTokenizer(): Promise<PreTrainedTokenizer> {
  // 如果已有加载好的 tokenizer，直接返回
  if (tokenizer) {
    return tokenizer;
  }

  // 如果之前加载失败，抛出错误
  if (tokenizerError) {
    throw tokenizerError;
  }

  // 如果正在加载中，返回现有的 Promise
  if (tokenizerLoading) {
    return tokenizerLoading;
  }

  // 开始加载
  const modelId = getTokenizerModelId();
  console.log(`[Tokenizer] Loading tokenizer: ${modelId}`);

  configureEnvironment();

  tokenizerLoading = AutoTokenizer.from_pretrained(modelId, {
    // 使用进度回调（可选）
    progress_callback: (progress: { status: string; progress?: number }) => {
      if (progress.progress !== undefined) {
        console.log(
          `[Tokenizer] Loading ${modelId}: ${Math.round(progress.progress * 100)}%`
        );
      }
    },
  })
    .then((tok) => {
      tokenizer = tok;
      tokenizerLoading = null;
      console.log(`[Tokenizer] Loaded successfully: ${modelId}`);
      return tok;
    })
    .catch((error) => {
      tokenizerError = error;
      tokenizerLoading = null;
      console.error(`[Tokenizer] Failed to load ${modelId}:`, error);
      throw error;
    });

  return tokenizerLoading;
}

/**
 * 重置 tokenizer（用于测试或切换模型）。
 */
export function resetTokenizer(): void {
  tokenizer = null;
  tokenizerLoading = null;
  tokenizerError = null;
}

/**
 * 检查 tokenizer 是否已加载。
 */
export function isTokenizerLoaded(): boolean {
  return tokenizer !== null;
}

/**
 * 检查 tokenizer 是否正在加载。
 */
export function isTokenizerLoading(): boolean {
  return tokenizerLoading !== null;
}

// ============================================================================
// Token Counting API
// ============================================================================

/**
 * 计算文本的 token 数量。
 *
 * @param text 要计算的文本
 * @returns Promise<number> token 数量
 */
export async function countTokens(text: string): Promise<number> {
  const tok = await getTokenizer();
  const encoded = tok.encode(text);
  return encoded.length;
}

/**
 * 计算多个文本的 token 数量。
 *
 * @param texts 要计算的文本数组
 * @returns Promise<number[]> 每个文本的 token 数量
 */
export async function countTokensBatch(texts: string[]): Promise<number[]> {
  const tok = await getTokenizer();
  return texts.map((text) => tok.encode(text).length);
}

/**
 * 估算文本的 token 数量（快速，不需要加载 tokenizer）。
 * 这是一个后备方案，当 tokenizer 未加载时使用。
 *
 * @param text 要估算的文本
 * @returns number 估算的 token 数量
 */
export function estimateTokens(text: string): number {
  // 中文：~1.8 tokens per char
  // 英文：~4 chars per token
  // 代码符号：~0.5 tokens per char

  const chineseChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const codeChars = (text.match(/[{}()\[\]<>=;:,.'"`+\-*/\\|&!?@#$%^~]/g) || [])
    .length;
  const otherChars = text.length - chineseChars - codeChars;

  return Math.ceil(
    chineseChars * 1.8 + // 中文按 1.8 token/char
      codeChars * 0.5 + // 代码符号按 0.5 token/char
      otherChars / 3.5 // 其他按 3.5 char/token
  );
}

/**
 * 智能计算 token 数量：
 * - 如果 tokenizer 已加载，使用精确计算
 * - 如果未加载，使用估算
 *
 * @param text 要计算的文本
 * @returns Promise<{ count: number; exact: boolean }> token 数量和是否精确
 */
export async function countTokensSmart(
  text: string
): Promise<{ count: number; exact: boolean }> {
  if (isTokenizerLoaded()) {
    const count = await countTokens(text);
    return { count, exact: true };
  }

  // 如果 tokenizer 正在加载，等待它
  if (isTokenizerLoading()) {
    try {
      const count = await countTokens(text);
      return { count, exact: true };
    } catch {
      // 加载失败，使用估算
      return { count: estimateTokens(text), exact: false };
    }
  }

  // Tokenizer 未加载，尝试加载（后台）
  getTokenizer().catch(() => {
    // 忽略加载错误，下次调用会重试
  });

  // 同时返回估算值
  return { count: estimateTokens(text), exact: false };
}

// ============================================================================
// Tokenizer Info
// ============================================================================

/**
 * 获取当前配置的 tokenizer 模型 ID。
 */
export function getConfiguredModelId(): string {
  return getTokenizerModelId();
}

/**
 * 获取 tokenizer 的词汇表大小。
 */
export async function getVocabSize(): Promise<number> {
  const tok = await getTokenizer();
  // @ts-expect-error - vocab 可能不在类型定义中
  return tok.model?.vocab?.length || tok.vocab?.length || 0;
}
