import { Router } from "express";
import communityCtrl from "../controllers/community.controller";
import communityModerationCtrl from "../controllers/communityModeration.controller";
import auth from "../middleware/auth.middleware";
import authRequired from "../middleware/authRequired.middleware";
import permiso from "../middleware/permisos.middleware";
import {
  communityPostLimiter,
  communityWriteLimiter,
  communitySearchLimiter,
} from "../middleware/rateLimit.middleware";
import validate from "../middleware/validate.middleware";
import {
  createPostSchema,
  updatePostSchema,
  createCommentSchema,
  votePollSchema,
  updateCommentSchema,
  postIdParamSchema,
  pinSchema,
  reportSchema,
  hideSchema,
} from "../schemas/community.schema";

const router = Router();

// Right-rail reads: public with optional auth. They are registered before the
// post routes so no future "/:id"-style parameter route can capture them.
router.get("/recent-redemptions", auth, communityCtrl.listRecentRedemptions);
router.get("/weekly-top-earners", auth, communityCtrl.listWeeklyTopEarners);

// Saved posts: authenticated collection. This top-level path cannot be
// captured by "/posts/:id", but keeping it before the parameterized post
// routes follows the same route-ordering rule as "new-count".
router.get("/saved", authRequired, communityCtrl.listSavedPosts);

// Feed: public read, optional auth (req.user may be null). The sort/page/limit
// query is validated inside the controller because Express 5 makes req.query
// getter-only and the shared validate middleware cannot reassign it.
router.get("/posts", auth, communityCtrl.listPosts);

router.post(
  "/posts",
  authRequired,
  communityPostLimiter,
  validate(createPostSchema),
  communityCtrl.createPost
);

// Must be registered before "/posts/:id" so the numeric param validation
// does not capture "new-count" and 400 the request.
router.get("/posts/new-count", auth, communityCtrl.getNewPostsCount);

// Same ordering rule as "new-count": "search" must not be captured by
// "/posts/:id". Public read with optional auth; the limiter guards the
// unbounded LIKE scan behind it.
router.get(
  "/posts/search",
  auth,
  communitySearchLimiter,
  communityCtrl.searchPosts
);

// Admin moderation endpoints. They are deliberately registered before every
// parameterized post route. Hide/unhide are POST actions (not PATCHes of a
// public content resource) and return { target_type, changed, target };
// changed=false documents the idempotent 200 no-op case.
router.get(
  "/moderation/queue",
  authRequired,
  permiso("moderar_comunidad"),
  communityModerationCtrl.getModerationQueue
);
router.post(
  "/moderation/posts/:id/hide",
  authRequired,
  permiso("moderar_comunidad"),
  validate(postIdParamSchema, "params"),
  validate(hideSchema),
  communityModerationCtrl.hidePost
);
router.post(
  "/moderation/posts/:id/unhide",
  authRequired,
  permiso("moderar_comunidad"),
  validate(postIdParamSchema, "params"),
  communityModerationCtrl.unhidePost
);
router.post(
  "/moderation/comments/:id/hide",
  authRequired,
  permiso("moderar_comunidad"),
  validate(postIdParamSchema, "params"),
  validate(hideSchema),
  communityModerationCtrl.hideComment
);
router.post(
  "/moderation/comments/:id/unhide",
  authRequired,
  permiso("moderar_comunidad"),
  validate(postIdParamSchema, "params"),
  communityModerationCtrl.unhideComment
);

router.get(
  "/posts/:id",
  auth,
  validate(postIdParamSchema, "params"),
  communityCtrl.getPost
);

router.post(
  "/posts/:id/comments",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  validate(createCommentSchema),
  communityCtrl.createComment
);

router.post(
  "/posts/:id/report",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  validate(reportSchema),
  communityModerationCtrl.reportPost
);

router.post(
  "/comments/:id/report",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  validate(reportSchema),
  communityModerationCtrl.reportComment
);

router.post(
  "/posts/:id/poll/vote",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  validate(votePollSchema),
  communityCtrl.votePoll
);

router.post(
  "/posts/:id/like",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  communityCtrl.likePost
);

router.post(
  "/posts/:id/save",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  communityCtrl.savePost
);

router.post(
  "/comments/:id/like",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  communityCtrl.likeComment
);

router.delete(
  "/posts/:id",
  authRequired,
  validate(postIdParamSchema, "params"),
  communityCtrl.removePost
);

router.delete(
  "/comments/:id",
  authRequired,
  validate(postIdParamSchema, "params"),
  communityCtrl.removeComment
);

// "/posts/:id" is a single-segment match and cannot shadow "/posts/:id/pin".
// Edits use the write limiter, not the strict post-creation bucket.
router.patch(
  "/posts/:id",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  validate(updatePostSchema),
  communityCtrl.updatePost
);

router.patch(
  "/comments/:id",
  authRequired,
  communityWriteLimiter,
  validate(postIdParamSchema, "params"),
  validate(updateCommentSchema),
  communityCtrl.updateComment
);

// Comment pinning is decided in the service: the post author OR a user with
// the moderar_comunidad permission may pin, so no permiso() gate here.
router.patch(
  "/comments/:id/pin",
  authRequired,
  validate(postIdParamSchema, "params"),
  validate(pinSchema),
  communityCtrl.setCommentPinned
);

router.patch(
  "/posts/:id/pin",
  authRequired,
  permiso("fijar_comunidad"),
  validate(postIdParamSchema, "params"),
  validate(pinSchema),
  communityCtrl.setPinned
);

export = router;
