/**
 * useAttachmentUpload.ts
 * E3.6: 附件上传到 _attachments 分支
 */
import { ref } from "vue";
import { useProjectStore } from "../stores/project";
import { useToastStore } from "../stores/toast";
import {
  checkBranchExists,
  checkFileExists,
  createEmptyBranch,
  uploadFileToRepo,
  SYSTEM_BRANCH_NAME,
} from "../utils/github-api";

export function useAttachmentUpload() {
  const projectStore = useProjectStore();
  const toast = useToastStore();

  const uploading = ref(false);
  const branchCreated = ref(false);

  /**
   * 确保 _attachments 分支存在
   * 首次调用时会提示用户
   */
  async function ensureAttachmentsBranch(): Promise<boolean> {
    const owner = projectStore.currentUser;
    const repo = projectStore.forkRepo?.name;

    if (!owner || !repo) {
      toast.error("无法获取仓库信息");
      return false;
    }

    try {
      // 检查分支是否已存在
      const exists = await checkBranchExists(owner, repo, SYSTEM_BRANCH_NAME);
      if (exists) {
        branchCreated.value = true;
        return true;
      }

      // 首次创建，创建分支
      toast.info(`正在创建 ${SYSTEM_BRANCH_NAME} 分支用于存储附件...`);
      await createEmptyBranch(owner, repo, SYSTEM_BRANCH_NAME);
      branchCreated.value = true;
      toast.success(`已创建 ${SYSTEM_BRANCH_NAME} 分支`);
      return true;
    } catch (error) {
      toast.error(`创建附件分支失败: ${error}`);
      return false;
    }
  }

  /**
   * 上传文件到 _attachments 分支
   * 返回文件的访问 URL
   */
  async function uploadFile(file: File): Promise<string | null> {
    const owner = projectStore.currentUser;
    const repo = projectStore.forkRepo?.name;

    if (!owner || !repo) {
      toast.error("无法获取仓库信息");
      return null;
    }

    uploading.value = true;
    try {
      // 确保分支存在
      const branchReady = await ensureAttachmentsBranch();
      if (!branchReady) {
        return null;
      }

      // 计算文件哈希 (SHA-256)
      const buffer = await file.arrayBuffer();
      const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .substring(0, 32); // 取前32位，类似 MD5 长度

      // 生成基于日期的路径: YYYY/MM/DD/hash.ext
      const date = new Date();
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      const ext = file.name.split(".").pop() || "bin";
      const fileName = `${hashHex}.${ext}`;
      const filePath = `${year}/${month}/${day}/${fileName}`;

      // 检查文件是否已存在
      const exists = await checkFileExists(
        owner,
        repo,
        SYSTEM_BRANCH_NAME,
        filePath,
      );

      if (exists) {
        // 如果存在，直接返回 URL
        toast.success("文件已存在，跳过上传");
        return `https://raw.githubusercontent.com/${owner}/${repo}/${SYSTEM_BRANCH_NAME}/${filePath}`;
      }

      // 读取文件为 Base64
      const base64 = await fileToBase64(file);

      // 上传文件
      const url = await uploadFileToRepo(
        owner,
        repo,
        SYSTEM_BRANCH_NAME,
        filePath,
        base64,
        `上传附件: ${file.name}`,
      );

      return url;
    } catch (error) {
      toast.error(`上传文件失败: ${error}`);
      return null;
    } finally {
      uploading.value = false;
    }
  }

  /**
   * 批量上传多个文件
   */
  async function uploadFiles(files: File[]): Promise<string[]> {
    const urls: string[] = [];
    for (const file of files) {
      const url = await uploadFile(file);
      if (url) {
        urls.push(url);
      }
    }
    return urls;
  }

  return {
    uploading,
    branchCreated,
    ensureAttachmentsBranch,
    uploadFile,
    uploadFiles,
  };
}

/**
 * 将 File 转换为 Base64 字符串（不含前缀）
 */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // 移除 "data:xxx;base64," 前缀
      const base64 = result.split(",")[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
