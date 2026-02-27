/**
 * Markdown 渲染工具
 * 基于 unified + remark + rehype 生态
 */
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import rehypeHighlight from "rehype-highlight";

// 创建 Markdown 处理器
const processor = unified()
  .use(remarkParse) // 解析 Markdown
  .use(remarkGfm) // 支持 GitHub Flavored Markdown
  .use(remarkRehype, { allowDangerousHtml: true }) // 转换为 HTML AST
  .use(rehypeHighlight, { detect: true }) // 代码高亮
  .use(rehypeStringify, { allowDangerousHtml: true }); // 输出 HTML

/**
 * 将 Markdown 文本渲染为 HTML
 * @param markdown Markdown 文本
 * @returns HTML 字符串
 */
export async function renderMarkdown(markdown: string): Promise<string> {
  if (!markdown || !markdown.trim()) {
    return "";
  }

  try {
    const file = await processor.process(markdown);
    return String(file);
  } catch (error) {
    console.error("Markdown rendering failed:", error);
    // 返回转义后的原始文本作为 fallback
    return `<pre>${escapeHtml(markdown)}</pre>`;
  }
}

/**
 * 同步版本的 Markdown 渲染（用于简单场景）
 */
export function renderMarkdownSync(markdown: string): string {
  if (!markdown || !markdown.trim()) {
    return "";
  }

  try {
    const file = processor.processSync(markdown);
    return String(file);
  } catch (error) {
    console.error("Markdown rendering failed:", error);
    return `<pre>${escapeHtml(markdown)}</pre>`;
  }
}

/**
 * 转义 HTML 特殊字符
 */
function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  };
  return text.replace(/[&<>"']/g, (char) => map[char] || char);
}
