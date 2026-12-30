"""Private references for checking a restored campaign. No preparation editor."""

from alembic import op
import sqlalchemy as sa

revision = "42ddf9abde03"
down_revision = "42ddf9abde02"


def upgrade():
    existing = sa.inspect(op.get_bind()).get_table_names()

    def campaign():
        return sa.Column(
            "campaign_id", sa.String(36), sa.ForeignKey("host_state.campaign_id"), primary_key=True
        )

    def version():
        return sa.Column("revision", sa.Integer, nullable=False)

    def endpoint(name):
        return sa.ForeignKeyConstraint(
            ["campaign_id", name], ["host_objects.campaign_id", "host_objects.id"]
        )

    if "host_sources" not in existing:
        op.create_table(
            "host_sources",
            campaign(),
            sa.Column("module_id", sa.String(128), primary_key=True),
            version(),
            sa.Column("digest", sa.String(64), nullable=False),
        )
    if "host_objects" not in existing:
        op.create_table(
            "host_objects",
            campaign(),
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("kind", sa.String(12), nullable=False),
            sa.Column("label", sa.String, nullable=False),
            sa.Column("parent", sa.String(36)),
            version(),
            endpoint("parent"),
            sa.CheckConstraint("kind in ('place','scene','person')"),
        )
    if "host_appearances" not in existing:
        op.create_table(
            "host_appearances",
            sa.Column("campaign_id", sa.String(36), primary_key=True),
            sa.Column("scene", sa.String(36), primary_key=True),
            sa.Column("person", sa.String(36), primary_key=True),
            sa.Column("purpose", sa.String, nullable=False),
            version(),
            endpoint("scene"),
            endpoint("person"),
        )


def downgrade():
    # Reject before the first DDL statement, including on nontransactional SQLite.
    db = op.get_bind()
    for name in ("host_appearances", "host_objects", "host_sources", "host_state", "host_receipts"):
        if db.execute(sa.select(sa.literal(1)).select_from(sa.table(name)).limit(1)).first():
            raise RuntimeError(
                "Retain private records. Restore the complete pre-upgrade snapshot instead."
            )
    op.drop_table("host_appearances")
    op.drop_table("host_objects")
    op.drop_table("host_sources")
