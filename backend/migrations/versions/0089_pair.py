"""Explicit evidence of first use. Never infer non-use from a missing file."""

from alembic import op
import sqlalchemy as sa

revision = "42ddf9abde05"
down_revision = "42ddf9abde04"


def upgrade():
    db = op.get_bind()
    if not sa.inspect(db).has_table("host_pair"):
        op.create_table(
            "host_pair",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("token", sa.String(36), nullable=False),
            sa.Column("used", sa.Integer, nullable=False),
        )


def downgrade():
    db = op.get_bind()
    for name in (
        "host_state",
        "host_receipts",
        "host_origins",
        "host_imports",
        "deferred_uploads",
        "host_sources",
    ):
        if db.execute(sa.select(sa.literal(1)).select_from(sa.table(name)).limit(1)).first():
            raise RuntimeError("Retain private records")
    if db.execute(sa.text("select 1 from host_pair where used=1")).first():
        raise RuntimeError("Retain private records and library binding")
    op.drop_table("host_pair")
