"""Re-key existing media for pinyin browsing and normalize Windows paths."""
from alembic import op
import sqlalchemy as sa

revision = "38b6c102d3ea"
down_revision = "b62d1c4058aa"


def _rekey(key):
    bind = op.get_bind()
    for table in ("generic_maps", "tokens", "audio", "models_3d", "books"):
        table_columns = {col["name"] for col in sa.inspect(bind).get_columns(table)}
        if "relative_path" in table_columns:
            bind.execute(sa.text(
                f"UPDATE {table} SET relative_path=replace(relative_path,:sep,'/') "
                "WHERE relative_path<>replace(relative_path,:sep,'/')"
            ), {"sep": "\\"})
        if "sort_name" not in table_columns:
            continue
        after = ""
        while True:
            rows = bind.execute(sa.text(
                f"SELECT id,filename,sort_name FROM {table} WHERE id>:after ORDER BY id LIMIT 2000"
            ), {"after": after}).fetchall()
            if not rows:
                break
            after = rows[-1][0]
            edits = [{"id": rid, "key": value} for rid, name, old in rows if (value := key(name)) != old]
            if edits:
                bind.execute(sa.text(f"UPDATE {table} SET sort_name=:key WHERE id=:id"), edits)


def upgrade():
    from backend.models.browse import media_key
    _rekey(media_key)


def downgrade():
    from backend.migrations._frozen.sort_keys import natural_key
    _rekey(natural_key)
