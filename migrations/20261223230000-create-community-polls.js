"use strict";

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable("community_polls", {
      id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },
      post_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "community_posts", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "CASCADE",
        comment: "Post al que pertenece la encuesta (máximo una por post)",
      },
      ends_at: {
        type: Sequelize.DATE,
        allowNull: false,
        comment:
          "Fecha límite para votar; los resultados quedan visibles al expirar",
      },
      creado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal("CURRENT_TIMESTAMP"),
      },
      actualizado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal(
          "CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
        ),
      },
    });

    await queryInterface.addIndex("community_polls", ["post_id"], {
      unique: true,
      name: "uq_community_polls_post",
    });
    await queryInterface.addIndex("community_polls", ["ends_at"], {
      name: "idx_community_polls_ends_at",
    });

    await queryInterface.createTable("community_poll_options", {
      id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },
      poll_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "community_polls", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "CASCADE",
      },
      label: {
        type: Sequelize.STRING(100),
        allowNull: false,
      },
      position: {
        type: Sequelize.SMALLINT.UNSIGNED,
        allowNull: false,
        comment: "Orden estable de visualización, comenzando en 1",
      },
      creado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal("CURRENT_TIMESTAMP"),
      },
      actualizado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal(
          "CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
        ),
      },
    });

    await queryInterface.addIndex(
      "community_poll_options",
      ["poll_id", "position"],
      { unique: true, name: "uq_community_poll_options_poll_position" }
    );

    await queryInterface.createTable("community_poll_votes", {
      id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },
      poll_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "community_polls", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "CASCADE",
      },
      option_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "community_poll_options", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "CASCADE",
      },
      usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: "usuarios", key: "id" },
      },
      creado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal("CURRENT_TIMESTAMP"),
      },
      actualizado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal(
          "CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
        ),
      },
    });

    await queryInterface.addIndex(
      "community_poll_votes",
      ["poll_id", "usuario_id"],
      { unique: true, name: "uq_community_poll_votes_poll_user" }
    );
    await queryInterface.addIndex("community_poll_votes", ["option_id"], {
      name: "idx_community_poll_votes_option",
    });
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable("community_poll_votes");
    await queryInterface.dropTable("community_poll_options");
    await queryInterface.dropTable("community_polls");
  },
};
