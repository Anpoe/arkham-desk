"""Additional campaign memberships for character sheets."""
from alembic import op
import sqlalchemy as sa

revision = "b62d1c4058aa"
down_revision = "8f3b1e6c2d95"


def upgrade():
    if sa.inspect(op.get_bind()).has_table("character_extra_campaigns"):
        return
    op.create_table(
        "character_extra_campaigns",
        sa.Column("character_id", sa.String(36), sa.ForeignKey("characters.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("campaign_id", sa.String(36), sa.ForeignKey("campaigns.id", ondelete="CASCADE"), primary_key=True, index=True),
    )


def downgrade():
    op.drop_table("character_extra_campaigns")
