import { execSync } from 'node:child_process';

export interface DiffFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  old_path?: string;
  hunks: DiffHunk[];
}

export interface DiffHunk {
  old_start: number;
  old_count: number;
  new_start: number;
  new_count: number;
  lines: DiffLine[];
}

export interface DiffLine {
  type: 'add' | 'remove' | 'context';
  content: string;
  new_line_number?: number;
  old_line_number?: number;
}

/**
 * Get changed file paths from a git ref (runs `git diff --name-status <ref>`).
 */
export async function getChangedFiles(
  ref: string
): Promise<{ path: string; status: string; old_path?: string }[]> {
  let output: string;
  try {
    output = execSync(`git diff --name-status ${ref}`, { encoding: 'utf-8' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to run git diff --name-status ${ref}: ${message}`);
  }

  const results: { path: string; status: string; old_path?: string }[] = [];

  for (const line of output.split('\n')) {
    if (!line.trim()) continue;

    const parts = line.split('\t');
    const statusCode = parts[0];

    if (statusCode.startsWith('R')) {
      // Rename: Rxx\tOLD_PATH\tNEW_PATH
      results.push({
        path: parts[2],
        status: 'renamed',
        old_path: parts[1],
      });
    } else if (statusCode === 'A') {
      results.push({ path: parts[1], status: 'added' });
    } else if (statusCode === 'M') {
      results.push({ path: parts[1], status: 'modified' });
    } else if (statusCode === 'D') {
      results.push({ path: parts[1], status: 'deleted' });
    } else {
      // Fallback for other statuses (C, T, U, etc.)
      results.push({ path: parts[1], status: statusCode });
    }
  }

  return results;
}

/**
 * Get the full parsed diff from a git ref (runs `git diff <ref>`).
 */
export async function parseDiff(ref: string): Promise<DiffFile[]> {
  let output: string;
  try {
    output = execSync(`git diff ${ref}`, { encoding: 'utf-8' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to run git diff ${ref}: ${message}`);
  }

  return parseDiffString(output);
}

/**
 * Parse a raw unified diff string into structured DiffFile objects.
 */
export function parseDiffString(rawDiff: string): DiffFile[] {
  const files: DiffFile[] = [];

  // Split on "diff --git" boundaries, dropping the empty first element
  const sections = rawDiff.split(/^diff --git /m);

  for (let i = 1; i < sections.length; i++) {
    const section = sections[i];
    const file = parseFileSection(section);
    if (file) {
      files.push(file);
    }
  }

  return files;
}

function parseFileSection(section: string): DiffFile | null {
  const lines = section.split('\n');

  let path = '';
  let oldPath: string | undefined;
  let status: DiffFile['status'] = 'modified';
  let isRename = false;
  let isNewFile = false;
  let isDeletedFile = false;

  // Parse header lines to determine file info
  let hunkStartIndex = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('rename from ')) {
      oldPath = line.slice('rename from '.length);
      isRename = true;
    } else if (line.startsWith('rename to ')) {
      path = line.slice('rename to '.length);
      isRename = true;
    } else if (line.startsWith('new file mode')) {
      isNewFile = true;
    } else if (line.startsWith('deleted file mode')) {
      isDeletedFile = true;
    } else if (line.startsWith('--- ')) {
      const fromPath = line.slice(4);
      if (fromPath === '/dev/null') {
        isNewFile = true;
      } else if (fromPath.startsWith('a/')) {
        if (!path && !isRename) {
          // Use as fallback path for deletions
        }
        if (!oldPath && !isRename) {
          oldPath = fromPath.slice(2);
        }
      }
    } else if (line.startsWith('+++ ')) {
      const toPath = line.slice(4);
      if (toPath === '/dev/null') {
        isDeletedFile = true;
      } else if (toPath.startsWith('b/')) {
        if (!isRename) {
          path = toPath.slice(2);
        }
      }
    } else if (line.startsWith('@@ ')) {
      hunkStartIndex = i;
      break;
    }
  }

  // Determine status
  if (isRename) {
    status = 'renamed';
  } else if (isNewFile) {
    status = 'added';
  } else if (isDeletedFile) {
    status = 'deleted';
    // For deletions, path comes from --- line
    if (!path && oldPath) {
      path = oldPath;
      oldPath = undefined;
    }
  }

  // If we still don't have a path, try to extract from the first line (a/path b/path)
  if (!path) {
    const firstLine = lines[0];
    const match = firstLine.match(/^a\/.+ b\/(.+)$/);
    if (match) {
      path = match[1];
    }
  }

  if (!path) return null;

  // Parse hunks
  const hunks = parseHunks(lines, hunkStartIndex);

  const file: DiffFile = { path, status, hunks };
  if (oldPath && status === 'renamed') {
    file.old_path = oldPath;
  }

  return file;
}

function parseHunks(lines: string[], startIndex: number): DiffHunk[] {
  const hunks: DiffHunk[] = [];

  let currentHunk: DiffHunk | null = null;
  let oldLineNum = 0;
  let newLineNum = 0;

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];

    // Match hunk header: @@ -old_start,old_count +new_start,new_count @@
    const hunkMatch = line.match(
      /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/
    );

    if (hunkMatch) {
      const oldStart = parseInt(hunkMatch[1], 10);
      const oldCount =
        hunkMatch[2] !== undefined ? parseInt(hunkMatch[2], 10) : 1;
      const newStart = parseInt(hunkMatch[3], 10);
      const newCount =
        hunkMatch[4] !== undefined ? parseInt(hunkMatch[4], 10) : 1;

      currentHunk = {
        old_start: oldStart,
        old_count: oldCount,
        new_start: newStart,
        new_count: newCount,
        lines: [],
      };
      hunks.push(currentHunk);

      oldLineNum = oldStart;
      newLineNum = newStart;
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+')) {
      currentHunk.lines.push({
        type: 'add',
        content: line.slice(1),
        new_line_number: newLineNum,
      });
      newLineNum++;
    } else if (line.startsWith('-')) {
      currentHunk.lines.push({
        type: 'remove',
        content: line.slice(1),
        old_line_number: oldLineNum,
      });
      oldLineNum++;
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({
        type: 'context',
        content: line.slice(1),
        old_line_number: oldLineNum,
        new_line_number: newLineNum,
      });
      oldLineNum++;
      newLineNum++;
    } else if (line === '\\ No newline at end of file') {
      // Skip this marker line
      continue;
    }
  }

  return hunks;
}
