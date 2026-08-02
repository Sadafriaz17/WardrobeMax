import uuid
from sqlalchemy import Column, String, Text, ForeignKey, DateTime, Enum, BigInteger, func
from sqlalchemy.dialects.mysql import LONGTEXT
from sqlalchemy.orm import relationship
from app.database import Base

def generate_uuid():
    return str(uuid.uuid4())

# NOTE on timestamps: these use SQLAlchemy's generic DateTime type with
# server_default/onupdate=func.now() (evaluated by SQLAlchemy, portable
# across MySQL and SQL Server) rather than a raw dialect-specific TIMESTAMP
# column or "ON UPDATE CURRENT_TIMESTAMP" SQL text. That MySQL-only syntax
# does not exist in T-SQL, and — more importantly — SQLAlchemy's TIMESTAMP
# type means something completely different on SQL Server (a synonym for
# ROWVERSION, an auto-generated binary value, not a date/time at all), so
# using it there would have silently produced garbage timestamp columns.

class User(Base):
    __tablename__ = "users"

    user_id = Column(String(64), primary_key=True)
    username = Column(String(100), nullable=True)
    email = Column(String(255), unique=True, nullable=True)
    password_hash = Column(String(255), nullable=True)
    # Styling signal for the AI stylist (e.g. dress vs. shirt+jeans) -- not
    # a legal/identity field, just a preference knob. Optional: the stylist
    # also considers wardrobe contents and the occasion text itself, so this
    # is one input among a few, not an override.
    style_preference = Column(
        Enum("feminine", "masculine", "no_preference", name="style_preference_enum"),
        nullable=False,
        default="no_preference",
    )
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    # Relationships
    wardrobe_items = relationship("WardrobeItem", back_populates="user", cascade="all, delete-orphan")
    outfits = relationship("Outfit", back_populates="user", cascade="all, delete-orphan")


class WardrobeItem(Base):
    __tablename__ = "wardrobe_items"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(64), ForeignKey("users.user_id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, default="test_user_1")
    image_url = Column(String(500), nullable=False)
    type = Column(String(50), nullable=False)
    color = Column(String(50), nullable=False)
    formality = Column(Enum('casual', 'semi-formal', 'formal', name="formality_enum"), nullable=False)
    season = Column(Enum('summer', 'winter', 'all-season', name="season_enum"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="wardrobe_items")


class Outfit(Base):
    __tablename__ = "outfits"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(64), ForeignKey("users.user_id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, default="test_user_1")
    name = Column(String(150), nullable=False)
    occasion = Column(String(100), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    # Relationships
    user = relationship("User", back_populates="outfits")
    items = relationship("OutfitItem", back_populates="outfit", cascade="all, delete-orphan")


class OutfitItem(Base):
    __tablename__ = "outfit_items"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    outfit_id = Column(String(36), ForeignKey("outfits.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False)
    # NOTE: NO ACTION (not CASCADE) — see main.py delete_wardrobe_item, which
    # deletes these rows explicitly before deleting a wardrobe item. This is
    # required on SQL Server: users -> wardrobe_items -> outfit_items and
    # users -> outfits -> outfit_items would otherwise be two cascade paths
    # to the same table, which SQL Server rejects at table-creation time
    # ("may cause cycles or multiple cascade paths", error 1785). Explicit
    # app-level cleanup works identically on MySQL too.
    wardrobe_item_id = Column(String(36), ForeignKey("wardrobe_items.id"), nullable=False)
    role = Column(Enum('top', 'bottom', 'outerwear', 'shoes', 'accessory', name="outfit_role_enum"), nullable=False)

    # Relationships
    outfit = relationship("Outfit", back_populates="items")


class ChatSession(Base):
    __tablename__ = "chat_sessions"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(64), ForeignKey("users.user_id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, default="test_user_1")
    started_at = Column(DateTime, server_default=func.now())
    ended_at = Column(DateTime, nullable=True)

    # Relationships
    messages = relationship("ChatMessage", back_populates="session", cascade="all, delete-orphan")


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    session_id = Column(String(36), ForeignKey("chat_sessions.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False)
    sender = Column(Enum('user', 'assistant', name="sender_enum"), nullable=False)
    message = Column(Text, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    # Relationships
    session = relationship("ChatSession", back_populates="messages")


class StylistRecommendation(Base):
    __tablename__ = "stylist_recommendations"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    # NOTE: NO ACTION (not SET NULL) — see comment on OutfitItem.wardrobe_item_id
    # above. users -> chat_sessions -> stylist_recommendations (SET NULL) and
    # users -> stylist_recommendations (CASCADE) would be two cascade paths
    # to the same table. Deleting a chat_session with recommendations
    # attached isn't something the app currently does; if you add that
    # later, null out session_id explicitly first.
    session_id = Column(String(36), ForeignKey("chat_sessions.id"), nullable=True)
    user_id = Column(String(64), ForeignKey("users.user_id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, default="test_user_1")
    reasoning = Column(Text, nullable=False)
    created_at = Column(DateTime, server_default=func.now())


class RecommendationItem(Base):
    __tablename__ = "recommendation_items"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    recommendation_id = Column(String(36), ForeignKey("stylist_recommendations.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False)
    # NO ACTION — same multiple-cascade-path reason as OutfitItem above.
    wardrobe_item_id = Column(String(36), ForeignKey("wardrobe_items.id"), nullable=False)


class TryonRequest(Base):
    __tablename__ = "tryon_requests"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(64), ForeignKey("users.user_id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False, default="test_user_1")
    person_image_url = Column(String(500), nullable=False)
    status = Column(Enum('pending', 'processing', 'completed', 'failed', name="tryon_status_enum"), nullable=False, default="pending")
    # LONGTEXT, not String(500): the ml/tryon Stage A/B implementations
    # currently return result_image_url as a base64 data: URI, not a short
    # hosted URL -- see /ml/tryon/README.md "Contract note". Plain TEXT
    # (64KB cap) was tried first and wasn't enough -- Stage B's PNG output
    # alone runs ~1MB+ base64-encoded. Flagged for backend sign-off; revert
    # to a shorter VARCHAR if/when the contract moves to real hosted URLs.
    result_image_url = Column(LONGTEXT, nullable=True)
    error_message = Column(String(500), nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    completed_at = Column(DateTime, nullable=True)


class TryonRequestItem(Base):
    __tablename__ = "tryon_request_items"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    tryon_request_id = Column(String(36), ForeignKey("tryon_requests.id", ondelete="CASCADE", onupdate="CASCADE"), nullable=False)
    # NO ACTION — same multiple-cascade-path reason as OutfitItem above.
    wardrobe_item_id = Column(String(36), ForeignKey("wardrobe_items.id"), nullable=False)