jest.mock("../../src/models", () => ({
  CommunityPost: { update: jest.fn() },
  CommunityComment: { update: jest.fn() },
}));

jest.mock("../../src/utils/logger", () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const config = require("../../config");
const { CommunityPost, CommunityComment } = require("../../src/models");
const service = require("../../src/services/communityModerationScan.service");

const originalFetch = global.fetch;
const originalApiKey = config.openai.apiKey;
const originalModel = config.openai.moderationModel;

function mockOpenAiResponse(flagged) {
  return {
    ok: true,
    status: 200,
    json: jest.fn().mockResolvedValue({ results: [{ flagged }] }),
  };
}

describe("communityModerationScan.service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn();
    config.openai.apiKey = "test-openai-key";
    config.openai.moderationModel = "omni-moderation-latest";
  });

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    config.openai.apiKey = originalApiKey;
    config.openai.moderationModel = originalModel;
  });

  test("scanText is skipped without calling fetch when the API key is unset", async () => {
    config.openai.apiKey = undefined;

    await expect(service.scanText("hello")).resolves.toBe("skipped");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("scanText posts the configured model and text and returns flagged", async () => {
    global.fetch.mockResolvedValue(mockOpenAiResponse(true));

    await expect(service.scanText("unsafe text")).resolves.toBe("flagged");

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/moderations");
    expect(options.method).toBe("POST");
    expect(options.headers).toMatchObject({
      Authorization: "Bearer test-openai-key",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(options.body)).toEqual({
      model: "omni-moderation-latest",
      input: "unsafe text",
    });
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  test("scanText returns clean when OpenAI does not flag the text", async () => {
    global.fetch.mockResolvedValue(mockOpenAiResponse(false));

    await expect(service.scanText("safe text")).resolves.toBe("clean");
  });

  test("scanText fails open when fetch throws", async () => {
    global.fetch.mockRejectedValue(new Error("network down"));

    await expect(service.scanText("hello")).resolves.toBe("skipped");
  });

  test("scanText fails open on a non-OK OpenAI response", async () => {
    global.fetch.mockResolvedValue({
      ok: false,
      status: 503,
      json: jest.fn(),
    });

    await expect(service.scanText("hello")).resolves.toBe("skipped");
  });

  test("scanText fails open when the request times out", async () => {
    jest.useFakeTimers();
    global.fetch.mockImplementation((_url, options) => {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    });

    const scanPromise = service.scanText("slow scan");
    await jest.advanceTimersByTimeAsync(5000);

    await expect(scanPromise).resolves.toBe("skipped");
  });

  test("scanCreatedPost flags only the status and scans title plus body", async () => {
    global.fetch.mockResolvedValue(mockOpenAiResponse(true));

    await service.scanCreatedPost(10, "A title", "post body");

    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
      model: "omni-moderation-latest",
      input: "A title\n\npost body",
    });
    expect(CommunityPost.update).toHaveBeenCalledWith(
      { status: "pending_review" },
      { where: { id: 10, status: "visible" } }
    );
  });

  test("scanCreatedPost scans only the body for a titleless post", async () => {
    global.fetch.mockResolvedValue(mockOpenAiResponse(true));

    await service.scanCreatedPost(11, null, "body only");

    expect(JSON.parse(global.fetch.mock.calls[0][1].body).input).toBe(
      "body only"
    );
  });

  test("a clean post scan leaves the row untouched", async () => {
    global.fetch.mockResolvedValue(mockOpenAiResponse(false));

    await service.scanCreatedPost(10, "A title", "post body");

    expect(CommunityPost.update).not.toHaveBeenCalled();
  });

  test("scanCreatedComment flags only the comment status", async () => {
    global.fetch.mockResolvedValue(mockOpenAiResponse(true));

    await service.scanCreatedComment(20, "comment body");

    expect(JSON.parse(global.fetch.mock.calls[0][1].body).input).toBe(
      "comment body"
    );
    expect(CommunityComment.update).toHaveBeenCalledWith(
      { status: "pending_review" },
      { where: { id: 20, status: "visible" } }
    );
  });

  test("applying a scan result can fail without throwing back into the caller", async () => {
    global.fetch.mockResolvedValue(mockOpenAiResponse(true));
    CommunityPost.update.mockRejectedValue(new Error("database unavailable"));

    await expect(
      service.scanCreatedPost(10, "A title", "post body")
    ).resolves.toBeUndefined();
  });
});
