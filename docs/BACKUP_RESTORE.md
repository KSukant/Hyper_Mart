# HyperMart Database Backup & Restore

Backups are written to `backups/` (git-ignored) using `pg_dump` against the running PostgreSQL container (`hypermart-postgres`).

## Create a Backup

```powershell
npm.cmd run db:backup -- hypermart
```

This creates `backups/hypermart_YYYYMMDD_HHMMSS.sql`.

## Restore a Backup

Restore into a target database (never overwrites `hypermart` unless `--force` is passed):

```powershell
npm.cmd run db:restore -- backups/hypermart_20261220_120000.sql hypermart_restore_check
```

To intentionally overwrite `hypermart`:

```powershell
npm.cmd run db:restore -- backups/hypermart_20261220_120000.sql hypermart --force
```

## Verify Restore Integrity

Compare row counts on key tables (`products`, `skus`, `staff`, `customers`, `orders`) between source and restored databases using `psql`.
