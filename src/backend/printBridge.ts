import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { MockPrinterDriver } from './hardware/mockPrinterDriver';
import type {
  CustomerReceiptPayload,
  IPrinterDriver,
  KotPrintPayload,
} from './hardware/printerInterface';
import { TcpEscPosDriver } from './hardware/tcpEscPosDriver';
import { WindowsSpoolerDriver } from './hardware/windowsSpoolerDriver';
import type { PrinterInterfaceMode } from '../shared/types';

export interface BridgePrinterConfig {
  cafeName?: string;
  printerName?: string | null;
  printerInterface?: PrinterInterfaceMode;
  printerIp?: string | null;
  printerPort?: number;
  printerPaperWidthMm?: number;
  printerAutoCut?: boolean;
}

export function createBridgeDriver(config: BridgePrinterConfig = {}): IPrinterDriver {
  const cafeName = config.cafeName ?? 'YTP Cafe';
  const paperWidthMm = Number(config.printerPaperWidthMm ?? 80);
  const autoCut = config.printerAutoCut !== false;
  const iface = config.printerInterface ?? 'windows_spooler';

  if (iface === 'mock') {
    return new MockPrinterDriver({ cafeName, paperWidthMm, autoCut });
  }
  if (iface === 'tcp_escpos') {
    return new TcpEscPosDriver({
      ip: config.printerIp ?? null,
      port: Number(config.printerPort ?? 9100),
      cafeName,
      paperWidthMm,
      autoCut,
    });
  }
  return new WindowsSpoolerDriver({
    printerName: config.printerName ?? null,
    cafeName,
    paperWidthMm,
    autoCut,
  });
}

function isAllowedBridgeOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (
    origin.startsWith('http://127.0.0.1:') ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('file://') ||
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin)
  ) {
    return true;
  }
  const extra = (process.env.CORS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(origin);
}

export function createPrintBridgeApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && isAllowedBridgeOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    // Required by Chromium Private Network Access when https://*.vercel.app calls http://127.0.0.1
    if (req.headers['access-control-request-private-network'] === 'true') {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'ytp-cafe-print-bridge',
      platform: process.platform,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/printer/detect', async (req, res) => {
    try {
      const driver = createBridgeDriver({
        cafeName: typeof req.query.cafeName === 'string' ? req.query.cafeName : undefined,
        printerName: typeof req.query.printerName === 'string' ? req.query.printerName : null,
        printerInterface:
          typeof req.query.printerInterface === 'string'
            ? (req.query.printerInterface as PrinterInterfaceMode)
            : 'windows_spooler',
        printerIp: typeof req.query.printerIp === 'string' ? req.query.printerIp : null,
        printerPort: req.query.printerPort ? Number(req.query.printerPort) : 9100,
        printerPaperWidthMm: req.query.paperWidthMm ? Number(req.query.paperWidthMm) : 80,
        printerAutoCut: req.query.autoCut !== 'false',
      });
      const printers = await driver.detectPrinters();
      const status = await driver.getStatus();
      res.json({ printers, status });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Detect failed' });
    }
  });

  app.get('/printer/status', async (req, res) => {
    try {
      const driver = createBridgeDriver({
        printerName: typeof req.query.printerName === 'string' ? req.query.printerName : null,
        printerInterface:
          typeof req.query.printerInterface === 'string'
            ? (req.query.printerInterface as PrinterInterfaceMode)
            : 'windows_spooler',
      });
      res.json(await driver.getStatus());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Status check failed' });
    }
  });

  app.post('/printer/test-print', async (req, res) => {
    try {
      const settings = (req.body?.settings ?? {}) as BridgePrinterConfig;
      const driver = createBridgeDriver(settings);
      const result = await driver.printTestPage();
      res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        success: false,
        bytesWritten: 0,
        error: err instanceof Error ? err.message : 'Test print failed',
      });
    }
  });

  app.post('/print/kot', async (req, res) => {
    try {
      const settings = (req.body?.settings ?? {}) as BridgePrinterConfig;
      const kot = req.body?.kot as KotPrintPayload | undefined;
      if (!kot || !kot.orderNumber) {
        res.status(400).json({ success: false, bytesWritten: 0, error: 'Missing KOT payload' });
        return;
      }
      const driver = createBridgeDriver(settings);
      const result = await driver.printKot(kot);
      res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        success: false,
        bytesWritten: 0,
        error: err instanceof Error ? err.message : 'KOT print failed',
      });
    }
  });

  app.post('/print/receipt', async (req, res) => {
    try {
      const settings = (req.body?.settings ?? {}) as BridgePrinterConfig;
      const receipt = req.body?.receipt as CustomerReceiptPayload | undefined;
      if (!receipt || !receipt.orderNumber) {
        res.status(400).json({ success: false, bytesWritten: 0, error: 'Missing receipt payload' });
        return;
      }
      if (receipt.paymentStatus !== 'paid') {
        res.status(400).json({
          success: false,
          bytesWritten: 0,
          error: 'Customer receipt can only be printed for paid orders',
        });
        return;
      }
      const driver = createBridgeDriver(settings);
      const result = await driver.printCustomerReceipt(receipt);
      res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        success: false,
        bytesWritten: 0,
        error: err instanceof Error ? err.message : 'Receipt print failed',
      });
    }
  });

  return app;
}

export function startPrintBridge(port = Number(process.env.PRINT_BRIDGE_PORT ?? 47822)) {
  const app = createPrintBridgeApp();
  const server = http.createServer(app);
  server.listen(port, '127.0.0.1', () => {
    console.log(`[ytp-print-bridge] Listening on http://127.0.0.1:${port} (USB thermal printer bridge ready)`);
  });
  return { app, server, port };
}

if (require.main === module) {
  startPrintBridge();
}
