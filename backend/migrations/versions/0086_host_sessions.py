"""Independent sessions, quick notes, late notes and tasks."""

from alembic import op
import sqlalchemy as sa

revision = "42ddf9abde02"
down_revision = "42ddf9abde01"


def upgrade():
    existing = sa.inspect(op.get_bind()).get_table_names()
    if "host_sessions" not in existing:
        op.create_table(
            "host_sessions",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "campaign_id",
                sa.String(36),
                sa.ForeignKey("host_state.campaign_id"),
                nullable=False,
            ),
            sa.Column("number", sa.Integer, nullable=False),
            sa.Column("opened_revision", sa.Integer, nullable=False),
            sa.Column("open_slot", sa.Integer),
            sa.Column("started", sa.DateTime, nullable=False),
            sa.Column("ended", sa.DateTime),
            sa.Column("place", sa.String(36)),
            sa.Column("summary", sa.String, nullable=False),
            sa.Column("plan", sa.String, nullable=False),
            sa.UniqueConstraint("campaign_id", "number"),
            sa.UniqueConstraint("campaign_id", "open_slot"),
            sa.CheckConstraint(
                "(ended IS NULL AND open_slot IS NOT NULL AND open_slot = 1) OR "
                "(ended IS NOT NULL AND open_slot IS NULL)"
            ),
        )
    if "host_records" not in existing:
        op.create_table(
            "host_records",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "session_id",
                sa.String(36),
                sa.ForeignKey("host_sessions.id"),
                nullable=False,
                index=True,
            ),
            sa.Column("kind", sa.String(12), nullable=False),
            sa.Column("body", sa.String, nullable=False),
            sa.Column("occurred", sa.DateTime, nullable=False),
            sa.Column("recorded", sa.DateTime, nullable=False),
            sa.Column("completed_in", sa.String(36), sa.ForeignKey("host_sessions.id")),
            sa.Column("completed", sa.DateTime),
        )


def downgrade():
    # Reject before the first DDL statement, including on nontransactional SQLite.
    db = op.get_bind()
    for name in ("host_records", "host_sessions", "host_state", "host_receipts"):
        if db.execute(sa.select(sa.literal(1)).select_from(sa.table(name)).limit(1)).first():
            raise RuntimeError(
                "Retain private records. Restore the complete pre-upgrade snapshot instead."
            )
    op.drop_table("host_records")
    op.drop_table("host_sessions")
