"""append-only ledgers: reject UPDATE/DELETE on money, stock, loyalty, event and audit tables

Revision ID: a1b2c3d4e5f6
Revises: d73d797918cc
Create Date: 2026-12-02
"""
from typing import Sequence, Union

from alembic import op

revision: str = "a1b2c3d4e5f6"
down_revision: Union[str, None] = "d73d797918cc"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

LEDGERS = ["loyalty_entries", "inventory_entries", "order_events", "task_events", "audit_logs", "price_changes",
           "payments", "invoice_lines", "invoice_adjustments"]


def upgrade() -> None:
    op.execute("""
    CREATE OR REPLACE FUNCTION restonex_append_only() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'table % is append-only (% blocked)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
    END;
    $$ LANGUAGE plpgsql;
    """)
    for t in LEDGERS:
        op.execute(f"CREATE TRIGGER trg_{t}_append_only BEFORE UPDATE OR DELETE ON {t} "
                   f"FOR EACH ROW EXECUTE FUNCTION restonex_append_only();")


def downgrade() -> None:
    for t in LEDGERS:
        op.execute(f"DROP TRIGGER IF EXISTS trg_{t}_append_only ON {t};")
    op.execute("DROP FUNCTION IF EXISTS restonex_append_only();")
