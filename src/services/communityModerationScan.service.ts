import config from "../../config";
import { CommunityComment, CommunityPost } from "../models";
import logger from "../utils/logger";
import toErrorMessage from "../utils/toErrorMessage";

// OpenAI moderation is strictly best-effort: it runs after the community write
// has committed, never blocks the API response, and fails open when the key,
// network, timeout, or response shape is unavailable.
const MODERATION_ENDPOINT = "https://api.openai.com/v1/moderations";
const SCAN_TIMEOUT_MS = 5000;

type ScanVerdict = "flagged" | "clean" | "skipped";
type ScanTargetType = "post" | "comment";

interface ModerationApiResult {
  flagged?: boolean;
}

interface ModerationApiResponse {
  results?: ModerationApiResult[];
}

async function scanText(text: string): Promise<ScanVerdict> {
  const apiKey = config.openai.apiKey;
  if (!apiKey || text.trim().length === 0) {
    return "skipped";
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);

  try {
    const response = await fetch(MODERATION_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.openai.moderationModel,
        input: text,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      logger.warn(
        `[CommunityModerationScan] OpenAI moderation returned HTTP ${response.status}; content left visible`
      );
      return "skipped";
    }

    const payload = (await response.json()) as ModerationApiResponse;
    const flagged = (payload.results ?? []).some(
      (result) => result.flagged === true
    );
    return flagged ? "flagged" : "clean";
  } catch (error) {
    logger.warn(
      `[CommunityModerationScan] Scan skipped: ${toErrorMessage(error)}`
    );
    return "skipped";
  } finally {
    clearTimeout(timeout);
  }
}

// The conditional update is deliberate: a slow scan must never resurrect or
// override content that a user/moderator/report already hid or queued.
async function scanAndFlagTarget(
  targetType: ScanTargetType,
  targetId: number,
  text: string
): Promise<void> {
  const verdict = await scanText(text);
  if (verdict !== "flagged") return;

  if (targetType === "post") {
    await CommunityPost.update(
      { status: "pending_review" },
      { where: { id: targetId, status: "visible" } }
    );
  } else {
    await CommunityComment.update(
      { status: "pending_review" },
      { where: { id: targetId, status: "visible" } }
    );
  }
}

async function scanCreatedPost(
  postId: number,
  title: string | null | undefined,
  body: string
): Promise<void> {
  try {
    // Scan only user-authored text. The title is included when present; media
    // URLs and system-generated content are deliberately out of scope.
    const text = [title, body]
      .filter((part): part is string => Boolean(part && part.trim().length > 0))
      .join("\n\n");
    await scanAndFlagTarget("post", postId, text);
  } catch (error) {
    logger.warn(
      `[CommunityModerationScan] Unexpected scan failure for post ${postId}: ${toErrorMessage(error)}`
    );
  }
}

async function scanCreatedComment(
  commentId: number,
  body: string
): Promise<void> {
  try {
    await scanAndFlagTarget("comment", commentId, body);
  } catch (error) {
    logger.warn(
      `[CommunityModerationScan] Unexpected scan failure for comment ${commentId}: ${toErrorMessage(error)}`
    );
  }
}

const CommunityModerationScanService = {
  scanText,
  scanCreatedPost,
  scanCreatedComment,
};

export = CommunityModerationScanService;
