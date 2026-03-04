import { fetch as tauriFetch } from "@/api/tauri-fetch";
import { loadAccessToken } from "@/utils/github-auth";

// GitHub API 基础配置
const GITHUB_API_BASE = "https://api.github.com";

// 获取认证头
async function getAuthHeaders(): Promise<HeadersInit> {
  const token = await loadAccessToken();
  if (!token) {
    throw new Error("未找到访问令牌，请先登录");
  }

  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github.v3+json",
    "Content-Type": "application/json",
  };
}

// 发送 GraphQL 请求
export async function graphqlQuery(
  query: string,
  variables?: any,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(`${GITHUB_API_BASE}/graphql`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `GraphQL 请求失败: ${errorData.message || response.statusText}`,
      );
    }

    const result = await response.json();
    if (result.errors) {
      throw new Error(`GraphQL Error: ${result.errors[0].message}`);
    }

    return result.data;
  } catch (error) {
    throw new Error(`GraphQL 请求报错: ${error}`);
  }
}

// Base64 帮助函数：处理 UTF-8 字符（中文等）由于 btoa 仅支持 Latin1 的问题
export function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUtf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// Fork 仓库
export async function forkRepository(
  owner: string,
  repo: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/forks`,
      {
        method: "POST",
        headers,
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `Fork 仓库失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`Fork 仓库失败: ${error}`);
  }
}

// 创建 Pull Request
export async function createPullRequest(
  owner: string,
  repo: string,
  data: {
    title: string;
    body?: string;
    head: string; // 源分支，格式: "username:branch"
    base: string; // 目标分支，通常是 "main" 或 "master"
    draft?: boolean;
  },
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `创建 PR 失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`创建 PR 失败: ${error}`);
  }
}

// 获取用户的SSH密钥列表
export async function listSSHKeys(): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(`${GITHUB_API_BASE}/user/keys`, {
      headers,
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取SSH密钥失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取SSH密钥失败: ${error}`);
  }
}

// 添加SSH密钥
export async function addSSHKey(title: string, key: string): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(`${GITHUB_API_BASE}/user/keys`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title,
        key,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `添加SSH密钥失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`添加SSH密钥失败: ${error}`);
  }
}

// 删除SSH密钥
export async function deleteSSHKey(keyId: number): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(`${GITHUB_API_BASE}/user/keys/${keyId}`, {
      method: "DELETE",
      headers,
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `删除SSH密钥失败: ${errorData.message || response.statusText}`,
      );
    }
  } catch (error) {
    throw new Error(`删除SSH密钥失败: ${error}`);
  }
}

export interface ReviewThread {
  root: any;
  replies: any[];
}

// 获取仓库信息
export async function getRepository(owner: string, repo: string): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}`,
      {
        headers,
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取仓库信息失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取仓库信息失败: ${error}`);
  }
}

// 检查是否已经fork了仓库并获取同步状态
export async function checkIfForked(
  owner: string,
  repo: string,
  username: string,
): Promise<{
  isForked: boolean;
  syncStatus?: {
    aheadBy: number;
    behindBy: number;
    isSynced: boolean;
  };
  forkData?: any;
}> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${username}/${repo}`,
      {
        headers,
      },
    );

    if (response.ok) {
      const repoData = await response.json();
      const isForked =
        repoData.fork && repoData.parent?.full_name === `${owner}/${repo}`;

      if (isForked) {
        // 获取同步状态
        const syncStatus = await getForkSyncStatus(username, repo, owner, repo);
        return {
          isForked: true,
          syncStatus,
          forkData: repoData,
        };
      }
    }

    return { isForked: false };
  } catch (error) {
    console.error("检查fork状态失败:", error);
    return { isForked: false };
  }
}

