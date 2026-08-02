-- ============================================================
-- WardrobeMax schema — SQL Server / SSMS version
-- Converted from the MySQL schema. Run this whole script in SSMS
-- against your local SQL Server instance (New Query > paste > Execute,
-- or F5).
--
-- Changes from the MySQL version (all functionally required, not stylistic):
--   • ENUM columns          -> NVARCHAR + CHECK constraint (T-SQL has no ENUM)
--   • AUTO_INCREMENT        -> IDENTITY(1,1)
--   • ON UPDATE CURRENT_TIMESTAMP  -> removed (T-SQL has no such clause;
--     the app now sets updated_at itself on every write — see models.py)
--   • TIMESTAMP             -> DATETIME2 (SQL Server's TIMESTAMP means
--     something totally different — an auto-generated binary row-version,
--     not a date/time — using it would have silently broken every
--     created_at/updated_at column)
--   • KEY idx_... inline    -> separate CREATE INDEX statements (T-SQL
--     doesn't support MySQL's inline KEY syntax)
--   • Three foreign keys changed from CASCADE to NO ACTION
--     (outfit_items.wardrobe_item_id, recommendation_items.wardrobe_item_id,
--     tryon_request_items.wardrobe_item_id, stylist_recommendations.session_id).
--     Required: as written with CASCADE, SQL Server rejects this schema
--     outright with "may cause cycles or multiple cascade paths" (error 1785)
--     because e.g. users -> wardrobe_items -> outfit_items and
--     users -> outfits -> outfit_items are two different cascade routes to
--     the same table. The backend now deletes these join-table rows
--     explicitly before deleting a wardrobe item (see
--     delete_wardrobe_item in main.py) so behavior is unchanged either way.
--   • ENGINE=InnoDB / CHARSET / COLLATE clauses removed (MySQL-only)
-- ============================================================

IF DB_ID('wardrobe_max') IS NULL
BEGIN
    CREATE DATABASE wardrobe_max;
END
GO

USE wardrobe_max;
GO

IF OBJECT_ID('dbo.tryon_request_items', 'U') IS NOT NULL DROP TABLE dbo.tryon_request_items;
IF OBJECT_ID('dbo.tryon_requests', 'U') IS NOT NULL DROP TABLE dbo.tryon_requests;
IF OBJECT_ID('dbo.recommendation_items', 'U') IS NOT NULL DROP TABLE dbo.recommendation_items;
IF OBJECT_ID('dbo.stylist_recommendations', 'U') IS NOT NULL DROP TABLE dbo.stylist_recommendations;
IF OBJECT_ID('dbo.chat_messages', 'U') IS NOT NULL DROP TABLE dbo.chat_messages;
IF OBJECT_ID('dbo.chat_sessions', 'U') IS NOT NULL DROP TABLE dbo.chat_sessions;
IF OBJECT_ID('dbo.outfit_items', 'U') IS NOT NULL DROP TABLE dbo.outfit_items;
IF OBJECT_ID('dbo.outfits', 'U') IS NOT NULL DROP TABLE dbo.outfits;
IF OBJECT_ID('dbo.wardrobe_items', 'U') IS NOT NULL DROP TABLE dbo.wardrobe_items;
IF OBJECT_ID('dbo.users', 'U') IS NOT NULL DROP TABLE dbo.users;
GO


CREATE TABLE users (
    user_id       VARCHAR(64)   NOT NULL,
    username      NVARCHAR(100)     NULL,
    email         NVARCHAR(255)     NULL,
    password_hash VARCHAR(255)      NULL,   -- bcrypt hash; NULL for legacy/passwordless rows
    created_at    DATETIME2     NOT NULL CONSTRAINT df_users_created_at DEFAULT (GETDATE()),
    updated_at    DATETIME2     NOT NULL CONSTRAINT df_users_updated_at DEFAULT (GETDATE()),
    CONSTRAINT pk_users PRIMARY KEY (user_id),
    CONSTRAINT uq_users_email UNIQUE (email)
);
GO


