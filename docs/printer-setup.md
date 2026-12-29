# NGX TP900 Thermal Printer Setup (Windows 11 x64)

## Hardware Profile
- **Model:** NGX Technologies TP900 (3-inch / 80 mm direct thermal)
- **Connection:** USB (detected on this PC as Windows queue `XP-90` on port `USB004`)
- **Paper Width:** 80 mm (48 columns Font A)
- **Auto-Cutter:** Partial cut (`GS V 1` / `0x1D 0x56 0x01` after 5 trailing line feeds)

## Software Configuration
1. Open **YTP Cafe POS → Settings & Users**.
2. Under **Thermal Printer Configuration (NGX TP900)**:
   - Click **Detect Printers**.
   - Select **`XP-90`** (or your NGX TP900 Windows queue name).
   - Set **Interface Mode** to `Windows Spooler RAW (USB)`.
   - Set **Paper Width** to `80mm`.
   - Enable **Auto-cut**, **Auto-print KOT on order placement**, and **Auto-print Customer Receipt after payment**.
   - Click **Save Printer Settings**, then **Send Test Print**.

## Auto-Cutter Troubleshooting
If the printer prints cleanly but the auto-cutter occasionally skips:
1. Open **Windows Settings → Bluetooth & devices → Printers & scanners → XP-90 → Printing preferences**.
2. Check that the driver's cutter option is enabled (not set to *No Cut*).
3. Ensure the thermal paper roll sits flat and feeds straight into the cutter blade.
4. Keep the 5-line trailing feed enabled so the paper clears the tear bar before cutting.