// 获取Fork与上游的同步状态
export async function getForkSyncStatus(
  forkOwner: string,
  forkRepo: string,
  upstreamOwner: string,
  upstreamRepo: string,
  baseBranch: string = "main",
): Promise<{
  aheadBy: number;
  behindBy: number;
  isSynced: boolean;
}> {
  try {
    const headers = await getAuthHeaders();

    // 比较Fork和上游仓库的主分支
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${upstreamOwner}/${upstreamRepo}/compare/${baseBranch}...${forkOwner}:${baseBranch}`,
      {
        headers,
      },
    );

    if (!response.ok) {
      // 如果主分支不存在，尝试master分支
      if (baseBranch === "main") {
        return await getForkSyncStatus(
          forkOwner,
          forkRepo,
          upstreamOwner,
          upstreamRepo,
          "master",
        );
      }
      throw new Error(`获取同步状态失败: ${response.statusText}`);
    }

    const compareData = await response.json();

    return {
      aheadBy: compareData.ahead_by || 0,
      behindBy: compareData.behind_by || 0,
      isSynced:
        (compareData.ahead_by || 0) === 0 && (compareData.behind_by || 0) === 0,
    };
  } catch (error) {
    throw new Error(`获取同步状态失败: ${error}`);
  }
}

// 同步Fork仓库
export async function syncFork(
  forkOwner: string,
  forkRepo: string,
  branch: string = "main",
): Promise<any> {
  try {
    const headers = await getAuthHeaders();

    // 使用GitHub的Fork同步API
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${forkOwner}/${forkRepo}/merge-upstream`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          branch: branch,
        }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      // 如果是主分支不存在，尝试master分支
      if (branch === "main" && errorData.message?.includes("branch")) {
        return await syncFork(forkOwner, forkRepo, "master");
      }
      throw new Error(
        `同步Fork失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`同步Fork失败: ${error}`);
  }
}

// 强制同步Fork仓库（丢弃fork的所有变更，完全与上游同步）
export async function forceSyncFork(
  forkOwner: string,
  forkRepo: string,
  upstreamOwner: string,
  upstreamRepo: string,
  branch: string = "main",
): Promise<any> {
  try {
    const headers = await getAuthHeaders();

    // 1. 获取上游仓库指定分支的最新commit SHA
    const upstreamBranchResponse = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${upstreamOwner}/${upstreamRepo}/branches/${branch}`,
      { headers },
    );

    if (!upstreamBranchResponse.ok) {
      // 如果main分支不存在，尝试master
      if (branch === "main") {
        return await forceSyncFork(
          forkOwner,
          forkRepo,
          upstreamOwner,
          upstreamRepo,
          "master",
        );
      }
      throw new Error(`获取上游分支失败: ${upstreamBranchResponse.statusText}`);
    }

    const upstreamBranchData = await upstreamBranchResponse.json();
    const upstreamCommitSha = upstreamBranchData.commit.sha;

    // 2. 更新fork的分支refs到上游的commit SHA（相当于force push）
    const updateRefResponse = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${forkOwner}/${forkRepo}/git/refs/heads/${branch}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          sha: upstreamCommitSha,
          force: true, // 强制更新，即使不是fast-forward
        }),
      },
    );

    if (!updateRefResponse.ok) {
      const errorData = await updateRefResponse.json();
      throw new Error(
        `强制同步失败: ${errorData.message || updateRefResponse.statusText}`,
      );
    }

    return await updateRefResponse.json();
  } catch (error) {
    throw new Error(`强制同步Fork失败: ${error}`);
  }
}

// 获取Fork仓库的默认分支
export async function getForkDefaultBranch(
  forkOwner: string,
  forkRepo: string,
): Promise<string> {
  try {
    const repoData = await getRepository(forkOwner, forkRepo);
    return repoData.default_branch || "main";
  } catch (error) {
    throw new Error(`获取默认分支失败: ${error}`);
  }
}

// 检查Fork是否可以同步（是否有权限）
export async function canSyncFork(
  forkOwner: string,
  forkRepo: string,
): Promise<boolean> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${forkOwner}/${forkRepo}`,
      {
        headers,
      },
    );

    if (response.ok) {
      const repoData = await response.json();
      // 检查是否是Fork且用户有推送权限
      return repoData.fork && repoData.permissions?.push === true;
    }

    return false;
  } catch (error) {
    console.error("检查同步权限失败:", error);
    return false;
  }
}

// 获取用户的仓库列表
export async function listUserRepositories(username?: string): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const url = username
      ? `${GITHUB_API_BASE}/users/${username}/repos`
      : `${GITHUB_API_BASE}/user/repos`;

    const response = await tauriFetch(url, {
      headers,
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取仓库列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取仓库列表失败: ${error}`);
  }
}

// 创建分支
export async function createBranch(
  owner: string,
  repo: string,
  branchName: string,
  fromSha: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/refs`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: fromSha,
        }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `创建分支失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`创建分支失败: ${error}`);
  }
}

