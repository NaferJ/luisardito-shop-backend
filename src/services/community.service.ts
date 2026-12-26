import { Op, UniqueConstraintError } from "sequelize";
import type { Order, WhereOptions } from "sequelize";
import { sequelize } from "../models/database";
import {
  CommunityPost,
  CommunityComment,
  CommunityLike,
  CommunitySave,
  CommunityPoll,
  CommunityPollOption,
  CommunityPollVote,
  Usuario,
  Producto,
  Permiso,
  RolPermiso,
} from "../models";
import type {
  CommunityFeedSort,
  CommunityLikeTarget,
  CommunityMediaItem,
  CommunityPollDTO,
  CommunityPollInput,
  CommunityPostKind,
} from "../types/community.types";
import { getRedisClient } from "../config/redis.config";
import NotificacionService from "./notificacion.service";
import CommunityModerationScanService from "./communityModerationScan.service";
import AppError from "../utils/AppError";
import logger from "../utils/logger";
import toErrorMessage from "../utils/toErrorMessage";
import {
  AUTHOR_INCLUDE,
  PRODUCT_INCLUDE,
  POST_LIKE_COUNT_SQL,
  POST_COMMENT_COUNT_SQL,
  COMMENT_LIKE_COUNT_SQL,
} from "./communityRead.constants";

const VIEW_DEDUP_TTL_SECONDS = 86400;

// HN-style hot ranking: score decays with post age
const HOT_SCORE_SQL = `${POST_LIKE_COUNT_SQL} / POW(TIMESTAMPDIFF(HOUR, CommunityPost.creado, NOW()) + 2, 1.8)`;

type AuthorBadge = "creator" | "mod" | "dev";

interface AuthorDTO {
  id: number;
  nickname: string;
  avatar: string | null;
  badge: AuthorBadge | null;
}

interface PostProductDTO {
  id: number;
  slug: string | null;
  name: string;
  image: string | null;
  price: number;
  stock: number | null;
}

interface TopCommentDTO {
  id: number;
  body: string;
  like_count: number;
  author: AuthorDTO | null;
  creado: Date;
}

interface CommentDTO {
  id: number;
  post_id: number;
  parent_id: number | null;
  body: string | null;
  status: string;
  pinned: boolean;
  like_count: number;
  viewer_liked: boolean;
  author: AuthorDTO | null;
  creado: Date;
  actualizado: Date;
  edited_at: Date | null;
  replies: CommentDTO[];
}

interface PostDTO {
  id: number;
  kind: CommunityPostKind;
  product: PostProductDTO | null;
  title: string | null;
  body: string;
  media: CommunityMediaItem[];
  pinned: boolean;
  status: string;
  view_count: number;
  like_count: number;
  save_count: number;
  comment_count: number;
  top_comment: TopCommentDTO | null;
  author: AuthorDTO | null;
  creado: Date;
  actualizado: Date;
  edited_at: Date | null;
  viewer_liked: boolean;
  viewer_saved: boolean;
  poll: CommunityPollDTO | null;
}

interface PostDetailDTO extends PostDTO {
  comments: CommentDTO[];
}

interface ListPostsOptions {
  sort?: CommunityFeedSort;
  page?: number;
  limit?: number;
  viewerId?: number | null;
  query?: string;
}

