import net from 'node:net';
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

export class TcpEscPosDriver implements IPrinterDriver {
  constructor(
    private readonly config: {
      ip: string | null;
      port: number;
      cafeName: string;
      paperWidthMm: number;
      autoCut: boolean;
    }
  ) {}

  async detectPrinters(): Promise<string[]> {
    return this.config.ip ? [`${this.config.ip}:${this.config.port}`] : [];
  }

  async getStatus(): Promise<PrinterStatus> {
    if (!this.config.ip) {
      return {
        connected: false,
        printerName: null,
        interfaceMode: 'tcp_escpos',
        statusText: 'No LAN printer IP configured',
      };
    }

    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(2000);
      socket.once('connect', () => {
        socket.destroy();
        resolve({
          connected: true,
          printerName: `${this.config.ip}:${this.config.port}`,
          interfaceMode: 'tcp_escpos',
          statusText: `Connected to ${this.config.ip}:${this.config.port}`,
        });
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve({
          connected: false,
          printerName: `${this.config.ip}:${this.config.port}`,
          interfaceMode: 'tcp_escpos',
          statusText: 'LAN connection timed out',
        });
      });
      socket.once('error', (err) => {
        socket.destroy();
        resolve({
          connected: false,
          printerName: `${this.config.ip}:${this.config.port}`,
          interfaceMode: 'tcp_escpos',
          statusText: err.message,
        });
      });
      socket.connect(this.config.port, this.config.ip!);
    });
  }

  private sendRawBuffer(buffer: Buffer): Promise<PrintResult> {
    if (!this.config.ip) {
      return Promise.resolve({
        success: false,
        bytesWritten: 0,
        error: 'No LAN printer IP configured',
      });
    }

    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(5000);
      socket.once('connect', () => {
        socket.write(buffer, (err) => {
          socket.end();
          if (err) {
            resolve({ success: false, bytesWritten: 0, error: err.message });
          } else {
            resolve({ success: true, bytesWritten: buffer.length });
          }
        });
      });
      socket.once('error', (err) => {
        socket.destroy();
        resolve({ success: false, bytesWritten: 0, error: err.message });
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve({
          success: false,
          bytesWritten: 0,
          error: 'TCP printer write timed out',
        });
      });
      socket.connect(this.config.port, this.config.ip!);
    });
  }

  printTestPage(): Promise<PrintResult> {
    return this.sendRawBuffer(
      buildTestPrintBuffer({
        cafeName: this.config.cafeName,
        printerName: `${this.config.ip ?? 'LAN'}:${this.config.port}`,
        paperWidthMm: this.config.paperWidthMm,
        autoCut: this.config.autoCut,
      })
    );
  }

  printKot(payload: KotPrintPayload): Promise<PrintResult> {
    return this.sendRawBuffer(
      buildKotBuffer(payload, this.config.paperWidthMm, this.config.autoCut)
    );
  }

  printCustomerReceipt(payload: CustomerReceiptPayload): Promise<PrintResult> {
    return this.sendRawBuffer(
      buildCustomerReceiptBuffer(
        payload,
        this.config.paperWidthMm,
        this.config.autoCut
      )
    );
  }
}
