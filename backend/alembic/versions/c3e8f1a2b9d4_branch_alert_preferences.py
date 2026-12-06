"""branch alert preferences (waiter / cleaning / billing / kitchen notifications)

Revision ID: c3e8f1a2b9d4
Revises: b7d1e2f3a4c5
Create Date: 2026-12-06 22:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c3e8f1a2b9d4'
down_revision: Union[str, None] = 'b7d1e2f3a4c5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

COLS = ("alert_waiter", "alert_cleaning", "alert_billing", "alert_kitchen")


def upgrade() -> None:
    # additive, defaults ON: existing restaurants keep getting every alert
    for c in COLS:
        op.add_column('branches', sa.Column(c, sa.Boolean(), server_default=sa.text('true'), nullable=False))


def downgrade() -> None:
    for c in reversed(COLS):
        op.drop_column('branches', c)
