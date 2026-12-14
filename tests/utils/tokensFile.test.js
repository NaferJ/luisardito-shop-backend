const fs = require("node:fs").promises;
const os = require("node:os");
const path = require("node:path");

const {
  resolveTokensFilePath,
  writeTokensFile,
} = require("../../src/utils/tokensFile");

describe("tokensFile util", () => {
  let cwdSpy;

  beforeEach(() => {
    cwdSpy = jest.spyOn(process, "cwd");
  });

  afterEach(() => {
    cwdSpy.mockRestore();
  });

  describe("resolveTokensFilePath", () => {
    test.each([
      ["/app", "production image cwd"],
      [
        "/home/runner/work/luisardito-shop-backend",
        "development repo root cwd",
      ],
    ])("resolves to <cwd>/tokens/tokens.json for the %s", (cwd) => {
      cwdSpy.mockReturnValue(cwd);
      expect(resolveTokensFilePath()).toBe(
        path.join(cwd, "tokens", "tokens.json")
      );
    });

    test("does not resolve relative to the compiled output directory", () => {
      // Regression guard for NAF-11: with rootDir "." the compiled service
      // lives in dist/src/services and the old __dirname-based path resolved
      // to <cwd>/dist/tokens, outside the mounted /app/tokens volume.
      cwdSpy.mockReturnValue("/app");
      expect(resolveTokensFilePath()).not.toContain("dist");
    });
  });

  describe("writeTokensFile", () => {
    let tmpDir;

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tokensfile-test-"));
      cwdSpy.mockReturnValue(tmpDir);
    });

    afterEach(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    function sampleTokens() {
      return {
        accessToken: "access-token",
        refreshToken: "refresh-token",
        expiresAt: 1700000000000,
        refreshExpiresAt: 1700000000001,
        username: "testbot",
      };
    }

    test("creates the tokens directory when missing and writes parseable JSON", async () => {
      const tokens = sampleTokens();

      await writeTokensFile(tokens);

      const written = JSON.parse(
        await fs.readFile(path.join(tmpDir, "tokens", "tokens.json"), "utf8")
      );
      expect(written).toEqual(tokens);
    });

    test("overwrites an existing tokens.json", async () => {
      await writeTokensFile(sampleTokens());
      const rotated = { ...sampleTokens(), accessToken: "rotated-token" };

      await writeTokensFile(rotated);

      const written = JSON.parse(
        await fs.readFile(path.join(tmpDir, "tokens", "tokens.json"), "utf8")
      );
      expect(written.accessToken).toBe("rotated-token");
    });
  });
});
