import { promises as fs } from "node:fs";
import path from "node:path";

interface TokenFileData {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  refreshExpiresAt?: number;
  username?: string;
}

/**
 * Resolves the absolute path of the Kick bot tokens.json fallback file.
 *
 * Resolved from process.cwd() instead of __dirname so the location does not
 * depend on where the compiled output lives. In the production image the
 * process runs with cwd /app, where docker-compose bind-mounts the host
 * tokens directory at /app/tokens; in development cwd is the repository
 * root. The previous __dirname-relative path escaped the mounted volume in
 * production (rootDir "." places compiled files under dist/src, so the path
 * resolved to /app/dist/tokens) and every write failed with ENOENT.
 *
 * @returns Absolute path of tokens.json
 */
function resolveTokensFilePath(): string {
  return path.join(process.cwd(), "tokens", "tokens.json");
}

/**
 * Writes tokens to the tokens.json fallback file, creating the parent
 * directory when missing (fresh clones do not have the gitignored tokens/
 * directory).
 *
 * @param tokens - Tokens to save
 */
async function writeTokensFile(tokens: TokenFileData): Promise<void> {
  const filePath = resolveTokensFilePath();
  // Owner-only permissions: the file holds OAuth refresh tokens.
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await fs.writeFile(filePath, JSON.stringify(tokens, null, 2), {
    mode: 0o600,
  });
}

export { TokenFileData, resolveTokensFilePath, writeTokensFile };
