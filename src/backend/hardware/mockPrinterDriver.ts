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

export class MockPrinterDriver implements IPrinterDriver {
  public readonly jobs: Array<{
    type: 'test' | 'kot' | 'receipt';
    bytes: Buffer;
  }> = [];

  constructor(
    private readonly config: {
      cafeName: string;
      paperWidthMm: number;
      autoCut: boolean;
    }
  ) {}

  async detectPrinters(): Promise<string[]> {
    return ['Mock Thermal Printer 80mm'];
  }

  async getStatus(): Promise<PrinterStatus> {
    return {
      connected: true,
      printerName: 'Mock Thermal Printer 80mm',
      interfaceMode: 'mock',
      statusText: 'Mock Printer Ready (Testing Mode)',
    };
  }

  async printTestPage(): Promise<PrintResult> {
    const bytes = buildTestPrintBuffer({
      cafeName: this.config.cafeName,
      printerName: 'Mock Thermal Printer 80mm',
      paperWidthMm: this.config.paperWidthMm,
      autoCut: this.config.autoCut,
    });
    this.jobs.push({ type: 'test', bytes });
    return { success: true, bytesWritten: bytes.length };
  }

  async printKot(payload: KotPrintPayload): Promise<PrintResult> {
    const bytes = buildKotBuffer(
      payload,
      this.config.paperWidthMm,
      this.config.autoCut
    );
    this.jobs.push({ type: 'kot', bytes });
    return { success: true, bytesWritten: bytes.length };
  }

  async printCustomerReceipt(
    payload: CustomerReceiptPayload
  ): Promise<PrintResult> {
    const bytes = buildCustomerReceiptBuffer(
      payload,
      this.config.paperWidthMm,
      this.config.autoCut
    );
    this.jobs.push({ type: 'receipt', bytes });
    return { success: true, bytesWritten: bytes.length };
  }
}
