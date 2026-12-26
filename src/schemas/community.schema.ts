import { z } from "zod";

const CLOUDINARY_URL = /^https:\/\/res\.cloudinary\.com\//;

const mediaItemSchema = z.object({
  type: z.enum(["image", "video"], {
    message: "media type must be image or video",
  }),
  url: z
    .string({ message: "media url is required" })
    .regex(CLOUDINARY_URL, { message: "media url must be a Cloudinary URL" }),
  thumbnail_url: z
    .string()
    .regex(CLOUDINARY_URL, {
      message: "thumbnail url must be a Cloudinary URL",
    })
    .optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

const postTitleSchema = z
  .string({ message: "title is required" })
  .trim()
  .min(3, { message: "title must be at least 3 characters" })
  .max(200, { message: "title must be at most 200 characters" });

const postBodySchema = z
  .string({ message: "body is required" })
  .trim()
  .min(1, { message: "body is required" })
  .max(5000, { message: "body must be at most 5000 characters" });

const commentBodySchema = z
  .string({ message: "body is required" })
  .trim()
  .min(1, { message: "body is required" })
  .max(2000, { message: "body must be at most 2000 characters" });

const pollOptionLabelSchema = z
  .string({ message: "poll option labels must be strings" })
  .trim()
  .min(1, { message: "poll option labels must not be empty" })
  .max(100, { message: "poll option labels must be at most 100 characters" });

const createPollSchema = z.object({
  options: z
    .array(pollOptionLabelSchema, {
      message: "poll options are required",
    })
    .min(2, { message: "a poll must have at least 2 options" })
    .max(4, { message: "a poll can have at most 4 options" })
    .refine((options) => new Set(options).size === options.length, {
      message: "poll options must not contain duplicates",
    }),
  duration_hours: z
    .number({ message: "poll duration_hours must be a number" })
    .int({ message: "poll duration_hours must be an integer" })
    .min(1, { message: "poll duration_hours must be at least 1" })
    .max(168, { message: "poll duration_hours must be at most 168" }),
});

const createPostSchema = z.object({
  title: postTitleSchema.optional(),
  body: postBodySchema,
  media: z
    .array(mediaItemSchema)
    .max(4, { message: "a post can have at most 4 media items" })
    .optional(),
  poll: createPollSchema.optional(),
});

const updatePostSchema = z
  .object({
    title: postTitleSchema.optional(),
    body: postBodySchema.optional(),
  })
  .refine((data) => data.title !== undefined || data.body !== undefined, {
    message: "at least one of title or body is required",
  });

const createCommentSchema = z.object({
  body: commentBodySchema,
  parent_id: z
    .number({ message: "parent_id must be a number" })
    .int({ message: "parent_id must be an integer" })
    .positive({ message: "parent_id must be a positive integer" })
    .nullish(),
});

const votePollSchema = z.object({
  option_id: z
    .number({ message: "option_id must be a number" })
    .int({ message: "option_id must be an integer" })
    .positive({ message: "option_id must be a positive integer" }),
});

const updateCommentSchema = z.object({
  body: commentBodySchema,
});

const reportSchema = z.object({
  reason: z.enum(["spam", "harassment", "nsfw", "other"], {
    message: "reason must be spam, harassment, nsfw, or other",
  }),
  note: z
    .string()
    .trim()
    .min(1, { message: "note must not be empty" })
    .max(500, { message: "note must be at most 500 characters" })
    .optional(),
});

const paginationQueryShape = {
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
};

const listPostsQuerySchema = z.object({
  sort: z.enum(["new", "top", "hot"]).optional(),
  ...paginationQueryShape,
});

const savedPostsQuerySchema = z.object(paginationQueryShape);
const moderationQueueQuerySchema = z.object(paginationQueryShape);

const searchPostsQuerySchema = z.object({
  q: z
    .string({ message: "q is required" })
    .trim()
    .min(2, { message: "q must be at least 2 characters" })
    .max(100, { message: "q must be at most 100 characters" }),
  ...paginationQueryShape,
});

const newPostsCountQuerySchema = z.object({
  since: z
    .string({ message: "since is required" })
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: "since must be a valid ISO 8601 date",
    }),
});

const communityRailLimitQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

const postIdParamSchema = z.object({
  id: z.coerce
    .number({ message: "id must be a number" })
    .int()
    .positive({ message: "id must be a positive integer" }),
});

const hideSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1, { message: "reason must not be empty" })
      .max(255, { message: "reason must be at most 255 characters" })
      .optional(),
  })
  // The moderation hide actions may be sent with no JSON body at all.
  .default({});

const pinSchema = z.object({
  pinned: z.boolean({ message: "pinned must be a boolean" }),
});

export {
  createPostSchema,
  updatePostSchema,
  createCommentSchema,
  votePollSchema,
  updateCommentSchema,
  reportSchema,
  listPostsQuerySchema,
  savedPostsQuerySchema,
  moderationQueueQuerySchema,
  searchPostsQuerySchema,
  newPostsCountQuerySchema,
  communityRailLimitQuerySchema,
  postIdParamSchema,
  hideSchema,
  pinSchema,
};
