/**
 * useExternalLink.ts
 * 处理外部链接打开
 * 目前使用 Tauri 的 open API 打开系统默认浏览器
 * 未来可以在此扩展为内置浏览器
 */
import { open } from "@tauri-apps/plugin-shell";
import { useToastStore } from "../stores/toast";

export function useExternalLink() {
  const toast = useToastStore();

  /**
   * 打开外部链接
   * @param url 链接地址
   */
  async function openExternal(url: string) {
    if (!url) return;

    try {
      // 检查是否是有效的 URL
      new URL(url); // 验证 URL 格式

      // 目前直接使用系统浏览器打开
      await open(url);
    } catch (e) {
      console.error("Failed to open external link:", e);
      toast.error(`无法打开链接: ${url}`);
    }
  }

  /**
   * 处理点击事件，拦截 a 标签
   * @param event 点击事件
   */
  function handleLinkClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    // 查找最近的 a 标签
    const link = target.closest("a");

    if (link && link.href) {
      // 阻止默认行为（在 WebView 中导航）
      event.preventDefault();
      openExternal(link.href);
    }
  }

  return {
    openExternal,
    handleLinkClick,
  };
}
