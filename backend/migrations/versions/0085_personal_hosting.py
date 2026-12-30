"""Personal hosting, independent of legacy notes and schedules."""

from uuid import uuid4

from alembic import op
import sqlalchemy as sa

revision = "42ddf9abde01"
down_revision = "38b6c102d3ea"


def upgrade():
    db = op.get_bind()
    existing = sa.inspect(db).get_table_names()
    if "host_generation" not in existing:
        op.create_table(
            "host_generation",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("generation", sa.String(36), nullable=False),
        )
    if not db.execute(sa.text("SELECT id FROM host_generation WHERE id=1")).first():
        db.execute(
            sa.text("INSERT INTO host_generation (id,generation) VALUES (1,:v)"),
            {"v": str(uuid4())},
        )
    if "host_state" not in existing:
        op.create_table(
            "host_state",
            sa.Column(
                "campaign_id", sa.String(36), sa.ForeignKey("campaigns.id"), primary_key=True
            ),
            sa.Column("owner", sa.String(36), index=True, nullable=False),
            sa.Column("revision", sa.Integer, nullable=False),
            sa.Column("place", sa.String(36)),
            sa.Column("focus", sa.String(36)),
        )
    if "host_receipts" not in existing:
        op.create_table(
            "host_receipts",
            sa.Column("actor", sa.String(36), primary_key=True),
            sa.Column("request_id", sa.String(36), primary_key=True),
            sa.Column(
                "campaign_id", sa.String(36), sa.ForeignKey("host_state.campaign_id"), index=True
            ),
            sa.Column("action", sa.String(24), nullable=False),
            sa.Column("fingerprint", sa.String(64)),
            sa.Column("result", sa.JSON),
            sa.Column("created", sa.DateTime),
        )


def downgrade():
    # Reject before the first DDL statement, including on nontransactional SQLite.
    db = op.get_bind()
    for name in ("host_receipts", "host_state"):
        if db.execute(sa.select(sa.literal(1)).select_from(sa.table(name)).limit(1)).first():
            raise RuntimeError(
                "Retain private records. Restore the complete pre-upgrade snapshot instead."
            )
    op.drop_table("host_receipts")
    op.drop_table("host_state")
    op.drop_table("host_generation")
