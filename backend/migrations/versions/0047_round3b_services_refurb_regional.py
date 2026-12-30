"""Round 3B Part 2: Refurbished units, regional tags, maker extensions, search synonyms.

Revision ID: 0047_round3b_services
Revises: 0046_round3b_warehouse_readiness
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0047_round3b_services"
down_revision = "0046_round3b_warehouse_readiness"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "refurb_units",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("unit_code", sa.String(32), nullable=False, unique=True),
        sa.Column(
            "product_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("products.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "sku_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("skus.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("serial_number", sa.String(64), nullable=False, unique=True),
        sa.Column("imei", sa.String(32), nullable=True),
        sa.Column("source_type", sa.String(24), nullable=False, server_default="exchange"),
        sa.Column("source_order_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("source_exchange_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("grade", sa.String(4), nullable=False, server_default="A"),
        sa.Column("grade_notes", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "inspection_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "inspection_passed", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column("inspected_by", sa.String(64), nullable=True),
        sa.Column("inspected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("price_paise", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(24), nullable=False, server_default="intake"),
        sa.Column("warranty_months", sa.Integer(), nullable=False, server_default="4"),
        sa.Column("warranty_record_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("order_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("sold_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("grade IN ('A', 'B', 'C')", name="refurb_grade_ck"),
        sa.CheckConstraint(
            "source_type IN ('exchange', 'return', 'open_box')", name="refurb_src_ck"
        ),
        sa.CheckConstraint(
            "status IN ('intake', 'inspecting', 'ready', 'reserved', 'sold', 'scrapped')",
            name="refurb_status_ck",
        ),
        sa.CheckConstraint("price_paise >= 0", name="refurb_price_nonneg"),
    )
    op.create_index("ix_refurb_units_status_grade", "refurb_units", ["status", "grade"])

    op.create_table(
        "regional_tags",
        sa.Column("code", sa.String(32), primary_key=True),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column("region", sa.String(80), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
    )

    op.create_table(
        "search_synonyms",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("term", sa.String(80), nullable=False, unique=True),
        sa.Column(
            "synonyms",
            postgresql.ARRAY(sa.String(80)),
            nullable=False,
            server_default=sa.text("'{}'::varchar[]"),
        ),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )

    # Makers extensions
    op.add_column("makers", sa.Column("slug", sa.String(80), nullable=True))
    op.add_column(
        "makers", sa.Column("city", sa.String(80), nullable=False, server_default="Coimbatore")
    )
    op.add_column(
        "makers",
        sa.Column("kitchen_type", sa.String(40), nullable=False, server_default="home_kitchen"),
    )
    op.add_column(
        "makers",
        sa.Column("verified", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column("makers", sa.Column("fssai_no", sa.String(32), nullable=True))
    op.execute("UPDATE makers SET slug = lower(code) WHERE slug IS NULL")
    op.alter_column("makers", "slug", nullable=False)
    op.create_unique_constraint("uq_makers_slug", "makers", ["slug"])

    # Products extensions
    op.add_column("products", sa.Column("regional_tag", sa.String(32), nullable=True))
    op.add_column(
        "products",
        sa.Column("is_homemade", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.create_index("ix_products_regional", "products", ["regional_tag", "is_homemade"])

    # Seed regional tags
    tags = [
        (
            "kongu",
            "Kongu Special",
            "Coimbatore & Kongu Nadu",
            "Traditional Kongu recipes from home kitchens",
            1,
        ),
        (
            "chettinad",
            "Chettinad",
            "Karaikudi & Chettinad",
            "Authentic roasted spice blends & snacks",
            2,
        ),
        (
            "nilgiri",
            "Nilgiri Hills",
            "Nilgiris",
            "Mountain-grown teas, honey & cold-pressed oils",
            3,
        ),
        ("madurai", "Madurai Heritage", "Madurai", "Classic festive sweets and savouries", 4),
        (
            "homemade",
            "Home-made",
            "Coimbatore",
            "Small-batch foods prepared by verified local makers",
            5,
        ),
    ]
    for code, label, region, desc, so in tags:
        op.execute(
            sa.text(
                "INSERT INTO regional_tags (code, label, region, description, active, sort_order) "
                "VALUES (:c, :l, :r, :d, true, :so) ON CONFLICT (code) DO NOTHING"
            ).bindparams(c=code, l=label, r=region, d=desc, so=so)
        )

    # Seed search synonyms
    syns = [
        ("murukku", ["chakli", "savory", "snack", "kongu"]),
        ("fridge", ["refrigerator", "cooling"]),
        ("ac", ["air conditioner", "split ac"]),
        ("tv", ["television", "smart tv"]),
        ("refurb", ["refurbished", "renewed", "pre-owned"]),
        ("homemade", ["home-made", "artisan", "regional", "maker"]),
    ]
    for term, syn_list in syns:
        op.execute(
            sa.text(
                "INSERT INTO search_synonyms (term, synonyms, active) "
                "VALUES (:t, :s, true) ON CONFLICT (term) DO NOTHING"
            ).bindparams(t=term, s=syn_list)
        )

    # Seed settings
    for k, vt, v in [
        ("refurb.defaultWarrantyMonths", "int", 4),
        ("refurb.gradeDiscountsPct", "json", {"A": 15, "B": 25, "C": 35}),
    ]:
        op.execute(
            sa.text(
                "INSERT INTO settings (key, value_type, value_json, updated_by) "
                "VALUES (:k, :vt, CAST(:v AS jsonb), 'migration') ON CONFLICT (key) DO NOTHING"
            ).bindparams(k=k, vt=vt, v=json.dumps(v))
        )

    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hypermart_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON refurb_units TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON regional_tags TO hypermart_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON search_synonyms TO hypermart_app;
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.drop_index("ix_products_regional", table_name="products")
    op.drop_column("products", "is_homemade")
    op.drop_column("products", "regional_tag")
    op.drop_constraint("uq_makers_slug", "makers", type_="unique")
    op.drop_column("makers", "fssai_no")
    op.drop_column("makers", "verified")
    op.drop_column("makers", "kitchen_type")
    op.drop_column("makers", "city")
    op.drop_column("makers", "slug")
    op.drop_table("search_synonyms")
    op.drop_table("regional_tags")
    op.drop_table("refurb_units")
