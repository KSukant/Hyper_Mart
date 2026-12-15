"""0004_append_only_and_app_role

Revision ID: 0004_append_only_and_app_role
Revises: 0003_code_generators
Create Date: 2026-12-15
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0004_append_only_and_app_role"
down_revision: str | Sequence[str] | None = "0003_code_generators"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_APPEND_ONLY_TABLES = (
    "audit_log",
    "stock_movements",
    "order_status_history",
    "wallet_ledger",
)


def upgrade() -> None:
    op.execute(
        """
        CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
        RETURNS trigger
        LANGUAGE plpgsql
        AS $$
        BEGIN
            RAISE EXCEPTION 'Table % is append-only; % operations are forbidden',
                TG_TABLE_NAME, TG_OP
                USING ERRCODE = '42501';
        END;
        $$;
        """
    )

    for tbl in _APPEND_ONLY_TABLES:
        op.execute(
            f"""
            CREATE TRIGGER trg_{tbl}_append_only
            BEFORE UPDATE OR DELETE ON {tbl}
            FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
            """
        )

    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                CREATE ROLE hypermart_app LOGIN PASSWORD 'hypermart_app_dev_password';
            END IF;
        END
        $$;
        """
    )
    op.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC;")
    op.execute("GRANT USAGE ON SCHEMA public TO hypermart_app;")
    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hypermart_app;"
    )
    op.execute(
        "REVOKE UPDATE, DELETE ON audit_log, stock_movements, order_status_history, wallet_ledger "
        "FROM hypermart_app;"
    )
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hypermart_app;")
    op.execute(
        "GRANT EXECUTE ON FUNCTION next_daily_order_code(date), next_business_code(text, integer) "
        "TO hypermart_app;"
    )


def downgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
                REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM hypermart_app;
                REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM hypermart_app;
                REVOKE USAGE ON SCHEMA public FROM hypermart_app;
            END IF;
        END
        $$;
        """
    )
    for tbl in _APPEND_ONLY_TABLES:
        op.execute(f"DROP TRIGGER IF EXISTS trg_{tbl}_append_only ON {tbl};")
    op.execute("DROP FUNCTION IF EXISTS prevent_append_only_mutation();")
