import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildCustomerReceiptBuffer,
  buildKotBuffer,
  buildTestPrintBuffer,
} from './escposFormatter';
import type {
  CustomerReceiptPayload,
  IPrinterDriver,
  KotPrintPayload,
  PrintResult,
  PrinterStatus,
} from './printerInterface';

const execFileAsync = promisify(execFile);

interface WindowsPrinterInfo {
  Name: string;
  DriverName: string;
  PortName: string;
  PrinterStatus: number | string;
  WorkOffline: boolean;
}

const RAW_SPOOLER_PS = `
param([string]$PrinterName, [string]$BinPath)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }

  [DllImport("winspool.Drv", EntryPoint="OpenPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

  public static int SendBytes(string printerName, byte[] bytes) {
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    try {
      DOCINFOA di = new DOCINFOA();
      di.pDocName = "YTP Cafe POS";
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, di)) {
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      }
      try {
        if (!StartPagePrinter(hPrinter)) {
          throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        }
        try {
          IntPtr pUnmanaged = Marshal.AllocCoTaskMem(bytes.Length);
          try {
            Marshal.Copy(bytes, 0, pUnmanaged, bytes.Length);
            int written = 0;
            if (!WritePrinter(hPrinter, pUnmanaged, bytes.Length, out written)) {
              throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            }
            return written;
          } finally {
            Marshal.FreeCoTaskMem(pUnmanaged);
          }
        } finally {
          EndPagePrinter(hPrinter);
        }
      } finally {
        EndDocPrinter(hPrinter);
      }
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
"@
$bytes = [System.IO.File]::ReadAllBytes($BinPath)
$written = [RawPrinterHelper]::SendBytes($PrinterName, $bytes)
Write-Output $written
`;

export class WindowsSpoolerDriver implements IPrinterDriver {
  constructor(
    private readonly config: {
      printerName: string | null;
      cafeName: string;
      paperWidthMm: number;
      autoCut: boolean;
    }
  ) {}

  private async queryWindowsPrinters(): Promise<WindowsPrinterInfo[]> {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-Printer | Select-Object Name, DriverName, PortName, PrinterStatus, WorkOffline | ConvertTo-Json -Compress',
      ],
      { timeout: 8000 }
    );

    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed) as
      | WindowsPrinterInfo
      | WindowsPrinterInfo[];
    return Array.isArray(parsed) ? parsed : [parsed];
  }

  async detectPrinters(): Promise<string[]> {
    try {
      const printers = await this.queryWindowsPrinters();
      return printers.map((p) => p.Name);
    } catch {
      return [];
    }
  }

  async getStatus(): Promise<PrinterStatus> {
    if (!this.config.printerName) {
      return {
        connected: false,
        printerName: null,
        interfaceMode: 'windows_spooler',
        statusText: 'No printer selected in Settings',
      };
    }

    try {
      const printers = await this.queryWindowsPrinters();
      const match = printers.find(
        (p) => p.Name.toLowerCase() === this.config.printerName!.toLowerCase()
      );
      if (!match) {
        return {
          connected: false,
          printerName: this.config.printerName,
          interfaceMode: 'windows_spooler',
          statusText: 'Printer queue not found in Windows',
        };
      }

      const statusNormal =
        match.PrinterStatus === 0 ||
        String(match.PrinterStatus).toLowerCase() === 'normal';
      const connected = !match.WorkOffline && statusNormal;

      return {
        connected,
        printerName: match.Name,
        interfaceMode: 'windows_spooler',
        statusText: connected
          ? `Ready (${match.PortName})`
          : `Status: ${match.PrinterStatus}${match.WorkOffline ? ' (Offline)' : ''}`,
      };
    } catch (err) {
      return {
        connected: false,
        printerName: this.config.printerName,
        interfaceMode: 'windows_spooler',
        statusText:
          err instanceof Error ? err.message : 'Unable to query Windows spooler',
      };
    }
  }

  private async sendRawBuffer(buffer: Buffer): Promise<PrintResult> {
    if (!this.config.printerName) {
      return {
        success: false,
        bytesWritten: 0,
        error: 'No Windows printer configured',
      };
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-print-'));
    const binPath = path.join(tempDir, 'job.bin');
    const psPath = path.join(tempDir, 'spool.ps1');

    try {
      fs.writeFileSync(binPath, buffer);
      fs.writeFileSync(psPath, RAW_SPOOLER_PS, 'utf8');

      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          psPath,
          '-PrinterName',
          this.config.printerName,
          '-BinPath',
          binPath,
        ],
        { timeout: 15000 }
      );

      const bytesWritten = Number.parseInt(stdout.trim(), 10) || buffer.length;
      return { success: true, bytesWritten };
    } catch (err) {
      return {
        success: false,
        bytesWritten: 0,
        error: err instanceof Error ? err.message : 'Windows Spooler print failed',
      };
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  async printTestPage(): Promise<PrintResult> {
    const buffer = buildTestPrintBuffer({
      cafeName: this.config.cafeName,
      printerName: this.config.printerName ?? 'Unassigned',
      paperWidthMm: this.config.paperWidthMm,
      autoCut: this.config.autoCut,
    });
    return this.sendRawBuffer(buffer);
  }

  async printKot(payload: KotPrintPayload): Promise<PrintResult> {
    const buffer = buildKotBuffer(
      payload,
      this.config.paperWidthMm,
      this.config.autoCut
    );
    return this.sendRawBuffer(buffer);
  }

  async printCustomerReceipt(
    payload: CustomerReceiptPayload
  ): Promise<PrintResult> {
    const buffer = buildCustomerReceiptBuffer(
      payload,
      this.config.paperWidthMm,
      this.config.autoCut
    );
    return this.sendRawBuffer(buffer);
  }
}
