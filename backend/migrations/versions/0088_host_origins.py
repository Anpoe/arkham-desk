"""Independent resource history and post-commit file removal."""

from alembic import op
import sqlalchemy as sa

revision = "42ddf9abde04"
down_revision = "42ddf9abde03"


def upgrade():
    existing = sa.inspect(op.get_bind()).get_table_names()
    if "host_imports" not in existing:
        op.create_table(
            "host_imports",
            sa.Column("owner", sa.String(36), primary_key=True),
            sa.Column("request_id", sa.String(36), primary_key=True),
            *[
                sa.Column(key, sa.String(), nullable=False)
                for key in ("generation", "digest", "filename")
            ],
        )
    if "host_origins" not in existing:
        op.create_table(
            "host_origins",
            sa.Column(
                "campaign_id",
                sa.String(36),
                sa.ForeignKey("campaigns.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            sa.Column("kind", sa.String(16), primary_key=True),
            sa.Column("source_id", sa.String(128), primary_key=True),
            sa.Column("digest", sa.String(64)),
            sa.Column("page", sa.Integer),
            sa.Column("active", sa.Boolean, nullable=False),
        )
    if "deferred_uploads" not in existing:
        op.create_table(
            "deferred_uploads",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("owner", sa.String(36), nullable=False),
            sa.Column("relative", sa.String(), nullable=False),
            sa.Column("identity", sa.String(), nullable=False),
            sa.Column("source_id", sa.String()),
            sa.Column("state", sa.String(), nullable=False),
        )


def downgrade():
    for table in (
        "host_imports",
        "host_origins",
        "deferred_uploads",
        "host_appearances",
        "host_objects",
        "host_sources",
        "host_state",
        "host_receipts",
    ):
        if op.get_bind().execute(sa.text(f"SELECT 1 FROM {table} LIMIT 1")).first():
            raise RuntimeError("Retain private records, history and pending cleanup")
    op.drop_table("host_imports")
    op.drop_table("deferred_uploads")
    op.drop_table("host_origins")