// 获取分支信息
export async function getBranch(
  owner: string,
  repo: string,
  branch: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/branches/${branch}`,
      {
        headers,
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取分支信息失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取分支信息失败: ${error}`);
  }
}

// 获取文件内容
export async function getFileContent(
  owner: string,
  repo: string,
  path: string,
  ref?: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const url = new URL(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`,
    );
    if (ref) {
      url.searchParams.set("ref", ref);
    }

    const response = await tauriFetch(url.toString(), {
      headers,
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取文件内容失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取文件内容失败: ${error}`);
  }
}

// 创建或更新文件
export async function createOrUpdateFile(
  owner: string,
  repo: string,
  path: string,
  data: {
    message: string;
    content: string; // Base64 编码的内容
    sha?: string; // 如果是更新文件，需要提供现有文件的 SHA
    branch?: string;
  },
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify(data),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `创建/更新文件失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`创建/更新文件失败: ${error}`);
  }
}

// 获取仓库的Pull Request列表
export async function listPullRequests(
  owner: string,
  repo: string,
  options?: {
    state?: "open" | "closed" | "all";
    head?: string;
    base?: string;
    sort?: "created" | "updated" | "popularity" | "long-running";
    direction?: "asc" | "desc";
    per_page?: number;
  },
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const url = new URL(`${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls`);

    if (options?.state) url.searchParams.set("state", options.state);
    if (options?.head) url.searchParams.set("head", options.head);
    if (options?.base) url.searchParams.set("base", options.base);
    if (options?.sort) url.searchParams.set("sort", options.sort);
    if (options?.direction)
      url.searchParams.set("direction", options.direction);
    if (options?.per_page)
      url.searchParams.set("per_page", options.per_page.toString());

    const response = await tauriFetch(url.toString(), { headers });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取PR列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取PR列表失败: ${error}`);
  }
}

// 获取单个PR详情
export async function getPullRequest(
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取PR详情失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取PR详情失败: ${error}`);
  }
}

// 列出仓库所有分支
export async function listBranches(
  owner: string,
  repo: string,
  options?: {
    protected?: boolean;
    per_page?: number;
  },
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const url = new URL(`${GITHUB_API_BASE}/repos/${owner}/${repo}/branches`);

    if (options?.protected !== undefined) {
      url.searchParams.set("protected", options.protected.toString());
    }
    if (options?.per_page) {
      url.searchParams.set("per_page", options.per_page.toString());
    }

    const response = await tauriFetch(url.toString(), { headers });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取分支列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取分支列表失败: ${error}`);
  }
}

// 获取仓库贡献者列表
export async function listContributors(
  owner: string,
  repo: string,
  options?: {
    per_page?: number;
  },
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const url = new URL(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/contributors`,
    );

    if (options?.per_page) {
      url.searchParams.set("per_page", options.per_page.toString());
    }

    const response = await tauriFetch(url.toString(), { headers });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取贡献者列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取贡献者列表失败: ${error}`);
  }
}

// 获取仓库语言统计
export async function getLanguages(
  owner: string,
  repo: string,
): Promise<Record<string, number>> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/languages`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取语言统计失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取语言统计失败: ${error}`);
  }
}

// 获取最新release
export async function getLatestRelease(
  owner: string,
  repo: string,
): Promise<any | null> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/releases/latest`,
      { headers },
    );

    if (response.status === 404) {
      return null; // 没有release
    }

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取最新Release失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取最新Release失败: ${error}`);
  }
}

// 获取仓库提交列表
export async function listCommits(
  owner: string,
  repo: string,
  options?: {
    sha?: string; // 分支名或commit SHA
    per_page?: number;
  },
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const params = new URLSearchParams();
    if (options?.sha) params.append("sha", options.sha);
    if (options?.per_page)
      params.append("per_page", options.per_page.toString());

    const queryString = params.toString();
    const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/commits${queryString ? `?${queryString}` : ""}`;

    const response = await tauriFetch(url, { headers });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取提交列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取提交列表失败: ${error}`);
  }
}

