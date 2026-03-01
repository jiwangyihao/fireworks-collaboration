/**
 * commit-location.ts
 * 智能检测提交在 GitHub 上的位置（上游/fork/未推送）
 */
import { checkCommitExists } from "@/utils/github-api";

// 缓存: commit hash -> "upstream" | "fork"
const commitLocationCache = new Map<string, "upstream" | "fork">();

export interface CommitLocationResult {
  location: "upstream" | "fork" | "not-pushed";
  repoUrl?: string;
}

/**
 * 检测提交在 GitHub 上的位置
 *
 * @param sha - 提交 hash
 * @param upstreamOwner - 上游仓库所有者
 * @param upstreamRepo - 上游仓库名
 * @param upstreamUrl - 上游仓库 URL
 * @param forkOwner - Fork 仓库所有者（当前用户）
 * @param forkUrl - Fork 仓库 URL
 * @returns 提交位置和对应的仓库 URL
 */
export async function getCommitLocation(
  sha: string,
  upstreamOwner: string,
  upstreamRepo: string,
  upstreamUrl: string,
  forkOwner: string | null,
  forkUrl: string | null
): Promise<CommitLocationResult> {
  // 检查缓存
  const cached = commitLocationCache.get(sha);

  if (cached === "upstream") {
    // 缓存为上游，直接返回
    return { location: "upstream", repoUrl: upstreamUrl };
  }

  if (cached === "fork") {
    // 缓存为 fork，但仍需检查是否已合并到上游
    const inUpstream = await checkCommitExists(
      upstreamOwner,
      upstreamRepo,
      sha
    );
    if (inUpstream) {
      // 已合并到上游，更新缓存
      commitLocationCache.set(sha, "upstream");
      return { location: "upstream", repoUrl: upstreamUrl };
    }
    // 仍在 fork 中
    return { location: "fork", repoUrl: forkUrl || undefined };
  }

  // 无缓存，先检查上游
  const inUpstream = await checkCommitExists(upstreamOwner, upstreamRepo, sha);
  if (inUpstream) {
    commitLocationCache.set(sha, "upstream");
    return { location: "upstream", repoUrl: upstreamUrl };
  }

  // 检查 fork
  if (forkOwner && forkUrl) {
    const inFork = await checkCommitExists(forkOwner, upstreamRepo, sha);
    if (inFork) {
      commitLocationCache.set(sha, "fork");
      return { location: "fork", repoUrl: forkUrl };
    }
  }

  // 都没有
  return { location: "not-pushed" };
}

/**
 * 构建提交的 GitHub URL
 */
export function buildCommitUrl(repoUrl: string, sha: string): string {
  let url = repoUrl;
  if (url.endsWith(".git")) url = url.slice(0, -4);
  return `${url}/commit/${sha}`;
}

/**
 * 构建文件的 GitHub URL
 */
export function buildFileUrl(
  repoUrl: string,
  sha: string,
  filePath: string
): string {
  let url = repoUrl;
  if (url.endsWith(".git")) url = url.slice(0, -4);
  return `${url}/blob/${sha}/${filePath}`;
}

/**
 * 清除提交位置缓存（用于测试或强制刷新）
 */
export function clearCommitLocationCache(): void {
  commitLocationCache.clear();
}
