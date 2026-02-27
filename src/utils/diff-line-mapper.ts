export interface LineMapping {
  originalToModified: Map<number, number>;
  modifiedToOriginal: Map<number, number>;
}

export function computeLineMapping(
  original: string,
  modified: string,
): LineMapping {
  const originalLines = original.split(/\r\n|\r|\n/);
  const modifiedLines = modified.split(/\r\n|\r|\n/);

  const n = originalLines.length;
  const m = modifiedLines.length;
  const max = n + m;

  const v: { [key: number]: number } = { 1: 0 };
  const trace: { [key: number]: { [key: number]: number } } = {};

  // Simple Myers Diff Algorithm (Reverse Traceback)
  // This is O((N+M)D) which is fine for typical file sizes
  for (let d = 0; d <= max; d++) {
    trace[d] = {};
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && (v[k - 1] || 0) < (v[k + 1] || 0))) {
        x = v[k + 1] || 0;
      } else {
        x = (v[k - 1] || 0) + 1;
      }

      let y = x - k;

      // Follow diagonal (matching lines)
      while (x < n && y < m && originalLines[x] === modifiedLines[y]) {
        x++;
        y++;
      }

      v[k] = x;
      trace[d][k] = x;

      if (x >= n && y >= m) {
        // Solution found, reconstruct path
        return buildMapFromTrace(trace, originalLines, modifiedLines, n, m);
      }
    }
  }

  // Fallback (should not happen for text)
  return {
    originalToModified: new Map(),
    modifiedToOriginal: new Map(),
  };
}

function buildMapFromTrace(
  trace: { [key: number]: { [key: number]: number } },
  originalLines: string[],
  modifiedLines: string[],
  n: number,
  m: number,
): LineMapping {
  const originalToModified = new Map<number, number>();
  const modifiedToOriginal = new Map<number, number>();

  let x = n;
  let y = m;

  // Reconstruct path backwards
  // Max D found?
  // We need to find the D where we exited.
  // Actually, we can just search for the D in the trace that hit (n, m).
  // But strictly, Myers gives us the SES.
  // Let's re-trace carefully.

  // Optimization: For mapping, we only care about the diagonals (Equal lines).
  // Iterate backwards from end

  let d = Object.keys(trace).length - 1;
  // Wait, keys might not be sorted/clean.
  // The loop above guarantees we return on first match.
  // So 'd' is correct inside the loop.
  // We need to pass 'd' or reconstruct it.
  // Just finding the key with x=n, y=m is tricky if multiple K hit it?
  // Myers guarantees strictly one first path.
  // But wait, storing 'trace' fully is heavy.

  // Re-running simplified logic for just mapping might be safer than complex traceback
  // if we can't easily extract SES.
  // But let's try a standard LCS dynamic programming approach which is simpler to code correctly
  // for small files, OR use the "Greedy LCS" which is O(N) for similar files.

  // Actually, for "Line Mapping", we can just use a simpler check:
  // If `originalLines[i] == modifiedLines[j]`, they map.
  // Use a heuristic to find the "best" alignment (LCS).

  return computeLCSMapping(originalLines, modifiedLines);
}

// Switching to standard LCS DP implementation for robustness
// Note: O(N*M) - efficient enough for <5000 lines.
function computeLCSMapping(
  originalLines: string[],
  modifiedLines: string[],
): LineMapping {
  const n = originalLines.length;
  const m = modifiedLines.length;

  // Optimization: Trim matching start/end
  let start = 0;
  while (
    start < n &&
    start < m &&
    originalLines[start] === modifiedLines[start]
  ) {
    start++;
  }
  let endOriginal = n - 1;
  let endModified = m - 1;
  while (
    endOriginal >= start &&
    endModified >= start &&
    originalLines[endOriginal] === modifiedLines[endModified]
  ) {
    endOriginal--;
    endModified--;
  }

  // Base Maps (Start/End matches)
  const originalToModified = new Map<number, number>();
  const modifiedToOriginal = new Map<number, number>();

  // 1-based indexing for output
  for (let i = 0; i < start; i++) {
    originalToModified.set(i + 1, i + 1);
    modifiedToOriginal.set(i + 1, i + 1);
  }
  for (let i = 1; i <= n - 1 - endOriginal; i++) {
    originalToModified.set(n - i + 1, m - i + 1);
    modifiedToOriginal.set(m - i + 1, n - i + 1);
  }

  // DP for the middle part
  const subN = endOriginal - start + 1;
  const subM = endModified - start + 1;

  if (subN > 0 && subM > 0) {
    const dp: number[][] = Array(subN + 1)
      .fill(0)
      .map(() => Array(subM + 1).fill(0));

    for (let i = 1; i <= subN; i++) {
      for (let j = 1; j <= subM; j++) {
        if (originalLines[start + i - 1] === modifiedLines[start + j - 1]) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }

    // Backtrack
    let i = subN;
    let j = subM;
    while (i > 0 && j > 0) {
      if (originalLines[start + i - 1] === modifiedLines[start + j - 1]) {
        const oLine = start + i;
        const mLine = start + j;
        originalToModified.set(oLine, mLine);
        modifiedToOriginal.set(mLine, oLine);
        i--;
        j--;
      } else if (dp[i - 1][j] > dp[i][j - 1]) {
        i--;
      } else {
        j--;
      }
    }
  }

  return { originalToModified, modifiedToOriginal };
}