CREATE TABLE wardrobe_items (
    id          VARCHAR(36)   NOT NULL,               -- matches contract `id` (string)
    user_id     VARCHAR(64)   NOT NULL CONSTRAINT df_wardrobe_items_user_id DEFAULT ('test_user_1'),
    image_url   NVARCHAR(500) NOT NULL,
    type        NVARCHAR(50)  NOT NULL,
    color       NVARCHAR(50)  NOT NULL,
    formality   VARCHAR(20)   NOT NULL,
    season      VARCHAR(20)   NOT NULL,
    created_at  DATETIME2     NOT NULL CONSTRAINT df_wardrobe_items_created_at DEFAULT (GETDATE()),
    updated_at  DATETIME2     NOT NULL CONSTRAINT df_wardrobe_items_updated_at DEFAULT (GETDATE()),
    CONSTRAINT pk_wardrobe_items PRIMARY KEY (id),
    CONSTRAINT ck_wardrobe_items_formality CHECK (formality IN ('casual', 'semi-formal', 'formal')),
    CONSTRAINT ck_wardrobe_items_season CHECK (season IN ('summer', 'winter', 'all-season')),
    CONSTRAINT fk_wardrobe_items_user
        FOREIGN KEY (user_id) REFERENCES users(user_id)
        ON DELETE CASCADE ON UPDATE CASCADE
);
GO
CREATE INDEX idx_wardrobe_items_user_id   ON wardrobe_items(user_id);
CREATE INDEX idx_wardrobe_items_type      ON wardrobe_items(type);
CREATE INDEX idx_wardrobe_items_formality ON wardrobe_items(formality);
CREATE INDEX idx_wardrobe_items_season    ON wardrobe_items(season);
GO


CREATE TABLE outfits (
    id          VARCHAR(36)   NOT NULL,
    user_id     VARCHAR(64)   NOT NULL CONSTRAINT df_outfits_user_id DEFAULT ('test_user_1'),
    name        NVARCHAR(150) NOT NULL,
    occasion    NVARCHAR(100)     NULL,   -- e.g. "office meeting", "wedding"
    created_at  DATETIME2     NOT NULL CONSTRAINT df_outfits_created_at DEFAULT (GETDATE()),
    CONSTRAINT pk_outfits PRIMARY KEY (id),
    CONSTRAINT fk_outfits_user
        FOREIGN KEY (user_id) REFERENCES users(user_id)
        ON DELETE CASCADE ON UPDATE CASCADE
);
GO
CREATE INDEX idx_outfits_user_id ON outfits(user_id);
GO


CREATE TABLE outfit_items (
    id                BIGINT        NOT NULL IDENTITY(1,1),
    outfit_id         VARCHAR(36)   NOT NULL,
    wardrobe_item_id  VARCHAR(36)   NOT NULL,
    role              VARCHAR(20)   NOT NULL,
    CONSTRAINT pk_outfit_items PRIMARY KEY (id),
    CONSTRAINT ck_outfit_items_role CHECK (role IN ('top', 'bottom', 'outerwear', 'shoes', 'accessory')),
    CONSTRAINT fk_outfit_items_outfit
        FOREIGN KEY (outfit_id) REFERENCES outfits(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    -- NO ACTION, not CASCADE — see header comment. App deletes these rows
    -- explicitly before deleting a wardrobe item.
    CONSTRAINT fk_outfit_items_item
        FOREIGN KEY (wardrobe_item_id) REFERENCES wardrobe_items(id),
    CONSTRAINT uq_outfit_item UNIQUE (outfit_id, wardrobe_item_id)
);
GO


CREATE TABLE chat_sessions (
    id          VARCHAR(36)  NOT NULL,
    user_id     VARCHAR(64)  NOT NULL CONSTRAINT df_chat_sessions_user_id DEFAULT ('test_user_1'),
    started_at  DATETIME2    NOT NULL CONSTRAINT df_chat_sessions_started_at DEFAULT (GETDATE()),
    ended_at    DATETIME2        NULL,
    CONSTRAINT pk_chat_sessions PRIMARY KEY (id),
    CONSTRAINT fk_chat_sessions_user
        FOREIGN KEY (user_id) REFERENCES users(user_id)
        ON DELETE CASCADE ON UPDATE CASCADE
);
GO
CREATE INDEX idx_chat_sessions_user_id ON chat_sessions(user_id);
GO


CREATE TABLE chat_messages (
    id          BIGINT        NOT NULL IDENTITY(1,1),
    session_id  VARCHAR(36)   NOT NULL,
    sender      VARCHAR(20)   NOT NULL,
    message     NVARCHAR(MAX) NOT NULL,
    created_at  DATETIME2     NOT NULL CONSTRAINT df_chat_messages_created_at DEFAULT (GETDATE()),
    CONSTRAINT pk_chat_messages PRIMARY KEY (id),
    CONSTRAINT ck_chat_messages_sender CHECK (sender IN ('user', 'assistant')),
    CONSTRAINT fk_chat_messages_session
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id)
        ON DELETE CASCADE ON UPDATE CASCADE
);
GO
CREATE INDEX idx_chat_messages_session_id ON chat_messages(session_id);
GO


