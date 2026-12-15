"""0003_code_generators

Revision ID: 0003_code_generators
Revises: 0002_all_tables
Create Date: 2026-12-15
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0003_code_generators"
down_revision: str | Sequence[str] | None = "0002_all_tables"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE OR REPLACE FUNCTION next_daily_order_code(
            target_date date DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        ) RETURNS text
        LANGUAGE plpgsql
        SECURITY DEFINER
        AS $$
        DECLARE
            day_tag text := to_char(target_date, 'YYMMDD');
            ckey text := 'HM-' || day_tag;
            seq_num integer;
        BEGIN
            INSERT INTO id_sequences (counter_key, last_seq)
            VALUES (ckey, 1)
            ON CONFLICT (counter_key) DO UPDATE
                SET last_seq = id_sequences.last_seq + 1,
                    updated_at = NOW()
            RETURNING last_seq INTO seq_num;
            RETURN ckey || '-' || lpad(seq_num::text, 4, '0');
        END;
        $$;
        """
    )

    op.execute(
        """
        CREATE OR REPLACE FUNCTION next_business_code(
            prefix text,
            pad_len integer DEFAULT 4
        ) RETURNS text
        LANGUAGE plpgsql
        SECURITY DEFINER
        AS $$
        DECLARE
            seq_num integer;
        BEGIN
            INSERT INTO id_sequences (counter_key, last_seq)
            VALUES (prefix, 1)
            ON CONFLICT (counter_key) DO UPDATE
                SET last_seq = id_sequences.last_seq + 1,
                    updated_at = NOW()
            RETURNING last_seq INTO seq_num;
            RETURN prefix || '-' || lpad(seq_num::text, pad_len, '0');
        END;
        $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS next_business_code(text, integer);")
    op.execute("DROP FUNCTION IF EXISTS next_daily_order_code(date);")
