export interface PrinterStatus {
  connected: boolean;
  printerName: string | null;
  interfaceMode: 'windows_spooler' | 'tcp_escpos' | 'mock';
  statusText: string;
}

export interface KotPrintPayload {
  cafeName: string;
  kotNumber: string;
  orderNumber: string;
  orderType: 'dine_in' | 'takeaway' | 'delivery';
  createdAt: string;
  notes?: string | null;
  items: Array<{
    name: string;
    quantity: number;
    notes?: string | null;
  }>;
}

export interface CustomerReceiptPayload {
  cafeName: string;
  address: string;
  phone: string;
  gstEnabled: boolean;
  gstin?: string | null;
  logoPath?: string | null;
  orderNumber: string;
  orderType: 'dine_in' | 'takeaway' | 'delivery';
  createdAt: string;
  customerName?: string | null;
  customerMobile?: string | null;
  currencySymbol: string;
  items: Array<{
    name: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  grandTotalPaise: number;
  paymentMethod: string;
  paymentStatus: string;
  footerMessage: string;
}

export interface PrintResult {
  success: boolean;
  bytesWritten: number;
  error?: string;
}

export interface IPrinterDriver {
  detectPrinters(): Promise<string[]>;
  getStatus(): Promise<PrinterStatus>;
  printTestPage(): Promise<PrintResult>;
  printKot(payload: KotPrintPayload): Promise<PrintResult>;
  printCustomerReceipt(payload: CustomerReceiptPayload): Promise<PrintResult>;
}
