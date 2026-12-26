import { Producto, Rol, Usuario } from "../models";

// Query fragments shared by the public community read service and the admin
// moderation service. Keeping the SQL identical avoids diverging counters.
export const AUTHOR_INCLUDE = {
  model: Usuario,
  as: "author",
  attributes: ["id", "nickname", "kick_data"],
  include: [{ model: Rol, attributes: ["nombre"] }],
};

// Left join: system posts keep working when the product row is deleted.
export const PRODUCT_INCLUDE = {
  model: Producto,
  as: "product",
  attributes: [
    "id",
    "slug",
    "nombre",
    "imagen_url",
    "precio",
    "stock",
    "estado",
  ],
  required: false,
};

export const POST_LIKE_COUNT_SQL =
  "(SELECT COUNT(*) FROM community_likes WHERE community_likes.target_type = 'post' AND community_likes.target_id = CommunityPost.id)";
export const POST_COMMENT_COUNT_SQL =
  "(SELECT COUNT(*) FROM community_comments WHERE community_comments.post_id = CommunityPost.id AND community_comments.status = 'visible')";
export const COMMENT_LIKE_COUNT_SQL =
  "(SELECT COUNT(*) FROM community_likes WHERE community_likes.target_type = 'comment' AND community_likes.target_id = CommunityComment.id)";