interface ListPostsResult {
  posts: PostDTO[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

interface ListSavedPostsOptions {
  page?: number;
  limit?: number;
  userId: number;
}

interface CreatePostData {
  title?: string;
  body: string;
  media?: CommunityMediaItem[];
  poll?: CommunityPollInput;
}

interface UpdatePostData {
  title?: string;
  body?: string;
}

interface PollVoteState {
  countsByOption: Map<number, number>;
  viewerVoteByPoll: Map<number, number>;
}

// Literal-included attributes are not declared model fields, so read them
// via getDataValue on real rows and fall back to plain properties in tests.
function numericAttr(
  row: CommunityPost | CommunityComment | CommunityPollVote | CommunitySave,
  key: string
): number {
  const record = row as unknown as Record<string, unknown> & {
    getDataValue?: (name: string) => unknown;
  };
  const value =
    typeof record.getDataValue === "function"
      ? record.getDataValue(key)
      : record[key];
  return Number(value ?? 0);
}

// Role names from the roles seed mapped onto the badge the feed renders.
function badgeForRole(roleName: string | null | undefined): AuthorBadge | null {
  switch (roleName) {
    case "streamer":
      return "creator";
    case "moderador":
      return "mod";
    case "developer":
      return "dev";
    default:
      return null;
  }
}

function toAuthorDTO(user: Usuario | null | undefined): AuthorDTO | null {
  if (!user) return null;
  const kickData = user.kick_data as { avatar_url?: string } | null;
  // Usuario.belongsTo(Rol) has no alias, so the eager-loaded role lands on
  // the capitalized `Rol` property (same pattern as usuarios.controller).
  const rol = (user as Usuario & { Rol?: { nombre?: string } | null }).Rol;
  return {
    id: user.id,
    nickname: user.nickname,
    avatar: kickData?.avatar_url ?? null,
    badge: badgeForRole(rol?.nombre),
  };
}

// Soft-deleted products (estado = 'eliminado') are dropped from the DTO the
// same way a gone product row is: the post keeps working, `product` is null.
function toProductDTO(
  product: Producto | null | undefined
): PostProductDTO | null {
  if (!product || product.estado === "eliminado") return null;
  return {
    id: product.id,
    slug: product.slug,
    name: product.nombre,
    image: product.imagen_url,
    price: product.precio,
    stock: product.stock,
  };
}

function toTopCommentDTO(row: CommunityComment): TopCommentDTO {
  return {
    id: row.id,
    body: row.body,
    like_count: numericAttr(row, "like_count"),
    author: toAuthorDTO(row.author),
    creado: row.creado,
  };
}

function toCommentDTO(
  row: CommunityComment,
  likedIds: Set<number>
): CommentDTO {
  return {
    id: row.id,
    post_id: row.post_id,
    parent_id: row.parent_id ?? null,
    body: row.body,
    status: row.status,
    pinned: row.pinned ?? false,
    like_count: numericAttr(row, "like_count"),
    viewer_liked: likedIds.has(row.id),
    author: toAuthorDTO(row.author),
    creado: row.creado,
    actualizado: row.actualizado,
    edited_at: row.edited_at ?? null,
    replies: [],
  };
}

// Hidden comments with visible descendants stay in the tree as placeholders
// so the replies are not orphaned.
function toHiddenCommentPlaceholder(node: CommentDTO): CommentDTO {
  return {
    ...node,
    body: null,
    status: "hidden",
    pinned: false,
    like_count: 0,
    viewer_liked: false,
    author: null,
  };
}

// Builds a one-level reply tree from a flat, creado-ASC comment list: every
// reply is attached to its top-level ancestor, so `replies` never nests.
// Hidden roots survive as placeholders only while they have a visible reply;
// hidden replies are dropped. Top-level order is pinned first, then creado
// ASC; replies keep creado ASC (the input order). A comment whose parent is
// missing from the input is treated as a root.
// Exported so the ordering/placeholder rules are unit-testable.
function buildCommentTree(flat: CommentDTO[]): CommentDTO[] {
  const nodes = new Map<number, CommentDTO>();
  for (const comment of flat) {
    nodes.set(comment.id, { ...comment, replies: [] });
  }

  const parentOf = (node: CommentDTO): CommentDTO | undefined =>
    node.parent_id === null || node.parent_id === undefined
      ? undefined
      : nodes.get(node.parent_id);

  const roots: CommentDTO[] = [];
  for (const node of nodes.values()) {
    let root = parentOf(node);
    // Legacy deeper rows are flattened onto their top-level ancestor; the hop
    // limit guards against malformed parent cycles.
    for (let hops = 0; root && hops < nodes.size; hops++) {
      const next = parentOf(root);
      if (!next) break;
      root = next;
    }
    if (root && root !== node) {
      root.replies.push(node);
    } else {
      roots.push(node);
    }
  }

  const prune = (list: CommentDTO[]): CommentDTO[] => {
    const kept: CommentDTO[] = [];
    for (const node of list) {
      node.replies = prune(node.replies);
      if (node.status === "hidden" && node.replies.length === 0) continue;
      kept.push(
        node.status === "hidden" ? toHiddenCommentPlaceholder(node) : node
      );
    }
    return kept;
  };

  const tree = prune(roots);
  tree.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return tree;
}

function sortedPollOptions(poll: CommunityPoll): CommunityPollOption[] {
  return [...(poll.options ?? [])].sort((a, b) => a.position - b.position);
}

function isPollExpired(poll: CommunityPoll): boolean {
  return poll.ends_at.getTime() <= Date.now();
}

function toPollDTO(
  poll: CommunityPoll,
  voteState: PollVoteState
): CommunityPollDTO {
  const viewerVote = voteState.viewerVoteByPoll.get(poll.id) ?? null;
  const expired = isPollExpired(poll);
  const revealResults = expired || viewerVote !== null;
  const options = sortedPollOptions(poll);
  const totalCount = options.reduce(
    (sum, option) => sum + (voteState.countsByOption.get(option.id) ?? 0),
    0
  );

  return {
    id: poll.id,
    ends_at: poll.ends_at,
    total_votes: revealResults ? totalCount : null,
    expired,
    options: options.map((option) => ({
      id: option.id,
      label: option.label,
      position: option.position,
      votes: revealResults
        ? (voteState.countsByOption.get(option.id) ?? 0)
        : null,
    })),
    viewer_vote: viewerVote,
  };
}

// Batched poll lookup for a page of posts. The nested options include is a
// constant-cost query set, unlike one query per post.
async function fetchPollsByPost(
  postIds: number[]
): Promise<Map<number, CommunityPoll>> {
  const pollsByPost = new Map<number, CommunityPoll>();
  if (postIds.length === 0) return pollsByPost;

  const polls = await CommunityPoll.findAll({
    where: { post_id: { [Op.in]: postIds } },
    include: [{ model: CommunityPollOption, as: "options" }],
  });
  for (const poll of polls) {
    pollsByPost.set(poll.post_id, poll);
  }
  return pollsByPost;
}

// Vote totals and the viewer's own votes are fetched in two batched queries
// for the whole page. Per-option counts are aggregated in SQL and summed in
// memory only for the handful of options already present in the result set.
async function fetchPollVoteState(
  viewerId: number | null,
  polls: CommunityPoll[]
): Promise<PollVoteState> {
  const voteState: PollVoteState = {
    countsByOption: new Map<number, number>(),
    viewerVoteByPoll: new Map<number, number>(),
  };
  const pollIds = polls.map((poll) => poll.id);
  const optionIds = polls.flatMap((poll) =>
    (poll.options ?? []).map((option) => option.id)
  );

  const countRowsPromise: Promise<CommunityPollVote[]> =
    optionIds.length > 0
      ? CommunityPollVote.findAll({
          attributes: [
            "option_id",
            [sequelize.fn("COUNT", sequelize.col("id")), "votes"],
          ],
          where: { option_id: { [Op.in]: optionIds } },
          group: ["option_id"],
        })
      : Promise.resolve([]);
  const viewerRowsPromise: Promise<CommunityPollVote[]> =
    viewerId && pollIds.length > 0
      ? CommunityPollVote.findAll({
          attributes: ["poll_id", "option_id"],
          where: {
            usuario_id: viewerId,
            poll_id: { [Op.in]: pollIds },
          },
        })
      : Promise.resolve([]);

  const [countRows, viewerRows] = await Promise.all([
    countRowsPromise,
    viewerRowsPromise,
  ]);
  for (const row of countRows) {
    voteState.countsByOption.set(row.option_id, numericAttr(row, "votes"));
  }
  for (const row of viewerRows) {
    voteState.viewerVoteByPoll.set(row.poll_id, row.option_id);
  }
  return voteState;
}

function toPostDTO(
  row: CommunityPost,
  extras: {
    viewerLiked: boolean;
    viewerSaved: boolean;
    saveCount: number;
    topComment: TopCommentDTO | null;
    poll: CommunityPoll | null;
    pollVoteState?: PollVoteState;
  }
): PostDTO {
  const pollVoteState = extras.pollVoteState ?? {
    countsByOption: new Map<number, number>(),
    viewerVoteByPoll: new Map<number, number>(),
  };
  return {
    id: row.id,
    kind: row.kind,
    product: toProductDTO(row.product),
    title: row.title,
    body: row.body,
    media: row.media ?? [],
    pinned: row.pinned,
    status: row.status,
    view_count: row.view_count,
    like_count: numericAttr(row, "like_count"),
    save_count: extras.saveCount,
    comment_count: numericAttr(row, "comment_count"),
    top_comment: extras.topComment,
    author: toAuthorDTO(row.author),
    creado: row.creado,
    actualizado: row.actualizado,
    edited_at: row.edited_at ?? null,
    viewer_liked: extras.viewerLiked,
    viewer_saved: extras.viewerSaved,
    poll: extras.poll ? toPollDTO(extras.poll, pollVoteState) : null,
  };
}

// Feed ordering. Pinned posts always come first; the second key depends on
// the requested sort. Exported so the ordering is unit-testable.
function buildFeedOrder(sort: CommunityFeedSort): Order {
  switch (sort) {
    case "top":
      return [
        ["pinned", "DESC"],
        [sequelize.literal("like_count"), "DESC"],
        ["creado", "DESC"],
      ];
    case "hot":
      return [
        ["pinned", "DESC"],
        [sequelize.literal(HOT_SCORE_SQL), "DESC"],
        ["creado", "DESC"],
      ];
    case "new":
    default:
      return [
        ["pinned", "DESC"],
        ["creado", "DESC"],
      ];
  }
}

async function userHasPermission(
  rolId: number,
  nombre: string
): Promise<boolean> {
  const permisos = await Permiso.findAll({
    where: { nombre },
    include: {
      model: RolPermiso,
      where: { rol_id: rolId },
    },
  });
  return permisos.length > 0;
}

// Batched lookup of which targets the viewer already liked (no N+1).
async function fetchLikedTargets(
  viewerId: number | null,
  targetType: CommunityLikeTarget,
  targetIds: number[]
): Promise<Set<number>> {
  if (!viewerId || targetIds.length === 0) return new Set<number>();
  const likes = await CommunityLike.findAll({
    attributes: ["target_id"],
    where: {
      usuario_id: viewerId,
      target_type: targetType,
      target_id: { [Op.in]: targetIds },
    },
  });
  return new Set(likes.map((like) => like.target_id));
}

// Batched save counts for a page/detail response: one GROUP BY query no
// matter how many posts are being serialized.
async function fetchSaveCountsByPost(
  postIds: number[]
): Promise<Map<number, number>> {
  const countsByPost = new Map<number, number>();
  if (postIds.length === 0) return countsByPost;

  const rows = await CommunitySave.findAll({
    attributes: [
      "post_id",
      [sequelize.fn("COUNT", sequelize.col("id")), "save_count"],
    ],
    where: { post_id: { [Op.in]: postIds } },
    group: ["post_id"],
  });
  for (const row of rows) {
    countsByPost.set(row.post_id, numericAttr(row, "save_count"));
  }
  return countsByPost;
}

// Batched lookup of which posts the viewer already saved (no N+1).
async function fetchSavedPostIds(
  viewerId: number | null,
  postIds: number[]
): Promise<Set<number>> {
  if (!viewerId || postIds.length === 0) return new Set<number>();
  const saves = await CommunitySave.findAll({
    attributes: ["post_id"],
    where: {
      usuario_id: viewerId,
      post_id: { [Op.in]: postIds },
    },
  });
  return new Set(saves.map((save) => save.post_id));
}

// Batched top-comment lookup for a page of posts. Rows come back ordered by
// like_count DESC then creado ASC, so the first row seen per post is its top
// comment (oldest wins ties); comments with no likes are ignored.
async function fetchTopCommentsByPost(
  postIds: number[]
): Promise<Map<number, TopCommentDTO>> {
  const topByPost = new Map<number, TopCommentDTO>();
  if (postIds.length === 0) return topByPost;

  const rows = await CommunityComment.findAll({
    where: {
      post_id: { [Op.in]: postIds },
      status: "visible",
    },
    attributes: {
      include: [[sequelize.literal(COMMENT_LIKE_COUNT_SQL), "like_count"]],
    },
    include: [AUTHOR_INCLUDE],
    order: [
      [sequelize.literal("like_count"), "DESC"],
      ["creado", "ASC"],
    ],
  });

  for (const row of rows) {
    if (topByPost.has(row.post_id)) continue;
    if (numericAttr(row, "like_count") < 1) continue;
    topByPost.set(row.post_id, toTopCommentDTO(row));
  }

  return topByPost;
}

// Full post DTO via a fresh fetch: used after create/update so the response
// always carries real like_count, comment_count, top_comment and viewer_liked.
// Shared batched serialization for any page (or single row) of post query
// results: likes, saves, top comments and polls are all fetched in a
// constant number of queries no matter how many rows are passed in.
async function serializePostRows(
  rows: CommunityPost[],
  viewerId: number | null
): Promise<PostDTO[]> {
  const postIds = rows.map((row) => row.id);
  const [likedIds, savedIds, saveCounts, topComments, pollsByPost] =
    await Promise.all([
      fetchLikedTargets(viewerId, "post", postIds),
      fetchSavedPostIds(viewerId, postIds),
      fetchSaveCountsByPost(postIds),
      fetchTopCommentsByPost(postIds),
      fetchPollsByPost(postIds),
    ]);
  const pollVoteState = await fetchPollVoteState(viewerId, [
    ...pollsByPost.values(),
  ]);

  return rows.map((row) =>
    toPostDTO(row, {
      viewerLiked: likedIds.has(row.id),
      viewerSaved: savedIds.has(row.id),
      saveCount: saveCounts.get(row.id) ?? 0,
      topComment: topComments.get(row.id) ?? null,
      poll: pollsByPost.get(row.id) ?? null,
      pollVoteState,
    })
  );
}

async function fetchPostDTO(
  postId: number,
  viewerId: number | null
): Promise<PostDTO> {
  const post = await CommunityPost.findByPk(postId, {
    attributes: {
      include: [
        [sequelize.literal(POST_LIKE_COUNT_SQL), "like_count"],
        [sequelize.literal(POST_COMMENT_COUNT_SQL), "comment_count"],
      ],
    },
    include: [AUTHOR_INCLUDE, PRODUCT_INCLUDE],
  });
  if (!post) {
    throw new AppError("Post not found", 404);
  }

  const [dto] = await serializePostRows([post], viewerId);
  return dto;
}

// Redis-deduped view counter. Any Redis failure is logged and skipped so a
// cache outage can never break the post detail endpoint.
async function trackPostView(
  postId: number,
  viewerId: number | null,
  viewerIp?: string
): Promise<boolean> {
  try {
    const redis = getRedisClient();
    const viewerKey = viewerId ?? viewerIp ?? "anonymous";
    const dedupKey = `community:viewed:post:${postId}:${viewerKey}`;
    const setResult = await redis.set(
      dedupKey,
      "1",
      "EX",
      VIEW_DEDUP_TTL_SECONDS,
      "NX"
    );
    if (setResult !== "OK") return false;
    try {
      await CommunityPost.increment("view_count", { where: { id: postId } });
    } catch (error) {
      await redis.del(dedupKey).catch(() => undefined);
      throw error;
    }
    return true;
  } catch (error) {
    logger.warn(
      `[Community] View tracking skipped for post ${postId}: ${toErrorMessage(error)}`
    );
    return false;
  }
}

async function listPosts(
  options: ListPostsOptions = {}
): Promise<ListPostsResult> {
  const sort = options.sort ?? "new";
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(Math.max(1, options.limit ?? 20), 50);
  const viewerId = options.viewerId ?? null;

  // Search uses parameterized LIKE rather than a FULLTEXT index on purpose:
  // InnoDB's default minimum word length (4) would silently drop the short
  // queries and hashtags this community actually searches for, and the table
  // is far too small for a scan to matter. `%`/`_`/`\` are escaped so the
  // query is always matched literally (MySQL's default LIKE escape is `\`).
  let where: WhereOptions = { status: "visible" };
  const query = options.query?.trim();
  if (query) {
    const pattern = `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    where = {
      ...where,
      [Op.or]: [
        { title: { [Op.like]: pattern } },
        { body: { [Op.like]: pattern } },
      ],
    };
  }

  // Separate count so the correlated-subquery attributes cannot leak into
  // the COUNT query and the pagination total stays correct.
  const [total, rows] = await Promise.all([
    CommunityPost.count({ where }),
    CommunityPost.findAll({
      where,
      attributes: {
        include: [
          [sequelize.literal(POST_LIKE_COUNT_SQL), "like_count"],
          [sequelize.literal(POST_COMMENT_COUNT_SQL), "comment_count"],
        ],
      },
      include: [AUTHOR_INCLUDE, PRODUCT_INCLUDE],
      // Search results ignore the feed ordering: pinned posts floating above
      // a result list would read as noise, and relevance ranking needs
      // FULLTEXT (rejected above), so newest-first is the honest order.
      order: query
        ? [
            ["creado", "DESC"],
            ["id", "DESC"],
          ]
        : buildFeedOrder(sort),
      limit,
      offset: (page - 1) * limit,
    }),
  ]);

  const posts = await serializePostRows(rows, viewerId);

  return {
    posts,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  };
}

// The viewer's saved posts, ordered by save time rather than post time. The
// inner join excludes hidden posts without deleting the save rows themselves.
async function listSavedPosts(
  options: ListSavedPostsOptions
): Promise<ListPostsResult> {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(Math.max(1, options.limit ?? 20), 50);
  const userId = options.userId;

  const [total, saveRows] = await Promise.all([
    CommunitySave.count({
      where: { usuario_id: userId },
      include: [
        {
          model: CommunityPost,
          as: "post",
          required: true,
          where: { status: "visible" },
        },
      ],
    }),
    CommunitySave.findAll({
      attributes: ["id", "post_id", "creado"],
      where: { usuario_id: userId },
      include: [
        {
          model: CommunityPost,
          as: "post",
          required: true,
          where: { status: "visible" },
          attributes: ["id"],
        },
      ],
      order: [
        [sequelize.col("CommunitySave.creado"), "DESC"],
        [sequelize.col("CommunitySave.id"), "DESC"],
      ],
      limit,
      offset: (page - 1) * limit,
    }),
  ]);

  const postIds = saveRows.map((save) => save.post_id);
  // Re-fetch the page through the same root-post query shape as the feed.
  // Besides keeping one constant-cost query, this lets the like/comment
  // correlated attributes reference the CommunityPost alias exactly as they
  // do everywhere else (a nested include would alias the table as `post`).
  const unorderedRows =
    postIds.length === 0
      ? []
      : await CommunityPost.findAll({
          where: { id: { [Op.in]: postIds }, status: "visible" },
          attributes: {
            include: [
              [sequelize.literal(POST_LIKE_COUNT_SQL), "like_count"],
              [sequelize.literal(POST_COMMENT_COUNT_SQL), "comment_count"],
            ],
          },
          include: [AUTHOR_INCLUDE, PRODUCT_INCLUDE],
        });
  const rowsById = new Map(unorderedRows.map((row) => [row.id, row]));
  const rows = saveRows.flatMap((save) => {
    const row = rowsById.get(save.post_id);
    return row ? [row] : [];
  });
  const posts = await serializePostRows(rows, userId);

  return {
    posts,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  };
}

// Number of visible posts created after `since`; drives the feed's
// "N new posts" pill. A future `since` simply returns 0.
function countNewPosts(since: Date): Promise<number> {
  return CommunityPost.count({
    where: { status: "visible", creado: { [Op.gt]: since } },
  });
}

async function getPost(
  postId: number,
  viewer: Usuario | null,
  viewerIp?: string
): Promise<PostDetailDTO> {
  const post = await CommunityPost.findByPk(postId, {
    attributes: {
      include: [
        [sequelize.literal(POST_LIKE_COUNT_SQL), "like_count"],
        [sequelize.literal(POST_COMMENT_COUNT_SQL), "comment_count"],
      ],
    },
    include: [AUTHOR_INCLUDE, PRODUCT_INCLUDE],
  });

  if (!post) {
    throw new AppError("Post not found", 404);
  }

  if (post.status !== "visible") {
    const isAuthor = viewer !== null && viewer.id === post.usuario_id;
    const canModerate =
      !isAuthor && viewer !== null
        ? await userHasPermission(viewer.rol_id, "moderar_comunidad")
        : false;
    if (!isAuthor && !canModerate) {
      throw new AppError("Post not found", 404);
    }
  }

  const viewerId = viewer ? viewer.id : null;
  // Visible + hidden comments: hidden ones may need a placeholder node when
  // they still have visible descendants (hidden leaf comments are pruned
  // while building the tree).
  const commentRows = await CommunityComment.findAll({
    where: { post_id: post.id, status: { [Op.in]: ["visible", "hidden"] } },
    attributes: {
      include: [[sequelize.literal(COMMENT_LIKE_COUNT_SQL), "like_count"]],
    },
    include: [AUTHOR_INCLUDE],
    order: [["creado", "ASC"]],
  });

  const commentIds = commentRows.map((row) => row.id);
  const [postLikedIds, postSavedIds, saveCounts, commentLikedIds, pollsByPost] =
    await Promise.all([
      fetchLikedTargets(viewerId, "post", [post.id]),
      fetchSavedPostIds(viewerId, [post.id]),
      fetchSaveCountsByPost([post.id]),
      fetchLikedTargets(viewerId, "comment", commentIds),
      fetchPollsByPost([post.id]),
    ]);
  const poll = pollsByPost.get(post.id) ?? null;
  const pollVoteState = await fetchPollVoteState(viewerId, poll ? [poll] : []);

  const viewCounted = await trackPostView(post.id, viewerId, viewerIp);

  // commentRows are creado ASC, so `>` keeps the oldest comment on ties.
  // Hidden comments never leak into top_comment.
  const topCommentRow = commentRows.reduce<CommunityComment | null>(
    (best, row) => {
      if (row.status !== "visible") return best;
      const likeCount = numericAttr(row, "like_count");
      if (likeCount < 1) return best;
      if (!best || likeCount > numericAttr(best, "like_count")) return row;
      return best;
    },
    null
  );

  const dto = toPostDTO(post, {
    viewerLiked: postLikedIds.has(post.id),
    viewerSaved: postSavedIds.has(post.id),
    saveCount: saveCounts.get(post.id) ?? 0,
    topComment: topCommentRow ? toTopCommentDTO(topCommentRow) : null,
    poll,
    pollVoteState,
  });
  if (viewCounted) {
    dto.view_count += 1;
  }

  return {
    ...dto,
    comments: buildCommentTree(
      commentRows.map((row) => toCommentDTO(row, commentLikedIds))
    ),
  };
}

async function createPost(
  userId: number,
  data: CreatePostData
): Promise<PostDTO> {
  const postValues = {
    usuario_id: userId,
    title: data.title ?? null,
    body: data.body,
    media: data.media ?? null,
    status: "visible" as const,
  };

  let postId: number;
  if (!data.poll) {
    const post = await CommunityPost.create(postValues);
    postId = post.id;
  } else {
    const pollInput = data.poll;
    // The post, poll, and options are one logical write: a partial poll post
    // must never be visible if any insert fails.
    postId = await sequelize.transaction(async (transaction) => {
      const post = await CommunityPost.create(postValues, { transaction });
      const endsAt = new Date(
        Date.now() + pollInput.duration_hours * 60 * 60 * 1000
      );
      const poll = await CommunityPoll.create(
        {
          post_id: post.id,
          ends_at: endsAt,
        },
        { transaction }
      );
      await CommunityPollOption.bulkCreate(
        pollInput.options.map((label, index) => ({
          poll_id: poll.id,
          label,
          position: index + 1,
        })),
        { transaction }
      );
      return post.id;
    });
  }

  // Build the response before starting moderation work. The scan is
  // deliberately fire-and-forget so OpenAI latency can never block posting.
  const dto = await fetchPostDTO(postId, userId);
  void CommunityModerationScanService.scanCreatedPost(
    postId,
    data.title ?? null,
    data.body
  );
  return dto;
}

async function votePoll(
  postId: number,
  userId: number,
  optionId: number
): Promise<PostDTO> {
  const post = await CommunityPost.findByPk(postId);
  if (post?.status !== "visible") {
    throw new AppError("Post not found", 404);
  }

  const pollsByPost = await fetchPollsByPost([post.id]);
  const poll = pollsByPost.get(post.id);
  if (!poll) {
    throw new AppError("Poll not found", 404);
  }
  if (isPollExpired(poll)) {
    throw new AppError("Poll has expired", 409);
  }
  if (!(poll.options ?? []).some((option) => option.id === optionId)) {
    throw new AppError("Option does not belong to this poll", 400);
  }

  const existingVote = await CommunityPollVote.findOne({
    where: { poll_id: poll.id, usuario_id: userId },
  });
  if (existingVote) {
    throw new AppError("User has already voted in this poll", 409);
  }

  try {
    await CommunityPollVote.create({
      poll_id: poll.id,
      option_id: optionId,
      usuario_id: userId,
    });
  } catch (error) {
    // The unique (poll_id, usuario_id) index is the concurrency guard: when
    // two simultaneous first votes race, exactly one insert can win.
    if (!(error instanceof UniqueConstraintError)) throw error;
    throw new AppError("User has already voted in this poll", 409);
  }

  return fetchPostDTO(post.id, userId);
}

// Notification text quotes the post title; titleless posts fall back to a
// body snippet.
function postLabel(post: CommunityPost): string {
  return post.title ?? post.body.slice(0, 50);
}

async function createComment(
  postId: number,
  user: Usuario,
  body: string,
  parentId?: number
): Promise<CommentDTO> {
  const post = await CommunityPost.findByPk(postId);
  if (post?.status !== "visible") {
    throw new AppError("Post not found", 404);
  }

  let parent: CommunityComment | null = null;
  if (parentId !== undefined && parentId !== null) {
    parent = await CommunityComment.findByPk(parentId);
    if (parent?.status !== "visible") {
      throw new AppError("Comment not found", 404);
    }
    if (parent.post_id !== post.id) {
      throw new AppError("Parent comment belongs to a different post", 400);
    }
  }

  // Threads are one level deep: a reply to a reply is stored under the
  // top-level comment. Notifications still target the replied-to author.
  const comment = await CommunityComment.create({
    post_id: post.id,
    parent_id: parent ? (parent.parent_id ?? parent.id) : null,
    usuario_id: user.id,
    body,
    status: "visible",
  });

  // Notify the post author (skip self-comments and authorless system posts).
  // A notification failure must never fail the comment itself.
  if (post.usuario_id !== null && post.usuario_id !== user.id) {
    try {
      await NotificacionService.crear(
        post.usuario_id,
        "Nueva respuesta en tu post",
        `${user.nickname} comentó en "${postLabel(post)}"`,
        "comunidad_respuesta",
        {
          post_id: post.id,
          comment_id: comment.id,
          actor_id: user.id,
          actor_nickname: user.nickname,
        },
        `/comunidad/${post.id}`
      );
    } catch (error) {
      logger.warn(
        `[Community] Failed to create reply notification for post ${post.id}: ${toErrorMessage(error)}`
      );
    }
  }

  // On replies, also notify the parent comment's author. Skipped on
  // self-replies and when the parent author is the post author (already
  // notified above, so nobody receives two notifications for one reply).
  if (
    parent &&
    parent.usuario_id !== user.id &&
    parent.usuario_id !== post.usuario_id
  ) {
    try {
      await NotificacionService.crear(
        parent.usuario_id,
        "Nueva respuesta a tu comentario",
        `${user.nickname} respondió a tu comentario en "${postLabel(post)}"`,
        "comunidad_respuesta",
        {
          post_id: post.id,
          comment_id: comment.id,
          parent_comment_id: parent.id,
          actor_id: user.id,
          actor_nickname: user.nickname,
        },
        `/comunidad/${post.id}`
      );
    } catch (error) {
      logger.warn(
        `[Community] Failed to create reply notification for comment ${parent.id}: ${toErrorMessage(error)}`
      );
    }
  }

  const dto = {
    ...toCommentDTO(comment, new Set<number>()),
    author: toAuthorDTO(user),
  };
  // The row and notification work are already done; scan in the background
  // so a moderation outage or slow OpenAI response cannot block commenting.
  void CommunityModerationScanService.scanCreatedComment(comment.id, body);
  return dto;
}

// Delete-first membership toggle shared by likes and saves: each request
// applies exactly one atomic change, so concurrent toggles behave as if they
// ran one after another. A UniqueConstraintError on create means a concurrent
// toggle inserted first, and this request then undoes it.
async function toggleMembership(options: {
  destroy: () => Promise<number>;
  create: () => Promise<unknown>;
  count: () => Promise<number>;
}): Promise<{ active: boolean; total: number }> {
  let active: boolean;
  const removed = await options.destroy();
  if (removed > 0) {
    active = false;
  } else {
    try {
      await options.create();
      active = true;
    } catch (error) {
      if (!(error instanceof UniqueConstraintError)) throw error;
      await options.destroy();
      active = false;
    }
  }
  const total = await options.count();
  return { active, total };
}

async function toggleLike(
  userId: number,
  targetType: CommunityLikeTarget,
  targetId: number
): Promise<{ liked: boolean; like_count: number }> {
  let target: CommunityPost | CommunityComment | null;
  if (targetType === "post") {
    target = await CommunityPost.findByPk(targetId);
  } else {
    // Comments are only likeable while their post is visible too.
    const comment = await CommunityComment.findByPk(targetId);
    const parent =
      comment?.status === "visible"
        ? await CommunityPost.findByPk(comment.post_id)
        : null;
    target = parent?.status === "visible" ? comment : null;
  }

  if (target?.status !== "visible") {
    throw new AppError("Not found", 404);
  }

  const likeWhere = {
    usuario_id: userId,
    target_type: targetType,
    target_id: targetId,
  };

  const { active: liked, total: like_count } = await toggleMembership({
    destroy: () => CommunityLike.destroy({ where: likeWhere }),
    create: () => CommunityLike.create(likeWhere),
    count: () =>
      CommunityLike.count({
        where: { target_type: targetType, target_id: targetId },
      }),
  });

  return { liked, like_count };
}

async function toggleSave(
  userId: number,
  postId: number
): Promise<{ saved: boolean; save_count: number }> {
  const post = await CommunityPost.findByPk(postId);
  if (post?.status !== "visible") {
    throw new AppError("Not found", 404);
  }

  const saveWhere = {
    post_id: postId,
    usuario_id: userId,
  };

  const { active: saved, total: save_count } = await toggleMembership({
    destroy: () => CommunitySave.destroy({ where: saveWhere }),
    create: () => CommunitySave.create(saveWhere),
    count: () => CommunitySave.count({ where: { post_id: postId } }),
  });

  return { saved, save_count };
}

// Minimal shape shared by CommunityPost and CommunityComment for soft-hides.
// usuario_id is nullable on posts only (authorless restock posts are never
// "owned" by the viewer).
interface HideableRow {
  usuario_id: number | null;
  status: string;
  update(values: Record<string, unknown>): Promise<unknown>;
}

async function hideOwnedOrModerated(
  instance: HideableRow | null,
  user: Usuario,
  notFoundMessage: string,
  extraUpdates: Record<string, unknown> = {}
): Promise<void> {
  if (!instance || instance.status === "hidden") {
    throw new AppError(notFoundMessage, 404);
  }

  const isOwner = instance.usuario_id === user.id;
  if (
    !isOwner &&
    !(await userHasPermission(user.rol_id, "moderar_comunidad"))
  ) {
    throw new AppError("Permission denied", 403);
  }

  await instance.update({
    status: "hidden",
    hidden_by: user.id,
    hidden_at: new Date(),
    hidden_reason: isOwner ? "deleted_by_author" : "removed_by_moderator",
    ...extraUpdates,
  });
}

// Comment DTO with real like_count/viewer_liked for single-comment
// responses (create/edit/pin/remove). replies stays empty: the nested
// thread only exists inside the post detail tree.
async function fetchCommentDTO(
  comment: CommunityComment,
  viewerId: number | null
): Promise<CommentDTO> {
  const [likedIds, likeCount] = await Promise.all([
    fetchLikedTargets(viewerId, "comment", [comment.id]),
    CommunityLike.count({
      where: { target_type: "comment", target_id: comment.id },
    }),
  ]);

  const dto = toCommentDTO(comment, likedIds);
  dto.like_count = likeCount;
  return dto;
}

async function removePost(postId: number, user: Usuario): Promise<PostDTO> {
  const post = await CommunityPost.findByPk(postId);
  await hideOwnedOrModerated(post, user, "Post not found");
  return fetchPostDTO(post.id, user.id);
}

async function removeComment(
  commentId: number,
  user: Usuario
): Promise<CommentDTO> {
  const comment = await CommunityComment.findByPk(commentId, {
    include: [AUTHOR_INCLUDE],
  });
  // A hidden comment cannot be unpinned through the pin endpoint.
  await hideOwnedOrModerated(comment, user, "Comment not found", {
    pinned: false,
  });
  return fetchCommentDTO(comment, user.id);
}

async function updatePost(
  postId: number,
  user: Usuario,
  data: UpdatePostData
): Promise<PostDTO> {
  const post = await CommunityPost.findByPk(postId);
  if (post?.status !== "visible") {
    throw new AppError("Post not found", 404);
  }
  // Only the author edits content; moderators hide instead of editing.
  if (post.usuario_id !== user.id) {
    throw new AppError("Permission denied", 403);
  }

  await post.update({
    ...(data.title !== undefined ? { title: data.title } : {}),
    ...(data.body !== undefined ? { body: data.body } : {}),
    edited_at: new Date(),
  });

  return fetchPostDTO(post.id, user.id);
}

async function updateComment(
  commentId: number,
  user: Usuario,
  body: string
): Promise<CommentDTO> {
  const comment = await CommunityComment.findByPk(commentId, {
    include: [AUTHOR_INCLUDE],
  });
  if (comment?.status !== "visible") {
    throw new AppError("Comment not found", 404);
  }
  const post = await CommunityPost.findByPk(comment.post_id);
  if (post?.status !== "visible") {
    throw new AppError("Comment not found", 404);
  }
  if (comment.usuario_id !== user.id) {
    throw new AppError("Permission denied", 403);
  }

  await comment.update({ body, edited_at: new Date() });
  return fetchCommentDTO(comment, user.id);
}

async function setCommentPinned(
  commentId: number,
  pinned: boolean,
  user: Usuario
): Promise<CommentDTO> {
  const comment = await CommunityComment.findByPk(commentId, {
    include: [AUTHOR_INCLUDE],
  });
  if (comment?.status !== "visible") {
    throw new AppError("Comment not found", 404);
  }
  const post = await CommunityPost.findByPk(comment.post_id);
  if (post?.status !== "visible") {
    throw new AppError("Comment not found", 404);
  }
  if (comment.parent_id !== null) {
    throw new AppError("Only top-level comments can be pinned", 400);
  }

  const isPostAuthor = user.id === post.usuario_id;
  if (
    !isPostAuthor &&
    !(await userHasPermission(user.rol_id, "moderar_comunidad"))
  ) {
    throw new AppError("Permission denied", 403);
  }

  if (pinned) {
    // At most one pinned comment per post: unpin the previous one in the
    // same transaction before pinning this comment.
    await sequelize.transaction(async (transaction) => {
      // Exclude this comment so re-pinning an already pinned comment is not
      // cleared in the DB while the loaded instance still reads pinned=true.
      await CommunityComment.update(
        { pinned: false },
        {
          where: {
            post_id: post.id,
            pinned: true,
            id: { [Op.ne]: comment.id },
          },
          transaction,
        }
      );
      await comment.update({ pinned: true }, { transaction });
    });
  } else {
    await comment.update({ pinned: false });
  }

  return fetchCommentDTO(comment, user.id);
}

async function setPinned(
  postId: number,
  pinned: boolean,
  viewerId: number | null = null
): Promise<PostDTO> {
  const post = await CommunityPost.findByPk(postId);
  if (!post) {
    throw new AppError("Post not found", 404);
  }

  await post.update({ pinned });
  return fetchPostDTO(post.id, viewerId);
}

const CommunityService = {
  buildFeedOrder,
  buildCommentTree,
  listPosts,
  listSavedPosts,
  countNewPosts,
  getPost,
  createPost,
  votePoll,
  createComment,
  toggleLike,
  toggleSave,
  removePost,
  removeComment,
  updatePost,
  updateComment,
  setPinned,
  setCommentPinned,
  userHasPermission,
  // Backend-internal read/serialization helpers shared with the admin
  // moderation service. They are not exposed as HTTP routes.
  fetchPostDTO,
  fetchCommentDTO,
  fetchLikedTargets,
  fetchSavedPostIds,
  fetchSaveCountsByPost,
  fetchTopCommentsByPost,
  fetchPollsByPost,
  fetchPollVoteState,
  toPostDTO,
  toCommentDTO,
};

export = CommunityService;
