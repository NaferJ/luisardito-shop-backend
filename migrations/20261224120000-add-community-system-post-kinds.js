"use strict";

// Adds system-post support to community_posts:
//  - kind distinguishes user posts from automatic redemption/restock posts.
//  - product_id links a system post to its product (SET NULL so a deleted
//    product never orphans the post).
//  - canje_id is the hard dedupe key: at most one post per redemption, even
//    across deliver -> return -> deliver cycles (MySQL allows many NULLs
//    under a unique index).
//  - usuario_id becomes nullable on posts only: restock posts have no human
//    author. Comments keep NOT NULL through their own column.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn("community_posts", "kind", {
      type: Sequelize.ENUM("user", "redemption", "restock"),
      allowNull: false,
      defaultValue: "user",
      comment: "Origen del post: usuario, canje automático o reposición",
    });

    await queryInterface.addColumn("community_posts", "product_id", {
      type: Sequelize.INTEGER,
      allowNull: true,
      comment: "Producto relacionado (posts de sistema)",
    });

    await queryInterface.addColumn("community_posts", "canje_id", {
      type: Sequelize.INTEGER,
      allowNull: true,
      comment: "Canje origen del post de canje (dedupe duro)",
    });

    // Named constraints so `down` can drop them deterministically before
    // removing the columns (MySQL refuses DROP COLUMN under a live FK).
    await queryInterface.addConstraint("community_posts", {
      fields: ["product_id"],
      type: "foreign key",
      name: "fk_community_posts_product",
      references: { table: "productos", field: "id" },
      onDelete: "SET NULL",
    });
    await queryInterface.addConstraint("community_posts", {
      fields: ["canje_id"],
      type: "foreign key",
      name: "fk_community_posts_canje",
      references: { table: "canjes", field: "id" },
      onDelete: "SET NULL",
    });

    await queryInterface.addIndex("community_posts", ["product_id"], {
      name: "idx_community_posts_product",
    });
    // Unique on canje_id: MySQL allows many NULLs, so user posts (NULL)
    // never collide while each canje maps to at most one post.
    await queryInterface.addIndex("community_posts", ["canje_id"], {
      unique: true,
      name: "uq_community_posts_canje",
    });

    // Restock posts have no human author. Raw MODIFY is required: Sequelize's
    // MySQL changeColumn drops the CHANGE clause entirely when the attribute
    // carries `references`, emitting only ADD FOREIGN KEY (duplicate FK, column
    // untouched). MODIFY keeps the existing FK and adds none.
    await queryInterface.sequelize.query(
      "ALTER TABLE community_posts MODIFY usuario_id INT NULL COMMENT 'Autor del post'"
    );
  },

  down: async (queryInterface, Sequelize) => {
    // Restock posts have usuario_id NULL; delete them before NOT NULL is
    // restored (redemption posts keep a real author and survive the undo).
    await queryInterface.sequelize.query(
      "DELETE FROM community_posts WHERE usuario_id IS NULL"
    );

    await queryInterface.sequelize.query(
      "ALTER TABLE community_posts MODIFY usuario_id INT NOT NULL COMMENT 'Autor del post'"
    );

    // FKs first: MySQL refuses to drop an index a foreign key still uses.
    await queryInterface.removeConstraint(
      "community_posts",
      "fk_community_posts_canje"
    );
    await queryInterface.removeConstraint(
      "community_posts",
      "fk_community_posts_product"
    );
    await queryInterface.removeIndex(
      "community_posts",
      "uq_community_posts_canje"
    );
    await queryInterface.removeIndex(
      "community_posts",
      "idx_community_posts_product"
    );

    await queryInterface.removeColumn("community_posts", "canje_id");
    await queryInterface.removeColumn("community_posts", "product_id");
    await queryInterface.removeColumn("community_posts", "kind");
  },
};
