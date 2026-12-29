# Backup & Recovery Guide

## Where Data Is Stored
- **Packaged Windows app:** `%APPDATA%\ytp-cafe-pos\data\ytp-cafe.db`
- **Automatic daily backups:** `%APPDATA%\ytp-cafe-pos\backups\` (runs once per day on startup, retaining 30 days by default)

## Manual USB Backup (Recommended Weekly)
1. Plug in your USB flash drive (e.g., `E:\`).
2. Open **Reports → Backup & Restore** (Owner/Admin only).
3. Enter `E:\CafeBackups` in the USB backup box and click **Backup to USB**.
4. Verify the backup using the **Verify** button next to the entry (checks SQLite `integrity_check` and required tables).

## Restoring Safely
1. Open **Reports → Backup & Restore**.
2. Select a verified backup row (or paste the full `.db` file path).
3. Click **Verify & Restore Database**.
4. The system **automatically creates a safety `pre_restore` snapshot** before restoring tables, then restores inside a single atomic SQLite transaction.
