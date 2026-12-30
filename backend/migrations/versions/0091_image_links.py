"""Track library artwork behind covers."""
import sqlalchemy as sa
from alembic import op

revision = "42ddf9abde07"
down_revision = "42ddf9abde06"


def upgrade():
    if not sa.inspect(op.get_bind()).has_table("image_links"):
        op.create_table(
            "image_links",
            sa.Column("kind", sa.String(16), primary_key=True),
            sa.Column("target", sa.String(128), primary_key=True),
            sa.Column("source", sa.String(128), nullable=False, index=True),
            sa.Column("digest", sa.String(64), nullable=False),
        )


def downgrade():
    # SQLite can commit this DDL before the next migration refuses a longer downgrade.
    context = op.get_context()
    if context.opts.get("destination_rev") not in (down_revision, "-1"):
        previous = context.script.get_revision(down_revision)
        previous.module.check_private_records(op.get_bind())
    op.drop_table("image_links")