// 检查提交是否存在于仓库（使用 HEAD 请求）
export async function checkCommitExists(
  owner: string,
  repo: string,
  sha: string,
): Promise<boolean> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/commits/${sha}`,
      { method: "HEAD", headers },
    );

    return response.ok;
  } catch (error) {
    return false;
  }
}

// 比较两个分支/提交的差异
export async function compareBranches(
  owner: string,
  repo: string,
  base: string,
  head: string,
): Promise<{
  ahead_by: number;
  behind_by: number;
  commits: any[];
  files: any[];
  status: string;
} | null> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/compare/${base}...${head}`,
      { headers },
    );

    if (!response.ok) {
      console.warn(`比较分支失败: ${response.status}`);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.error("比较分支时出错:", error);
    return null;
  }
}

// 获取仓库协作者列表
export async function listCollaborators(
  owner: string,
  repo: string,
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/collaborators`,
      { headers },
    );

    if (!response.ok) {
      // 403 means insifficient permissions, usually for public repos external users
      // In that case, we can't list collaborators, return empty array
      if (response.status === 403) return [];

      const errorData = await response.json();
      throw new Error(
        `获取协作者列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    console.warn("获取协作者列表失败:", error);
    return [];
  }
}

// 获取仓库标签列表
export async function listLabels(owner: string, repo: string): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/labels`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取标签列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    console.warn("获取标签列表失败:", error);
    return [];
  }
}

// 添加 Reviewers
export async function addReviewers(
  owner: string,
  repo: string,
  pullNumber: number,
  reviewers: string[],
): Promise<any> {
  if (!reviewers.length) return;
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/requested_reviewers`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ reviewers }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `添加 Reviewers 失败: ${errorData.message || response.statusText}`,
      );
    }
    return await response.json();
  } catch (error) {
    throw new Error(`添加 Reviewers 失败: ${error}`);
  }
}

// 添加 Assignees
export async function addAssignees(
  owner: string,
  repo: string,
  issueNumber: number,
  assignees: string[],
): Promise<any> {
  if (!assignees.length) return;
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/${issueNumber}/assignees`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ assignees }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `添加 Assignees 失败: ${errorData.message || response.statusText}`,
      );
    }
    return await response.json();
  } catch (error) {
    throw new Error(`添加 Assignees 失败: ${error}`);
  }
}

// 设置 Labels
export async function setLabels(
  owner: string,
  repo: string,
  issueNumber: number,
  labels: string[],
): Promise<any> {
  if (!labels.length) return;
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/${issueNumber}/labels`,
      {
        method: "POST", // POST adds labels, PUT replaces them. We act like adding/setting initial
        headers,
        body: JSON.stringify({ labels }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `设置 Labels 失败: ${errorData.message || response.statusText}`,
      );
    }
    return await response.json();
  } catch (error) {
    throw new Error(`设置 Labels 失败: ${error}`);
  }
}

// ============================================================================
// E3.5: PR Collaboration APIs
// ============================================================================

/**
 * 查找当前分支关联的 PR
 * @param owner 仓库所有者
 * @param repo 仓库名
 * @param branch 分支名（格式: "username:branch" 或 "branch"）
 * @param state PR 状态筛选
 */
export async function findPullRequest(
  owner: string,
  repo: string,
  branch: string,
  state: "open" | "closed" | "all" = "all",
): Promise<{
  open: any | null;
  merged: any | null;
  closed: any | null;
  all: any[];
}> {
  try {
    const headers = await getAuthHeaders();
    const params = new URLSearchParams({
      head: branch,
      state: state,
      per_page: "100",
    });

    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls?${params}`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `查找 PR 失败: ${errorData.message || response.statusText}`,
      );
    }

    const prs: any[] = await response.json();

    // 分类 PR
    const open = prs.find((pr) => pr.state === "open") || null;
    const merged = prs.find((pr) => pr.merged_at !== null) || null;
    const closed =
      prs.find((pr) => pr.state === "closed" && pr.merged_at === null) || null;

    return { open, merged, closed, all: prs };
  } catch (error) {
    throw new Error(`查找 PR 失败: ${error}`);
  }
}

/**
 * 创建 Review Comment (针对文件/行)
 */
export async function createReviewComment(
  owner: string,
  repo: string,
  pullNumber: number,
  body: string,
  path: string,
  commitId: string,
  line?: number,
  startLine?: number,
  side: "LEFT" | "RIGHT" = "RIGHT",
  startSide?: "LEFT" | "RIGHT",
) {
  try {
    const headers = await getAuthHeaders();

    const payload: any = {
      body,
      commit_id: commitId,
      path,
    };

    if (line !== undefined && line > 0) {
      payload.line = line;
      // The side for the *end* line of the comment
      payload.side = side;

      const isMultiline =
        startLine !== undefined &&
        startLine > 0 &&
        (startLine !== line || startSide !== side);

      if (isMultiline) {
        payload.start_line = startLine;
        // The side for the *start* line of the comment
        payload.start_side = startSide || side;
      }
    } else {
      // File-level comment
      payload.subject_type = "file";
    }

    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/comments`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.message || response.statusText);
    }

    return await response.json();
  } catch (error) {
    throw new Error(`创建 Review Comment 失败: ${error}`);
  }
}

