const path = require("node:path");

jest.useFakeTimers();

jest.mock("axios");

jest.mock("../../config", () => ({
  kick: { apiBaseUrl: "https://api.kick.com" },
  kickBot: {
    username: "testbot",
    clientId: "test-client-id",
    clientSecret: "test-client-secret",
    redirectUri: "https://example.com/callback",
  },
}));

jest.mock("../../src/models/kickBotToken.model", () => ({}));

jest.mock("../../src/utils/logger", () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

const kickBotService = require("../../src/services/kickBot.service");

describe("KickBotService tokens file location", () => {
  test("resolves tokens.json under the process working directory", () => {
    // NAF-11: the production container runs with cwd /app and the host
    // tokens directory is bind-mounted at /app/tokens, so the file must
    // resolve there instead of the dist/src output directory.
    expect(kickBotService.tokensFile).toBe(
      path.join(process.cwd(), "tokens", "tokens.json")
    );
  });
});
