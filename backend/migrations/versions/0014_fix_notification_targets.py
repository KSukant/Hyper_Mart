"""fix_notification_targets

Revision ID: 0014_fix_notification_targets
Revises: 0013_phase7_notifications_jobs
Create Date: 2026-12-17 12:00:00.000000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0014_fix_notification_targets"
down_revision: str | Sequence[str] | None = "0013_phase7_notifications_jobs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE notifications n
        SET target_user = c.customer_code
        FROM customers c
        WHERE n.target_user = c.id::text
          AND n.target_role IS NULL
        """
    )
    op.execute(
        """
        UPDATE notification_outbox o
        SET recipient_id = c.customer_code,
            recipient_type = 'customer'
        FROM customers c
        WHERE o.recipient_id = c.id::text
          AND o.target_role IS NULL
        """
    )
    op.execute(
        """
        UPDATE notifications n
        SET target_user = s.employee_id
        FROM staff s
        WHERE n.target_user = s.id::text
        """
    )
    op.execute(
        """
        UPDATE notification_outbox o
        SET recipient_id = s.employee_id
        FROM staff s
        WHERE o.recipient_id = s.id::text
        """
    )


def downgrade() -> None:
    # Data repair migration; original UUID targets should not be restored.
    pass