/**
 * 获取 PR 的 Review Comments（代码行级评论）
 */
export async function listReviewComments(
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/comments`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取评论失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取评论失败: ${error}`);
  }
}

/**
 * 获取 PR 的 Issue Comments（普通评论，非代码行级）
 */
export async function listIssueComments(
  owner: string,
  repo: string,
  issueNumber: number,
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取评论失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取评论失败: ${error}`);
  }
}

/**
 * 获取 PR 的 Reviews（Approve/Request Changes/Comment）
 */
export async function listReviews(
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取 Reviews 失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取 Reviews 失败: ${error}`);
  }
}

/**
 * 获取 CI/CD Check Runs（GitHub Actions 状态）
 */
export async function listCheckRuns(
  owner: string,
  repo: string,
  ref: string,
): Promise<{
  total_count: number;
  check_runs: any[];
}> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/commits/${ref}/check-runs`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取 Check Runs 失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取 Check Runs 失败: ${error}`);
  }
}

/**
 * 合并 PR
 * @param mergeMethod 合并方式: merge(默认), squash, rebase
 */
export async function mergePullRequest(
  owner: string,
  repo: string,
  pullNumber: number,
  mergeMethod: "merge" | "squash" | "rebase" = "squash",
  commitTitle?: string,
  commitMessage?: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const body: any = {
      merge_method: mergeMethod,
    };

    if (commitTitle) body.commit_title = commitTitle;
    if (commitMessage) body.commit_message = commitMessage;

    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/merge`,
      {
        method: "PUT",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `合并 PR 失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`合并 PR 失败: ${error}`);
  }
}

/**
 * 获取 PR 的文件变更列表
 */
export async function listPullRequestFiles(
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<any[]> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/files`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取 PR 文件列表失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取 PR 文件列表失败: ${error}`);
  }
}

/**
 * PR 时间线事件类型
 */
export interface PrTimelineEvent {
  id: number;
  event: string; // 'committed' | 'labeled' | 'unlabeled' | 'assigned' | 'unassigned' | 'reviewed' | 'commented' | etc.
  created_at: string;
  actor?: { login: string; avatar_url: string };
  // 提交事件
  sha?: string;
  message?: string;
  commit_id?: string;
  committer?: { name: string; email: string; date: string };
  author?: { login: string; avatar_url: string };
  // 标签事件
  label?: { name: string; color: string };
  // 分配事件
  assignee?: { login: string; avatar_url: string };
  // 评论事件
  body?: string;
  user?: { login: string; avatar_url: string };
  html_url?: string;
  author_association?: string; // 'OWNER' | 'MEMBER' | 'CONTRIBUTOR' | 'COLLABORATOR' | 'NONE'
  // Review 事件
  state?: "approved" | "changes_requested" | "commented" | "dismissed";
  submitted_at?: string;
  // Review Comment 事件 (自定义扩展)
  path?: string;
  diff_hunk?: string;
  comments?: PrTimelineEvent[]; // 聚合的评论
  threads?: ReviewThread[]; // E3.5: 结构化的评论线程 (reviewed 事件专用)
}

/**
 * 获取 PR 的时间线事件
 */
export async function listPullRequestTimeline(
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<PrTimelineEvent[]> {
  try {
    const headers = await getAuthHeaders();
    // 使用 timeline preview API
    (headers as Record<string, string>)["Accept"] =
      "application/vnd.github.mockingbird-preview+json";

    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/${pullNumber}/timeline?per_page=100`,
      { headers },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `获取 PR 时间线失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`获取 PR 时间线失败: ${error}`);
  }
}