CREATE TABLE stylist_recommendations (
    id          VARCHAR(36)   NOT NULL,
    session_id  VARCHAR(36)       NULL,   -- nullable: a recommendation can be
                                           -- requested outside an open chat session
    user_id     VARCHAR(64)   NOT NULL CONSTRAINT df_stylist_recommendations_user_id DEFAULT ('test_user_1'),
    reasoning   NVARCHAR(MAX) NOT NULL,
    created_at  DATETIME2     NOT NULL CONSTRAINT df_stylist_recommendations_created_at DEFAULT (GETDATE()),
    CONSTRAINT pk_stylist_recommendations PRIMARY KEY (id),
    -- NO ACTION, not SET NULL — see header comment (avoids a second cascade
    -- path to this table alongside fk_recommendations_user below).
    CONSTRAINT fk_recommendations_session
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id),
    CONSTRAINT fk_recommendations_user
        FOREIGN KEY (user_id) REFERENCES users(user_id)
        ON DELETE CASCADE ON UPDATE CASCADE
);
GO
CREATE INDEX idx_recommendations_session_id ON stylist_recommendations(session_id);
CREATE INDEX idx_recommendations_user_id ON stylist_recommendations(user_id);
GO


CREATE TABLE recommendation_items (
    id                 BIGINT       NOT NULL IDENTITY(1,1),
    recommendation_id  VARCHAR(36)  NOT NULL,
    wardrobe_item_id   VARCHAR(36)  NOT NULL,
    CONSTRAINT pk_recommendation_items PRIMARY KEY (id),
    CONSTRAINT fk_rec_items_recommendation
        FOREIGN KEY (recommendation_id) REFERENCES stylist_recommendations(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    -- NO ACTION — see header comment.
    CONSTRAINT fk_rec_items_item
        FOREIGN KEY (wardrobe_item_id) REFERENCES wardrobe_items(id),
    CONSTRAINT uq_recommendation_item UNIQUE (recommendation_id, wardrobe_item_id)
);
GO


CREATE TABLE tryon_requests (
    id                 VARCHAR(36)   NOT NULL,
    user_id            VARCHAR(64)   NOT NULL CONSTRAINT df_tryon_requests_user_id DEFAULT ('test_user_1'),
    person_image_url   NVARCHAR(500) NOT NULL,
    status             VARCHAR(20)   NOT NULL CONSTRAINT df_tryon_requests_status DEFAULT ('pending'),
    result_image_url   NVARCHAR(500)     NULL,
    error_message      NVARCHAR(500)     NULL,
    created_at         DATETIME2     NOT NULL CONSTRAINT df_tryon_requests_created_at DEFAULT (GETDATE()),
    completed_at       DATETIME2         NULL,
    CONSTRAINT pk_tryon_requests PRIMARY KEY (id),
    CONSTRAINT ck_tryon_requests_status CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
    CONSTRAINT fk_tryon_requests_user
        FOREIGN KEY (user_id) REFERENCES users(user_id)
        ON DELETE CASCADE ON UPDATE CASCADE
);
GO
CREATE INDEX idx_tryon_requests_user_id ON tryon_requests(user_id);
CREATE INDEX idx_tryon_requests_status  ON tryon_requests(status);
GO


CREATE TABLE tryon_request_items (
    id                 BIGINT       NOT NULL IDENTITY(1,1),
    tryon_request_id   VARCHAR(36)  NOT NULL,
    wardrobe_item_id   VARCHAR(36)  NOT NULL,
    CONSTRAINT pk_tryon_request_items PRIMARY KEY (id),
    CONSTRAINT fk_tryon_items_request
        FOREIGN KEY (tryon_request_id) REFERENCES tryon_requests(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    -- NO ACTION — see header comment.
    CONSTRAINT fk_tryon_items_item
        FOREIGN KEY (wardrobe_item_id) REFERENCES wardrobe_items(id),
    CONSTRAINT uq_tryon_request_item UNIQUE (tryon_request_id, wardrobe_item_id)
);
GO


-- ============================================================
-- Seed data
-- ============================================================

INSERT INTO users (user_id, username, email) VALUES
    ('test_user_1', 'test_user_1', 'test_user_1@wardrobemax.dev');
GO

INSERT INTO wardrobe_items
    (id, user_id, image_url, type, color, formality, season) VALUES
    ('wi-0001', 'test_user_1', 'https://cdn.wardrobemax.dev/mock/tshirt_white.jpg',      'T-Shirt',     'White',      'casual',      'summer'),
    ('wi-0002', 'test_user_1', 'https://cdn.wardrobemax.dev/mock/jeans_blue.jpg',         'Jeans',       'Blue',       'casual',      'all-season'),
    ('wi-0003', 'test_user_1', 'https://cdn.wardrobemax.dev/mock/sneakers_white.jpg',     'Sneakers',    'White',      'casual',      'all-season'),
    ('wi-0004', 'test_user_1', 'https://cdn.wardrobemax.dev/mock/blazer_navy.jpg',        'Blazer',      'Navy',       'formal',      'all-season'),
    ('wi-0005', 'test_user_1', 'https://cdn.wardrobemax.dev/mock/dress_shirt_lightblue.jpg','Dress Shirt','Light Blue', 'semi-formal', 'all-season'),
    ('wi-0006', 'test_user_1', 'https://cdn.wardrobemax.dev/mock/dress_pants_black.jpg',  'Dress Pants', 'Black',      'formal',      'all-season'),
    ('wi-0007', 'test_user_1', 'https://cdn.wardrobemax.dev/mock/sweater_charcoal.jpg',   'Wool Sweater','Charcoal',   'semi-formal', 'winter');
GO

INSERT INTO outfits (id, user_id, name, occasion) VALUES
    ('outfit-0001', 'test_user_1', 'Weekend Casual',  'casual hangout'),
    ('outfit-0002', 'test_user_1', 'Business Formal',  'office meeting');
GO

INSERT INTO outfit_items (outfit_id, wardrobe_item_id, role) VALUES
    ('outfit-0001', 'wi-0001', 'top'),
    ('outfit-0001', 'wi-0002', 'bottom'),
    ('outfit-0001', 'wi-0003', 'shoes'),
    ('outfit-0002', 'wi-0005', 'top'),
    ('outfit-0002', 'wi-0006', 'bottom'),
    ('outfit-0002', 'wi-0004', 'outerwear');
GO

INSERT INTO chat_sessions (id, user_id) VALUES
    ('session-0001', 'test_user_1');
GO

INSERT INTO chat_messages (session_id, sender, message) VALUES
    ('session-0001', 'user',      'I have dinner with friends tonight, what should I wear?'),
    ('session-0001', 'assistant', 'Since it is a casual dinner, I would go with your white tee, blue jeans, and white sneakers — comfortable but still put-together.');
GO

INSERT INTO stylist_recommendations (id, session_id, user_id, reasoning) VALUES
    ('rec-0001', 'session-0001', 'test_user_1',
     'Dinner with friends calls for a relaxed, casual look. This combination keeps you comfortable while still looking intentional, and all three pieces are already marked casual/all-season in your wardrobe.');
GO

INSERT INTO recommendation_items (recommendation_id, wardrobe_item_id) VALUES
    ('rec-0001', 'wi-0001'),
    ('rec-0001', 'wi-0002'),
    ('rec-0001', 'wi-0003');
GO

INSERT INTO tryon_requests
    (id, user_id, person_image_url, status, result_image_url, completed_at) VALUES
    ('tryon-0001', 'test_user_1',
     'https://cdn.wardrobemax.dev/mock/users/test_user_1_person.jpg',
     'completed',
     'https://cdn.wardrobemax.dev/mock/tryon_results/tryon-0001_result.jpg',
     GETDATE());
GO

INSERT INTO tryon_request_items (tryon_request_id, wardrobe_item_id) VALUES
    ('tryon-0001', 'wi-0001'),
    ('tryon-0001', 'wi-0002'),
    ('tryon-0001', 'wi-0003');
GO