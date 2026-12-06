"""menu item discounts

Revision ID: b7d1e2f3a4c5
Revises: 79c95ac77f9c
Create Date: 2026-12-06 18:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'b7d1e2f3a4c5'
down_revision: Union[str, None] = '79c95ac77f9c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # additive and nullable: existing rows mean "no discount"
    op.add_column('menu_items', sa.Column('discount_kind', sa.String(length=8), nullable=True))
    op.add_column('menu_items', sa.Column('discount_value', sa.BigInteger(), nullable=True))
    op.add_column('menu_items', sa.Column('discount_starts_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('menu_items', sa.Column('discount_ends_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('menu_items', 'discount_ends_at')
    op.drop_column('menu_items', 'discount_starts_at')
    op.drop_column('menu_items', 'discount_value')
    op.drop_column('menu_items', 'discount_kind')