/**
 * 创建 issue/PR 评论
 */
export async function createIssueComment(
  owner: string,
  repo: string,
  issueNumber: number,
  body: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ body }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `发表评论失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`发表评论失败: ${error}`);
  }
}

/**
 * 更新 Pull Request (用于关闭、重新打开、修改标题等)
 */
export async function updatePullRequest(
  owner: string,
  repo: string,
  pullNumber: number,
  data: {
    title?: string;
    body?: string;
    state?: "open" | "closed";
    base?: string;
    maintainer_can_modify?: boolean;
  },
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify(data),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `更新 PR 失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`更新 PR 失败: ${error}`);
  }
}

// ============================================================================
// 附件上传相关函数（E3.6）
// ============================================================================

/**
 * 检查分支是否存在
 */
export async function checkBranchExists(
  owner: string,
  repo: string,
  branch: string,
): Promise<boolean> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/ref/heads/${branch}`,
      { headers },
    );
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * 创建空分支（orphan branch）
 * 用于创建 _attachments 这样的独立分支
 */
export async function createEmptyBranch(
  owner: string,
  repo: string,
  branchName: string,
): Promise<void> {
  try {
    const headers = await getAuthHeaders();

    // 1. 先创建一个 blob（README.md 内容）
    const readmeText = `# ${branchName}\n\nThis branch is used to store attachments (images, PDFs, etc.).\n\n**Do not delete this branch manually.**\n`;
    // 使用 TextEncoder 正确编码 UTF-8 为 Base64
    const encoder = new TextEncoder();
    const utf8Bytes = encoder.encode(readmeText);
    const readmeContent = btoa(String.fromCharCode(...utf8Bytes));
    const blobResponse = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/blobs`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: readmeContent,
          encoding: "base64",
        }),
      },
    );

    if (!blobResponse.ok) {
      const errorData = await blobResponse.json();
      throw new Error(errorData.message || blobResponse.statusText);
    }

    const blobData = await blobResponse.json();

    // 2. 创建一个包含 README.md 的 tree
    const treeResponse = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tree: [
            {
              path: "README.md",
              mode: "100644",
              type: "blob",
              sha: blobData.sha,
            },
          ],
        }),
      },
    );

    if (!treeResponse.ok) {
      const errorData = await treeResponse.json();
      throw new Error(errorData.message || treeResponse.statusText);
    }

    const treeData = await treeResponse.json();

    // 3. 创建一个指向 tree 的 commit
    const commitResponse = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/commits`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: `初始化 ${branchName} 分支用于存储附件`,
          tree: treeData.sha,
          parents: [], // orphan commit - 没有父提交
        }),
      },
    );

    if (!commitResponse.ok) {
      const errorData = await commitResponse.json();
      throw new Error(errorData.message || commitResponse.statusText);
    }

    const commitData = await commitResponse.json();

    // 4. 创建分支引用
    const refResponse = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/refs`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: commitData.sha,
        }),
      },
    );

    if (!refResponse.ok) {
      const errorData = await refResponse.json();
      throw new Error(errorData.message || refResponse.statusText);
    }
  } catch (error) {
    throw new Error(`创建分支 ${branchName} 失败: ${error}`);
  }
}

/**
 * 上传文件到仓库指定分支
 * 返回文件的 raw URL
 */
export async function uploadFileToRepo(
  owner: string,
  repo: string,
  branch: string,
  path: string,
  content: string, // Base64 编码的内容
  message: string,
): Promise<string> {
  try {
    const headers = await getAuthHeaders();

    // 检查文件是否已存在以获取 SHA
    let existingSha: string | undefined;
    try {
      const existingFile = await getFileContent(owner, repo, path, branch);
      existingSha = existingFile?.sha;
    } catch {
      // 文件不存在，这是正常的
    }

    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`,
      {
        method: "PUT",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message,
          content,
          branch,
          ...(existingSha && { sha: existingSha }),
        }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.message || response.statusText);
    }

    // 返回文件的 raw URL
    return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path}`;
  } catch (error) {
    throw new Error(`上传文件失败: ${error}`);
  }
}

/**
 * 系统保留分支名称
 */
export const SYSTEM_BRANCH_NAME = "_attachments";

/**
 * 检查分支名是否为系统保留
 */
export function isSystemBranch(branchName: string): boolean {
  return branchName.startsWith("_");
}

/**
 * 检查文件是否存在
 */
export async function checkFileExists(
  owner: string,
  repo: string,
  branch: string,
  path: string,
): Promise<boolean> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}?ref=${branch}`,
      {
        method: "HEAD", // 只获取 headers，不下载内容
        headers,
      },
    );
    return response.ok;
  } catch (error) {
    return false;
  }
}

