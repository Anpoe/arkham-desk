"""Private campaign notes, source identities and meeting snapshots."""

from alembic import op
import sqlalchemy as sa

revision = "42ddf9abde06"
down_revision = "42ddf9abde05"


def link(key):
    return sa.ForeignKeyConstraint(
        ["campaign_id", key], ["host_objects.campaign_id", "host_objects.id"]
    )


def upgrade():
    tables = sa.inspect(op.get_bind()).get_table_names()
    if "host_preparation_notes" not in tables:
        op.create_table(
            "host_preparation_notes",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "campaign_id",
                sa.String(36),
                sa.ForeignKey("host_state.campaign_id"),
                nullable=False,
                index=True,
            ),
            sa.Column("target", sa.String(36)),
            sa.Column("body", sa.String(), nullable=False),
            link("target"),
        )
    if "host_details" not in tables:
        op.create_table(
            "host_details",
            sa.Column("campaign_id", sa.String(36), primary_key=True),
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("module_id", sa.String(128)),
            sa.Column("entry_id", sa.String(128)),
            sa.Column("digest", sa.String(64)),
            sa.Column("override", sa.String()),
            sa.Column("baseline", sa.String()),
            link("id"),
            sa.UniqueConstraint("campaign_id", "module_id", "entry_id"),
        )
    if "host_meetings" not in tables:
        op.create_table(
            "host_meetings",
            sa.Column("campaign_id", sa.String(36), primary_key=True),
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("recorded", sa.DateTime(), nullable=False),
            sa.Column("person", sa.String(36), nullable=False),
            sa.Column(
                "session_id", sa.String(36), sa.ForeignKey("host_sessions.id"), nullable=False
            ),
            sa.Column("place", sa.String(36), nullable=False),
            sa.Column("label", sa.String(), nullable=False),
            sa.Column("attitude", sa.String(), nullable=False),
            link("person"),
            link("place"),
        )


def check_private_records(db):
    for name in (
        "host_preparation_notes",
        "host_details",
        "host_meetings",
        "host_state",
        "host_receipts",
        "host_origins",
        "host_imports",
        "deferred_uploads",
        "host_sources",
    ):
        if db.execute(sa.select(sa.literal(1)).select_from(sa.table(name)).limit(1)).first():
            raise RuntimeError("Retain private records and preparation data")
    if db.execute(sa.text("select 1 from host_pair where used=1")).first():
        raise RuntimeError("Retain private records and library binding")


def downgrade():
    check_private_records(op.get_bind())
    for name in ("host_meetings", "host_details", "host_preparation_notes"):
        op.drop_table(name)