// 更新 Issue 评论
export async function updateIssueComment(
  owner: string,
  repo: string,
  commentId: number,
  body: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/comments/${commentId}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ body }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `更新评论失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`更新评论失败: ${error}`);
  }
}

// 删除 Issue 评论
export async function deleteIssueComment(
  owner: string,
  repo: string,
  commentId: number,
): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/comments/${commentId}`,
      {
        method: "DELETE",
        headers,
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `删除评论失败: ${errorData.message || response.statusText}`,
      );
    }
  } catch (error) {
    throw new Error(`删除评论失败: ${error}`);
  }
}

// 更新 Review 评论 (Pull Request Comment)
export async function updateReviewComment(
  owner: string,
  repo: string,
  commentId: number,
  body: string,
): Promise<any> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/comments/${commentId}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ body }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `更新 Review 评论失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`更新 Review 评论失败: ${error}`);
  }
}

// 删除 Review 评论
export async function deleteReviewComment(
  owner: string,
  repo: string,
  commentId: number,
): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(
      `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/comments/${commentId}`,
      {
        method: "DELETE",
        headers,
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `删除 Review 评论失败: ${errorData.message || response.statusText}`,
      );
    }
  } catch (error) {
    throw new Error(`删除 Review 评论失败: ${error}`);
  }
}

// 解决 Review Thread (GraphQL API)
export async function resolveReviewThread(threadId: string): Promise<any> {
  const query = `
    mutation ResolveThread($threadId: ID!) {
      resolveReviewThread(input: {threadId: $threadId}) {
        thread {
          id
          isResolved
        }
      }
    }
  `;

  if (!threadId || !threadId.startsWith("PRRT_")) {
    throw new Error("无效的 Thread ID");
  }

  try {
    // 标记解决
    return await graphqlQuery(query, { threadId });
  } catch (error) {
    throw new Error(`标记会话解决失败: ${error}`);
  }
}

/**
 * 回复 Review 评论
 * POST /repos/{owner}/{repo}/pulls/{pull_number}/comments
 */
export async function createReviewCommentReply(
  owner: string,
  repo: string,
  pullNumber: number,
  body: string,
  inReplyTo: number,
): Promise<any> {
  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/comments`;
  try {
    const headers = await getAuthHeaders();
    const response = await tauriFetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        body,
        in_reply_to: inReplyTo,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        `回复 Review 评论失败: ${errorData.message || response.statusText}`,
      );
    }

    return await response.json();
  } catch (error) {
    throw new Error(`回复 Review 评论失败: ${error}`);
  }
}

// 获取 PR 评论的 Thread 解析状态映射 (GraphQL API)
export async function listPullRequestThreadsStatus(
  owner: string,
  repo: string,
  prNumber: number,
): Promise<{
  [commentNodeId: string]: { threadId: string; isResolved: boolean };
}> {
  const query = `
    query getPrThreads($owner: String!, $repo: String!, $prNumber: Int!) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $prNumber) {
          reviewThreads(first: 100) {
            nodes {
              id
              isResolved
              comments(first: 100) {
                nodes {
                  id
                }
              }
            }
          }
        }
      }
    }
  `;

  try {
    const data = await graphqlQuery(query, { owner, repo, prNumber });
    const map: Record<string, { threadId: string; isResolved: boolean }> = {};
    const threads = data?.repository?.pullRequest?.reviewThreads?.nodes || [];
    for (const thread of threads) {
      if (!thread) continue;
      const comments = thread.comments?.nodes || [];
      for (const comment of comments) {
        if (comment?.id) {
          map[comment.id] = {
            threadId: thread.id,
            isResolved: thread.isResolved,
          };
        }
      }
    }
    return map;
  } catch (error) {
    console.error("GraphQL Thread Fetch Error:", error);
    return {};
  }
}
