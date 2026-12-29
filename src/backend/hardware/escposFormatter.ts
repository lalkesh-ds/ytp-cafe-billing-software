import type {
  CustomerReceiptPayload,
  KotPrintPayload,
} from './printerInterface';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD_INIT = Buffer.from([ESC, 0x40]); // ESC @
const CMD_ALIGN_LEFT = Buffer.from([ESC, 0x61, 0x00]);
const CMD_ALIGN_CENTER = Buffer.from([ESC, 0x61, 0x01]);
const CMD_BOLD_ON = Buffer.from([ESC, 0x45, 0x01]);
const CMD_BOLD_OFF = Buffer.from([ESC, 0x45, 0x00]);
const CMD_SIZE_NORMAL = Buffer.from([GS, 0x21, 0x00]);
const CMD_SIZE_DOUBLE_H = Buffer.from([GS, 0x21, 0x01]);
const CMD_SIZE_DOUBLE_HW = Buffer.from([GS, 0x21, 0x11]);
const CMD_TRAIL_FEED = Buffer.from([LF, LF, LF, LF, LF]);
const CMD_PARTIAL_CUT = Buffer.from([GS, 0x56, 0x01]); // Standard ESC/POS partial cut after feed

function sanitizeAscii(text: string): string {
  return text
    .replace(/₹/g, 'Rs.')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E\n]/g, ' ');
}

function lineBytes(text: string): Buffer {
  return Buffer.from(`${sanitizeAscii(text)}\n`, 'ascii');
}

function getCols(paperWidthMm: number): number {
  return paperWidthMm <= 58 ? 32 : 48;
}

function divider(cols: number, char = '-'): string {
  return char.repeat(cols);
}

function padLeftRight(left: string, right: string, cols: number): string {
  const l = sanitizeAscii(left);
  const r = sanitizeAscii(right);
  const space = cols - l.length - r.length;
  if (space >= 1) {
    return `${l}${' '.repeat(space)}${r}`;
  }
  const maxLeft = Math.max(1, cols - r.length - 1);
  return `${l.slice(0, maxLeft)} ${r}`;
}

function formatMoney(paise: number, currencySymbol: string): string {
  const prefix = sanitizeAscii(currencySymbol);
  return `${prefix}${(paise / 100).toFixed(2)}`;
}

function formatTime(isoOrSql: string): string {
  const normalized = isoOrSql.includes('T')
    ? isoOrSql
    : `${isoOrSql.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return isoOrSql;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function buildTestPrintBuffer(options: {
  cafeName: string;
  printerName: string;
  paperWidthMm: number;
  autoCut: boolean;
}): Buffer {
  const cols = getCols(options.paperWidthMm);
  const chunks: Buffer[] = [
    CMD_INIT,
    CMD_ALIGN_CENTER,
    CMD_BOLD_ON,
    CMD_SIZE_DOUBLE_HW,
    lineBytes(options.cafeName || 'YTP Cafe POS'),
    CMD_SIZE_NORMAL,
    CMD_BOLD_OFF,
    lineBytes('PRINTER HARDWARE TEST'),
    lineBytes(divider(cols, '=')),
    CMD_ALIGN_LEFT,
    lineBytes(`Printer: ${options.printerName}`),
    lineBytes(`Width  : ${options.paperWidthMm}mm (${cols} cols)`),
    lineBytes(`Time   : ${new Date().toLocaleString('en-IN')}`),
    lineBytes(divider(cols, '-')),
    lineBytes('123456789012345678901234567890123456789012345678'.slice(0, cols)),
    CMD_BOLD_ON,
    lineBytes('Bold Text Check: Rs.150.00 PAID'),
    CMD_BOLD_OFF,
    lineBytes(divider(cols, '-')),
    CMD_ALIGN_CENTER,
    lineBytes('Test Print Successful!'),
    CMD_TRAIL_FEED,
  ];

  if (options.autoCut) {
    chunks.push(CMD_PARTIAL_CUT);
  }

  return Buffer.concat(chunks);
}

export function formatKotPreviewText(
  payload: KotPrintPayload,
  paperWidthMm = 80
): string {
  const cols = getCols(paperWidthMm);
  const lines: string[] = [
    '*** KITCHEN ORDER TICKET ***',
    payload.cafeName,
    divider(cols, '='),
    padLeftRight(`KOT: ${payload.kotNumber}`, payload.orderType.toUpperCase().replace('_', '-'), cols),
    padLeftRight(`Order: ${payload.orderNumber}`, formatTime(payload.createdAt), cols),
    divider(cols, '-'),
    padLeftRight('ITEM', 'QTY', cols),
    divider(cols, '-'),
  ];

  for (const item of payload.items) {
    lines.push(padLeftRight(item.name, `x${item.quantity}`, cols));
    if (item.notes) {
      lines.push(`  Note: ${sanitizeAscii(item.notes)}`);
    }
  }

  if (payload.notes) {
    lines.push(divider(cols, '-'));
    lines.push(`Order Note: ${sanitizeAscii(payload.notes)}`);
  }

  lines.push(divider(cols, '='));
  return lines.join('\n');
}

export function buildKotBuffer(
  payload: KotPrintPayload,
  paperWidthMm = 80,
  autoCut = true
): Buffer {
  const cols = getCols(paperWidthMm);
  const chunks: Buffer[] = [
    CMD_INIT,
    CMD_ALIGN_CENTER,
    CMD_BOLD_ON,
    CMD_SIZE_DOUBLE_H,
    lineBytes('KITCHEN ORDER TICKET'),
    CMD_SIZE_NORMAL,
    lineBytes(payload.cafeName),
    CMD_BOLD_OFF,
    lineBytes(divider(cols, '=')),
    CMD_ALIGN_LEFT,
    CMD_BOLD_ON,
    lineBytes(
      padLeftRight(
        `Order: ${payload.orderNumber}`,
        payload.orderType.toUpperCase().replace('_', '-'),
        cols
      )
    ),
    CMD_BOLD_OFF,
    lineBytes(`KOT  : ${payload.kotNumber}`),
    lineBytes(`Time : ${formatTime(payload.createdAt)}`),
    lineBytes(divider(cols, '-')),
    CMD_BOLD_ON,
    lineBytes(padLeftRight('ITEM', 'QTY', cols)),
    CMD_BOLD_OFF,
    lineBytes(divider(cols, '-')),
  ];

  for (const item of payload.items) {
    chunks.push(
      CMD_SIZE_DOUBLE_H,
      CMD_BOLD_ON,
      lineBytes(padLeftRight(item.name, `x${item.quantity}`, cols)),
      CMD_SIZE_NORMAL,
      CMD_BOLD_OFF
    );
    if (item.notes) {
      chunks.push(lineBytes(`  Note: ${item.notes}`));
    }
  }

  if (payload.notes) {
    chunks.push(
      lineBytes(divider(cols, '-')),
      lineBytes(`Order Note: ${payload.notes}`)
    );
  }

  chunks.push(
    lineBytes(divider(cols, '=')),
    CMD_TRAIL_FEED
  );

  if (autoCut) {
    chunks.push(CMD_PARTIAL_CUT);
  }

  return Buffer.concat(chunks);
}

export function formatReceiptPreviewText(
  payload: CustomerReceiptPayload,
  paperWidthMm = 80
): string {
  const cols = getCols(paperWidthMm);
  const lines: string[] = [
    payload.cafeName.toUpperCase(),
  ];

  if (payload.address) lines.push(payload.address);
  if (payload.phone) lines.push(`Ph: ${payload.phone}`);
  if (payload.gstEnabled && payload.gstin) {
    lines.push(`GSTIN: ${payload.gstin}`);
  }

  lines.push(
    divider(cols, '='),
    padLeftRight(`Bill: ${payload.orderNumber}`, payload.orderType.toUpperCase().replace('_', '-'), cols),
    `Date: ${formatTime(payload.createdAt)}`
  );

  if (payload.customerName || payload.customerMobile) {
    const cust = [payload.customerName, payload.customerMobile]
      .filter(Boolean)
      .join(' | ');
    lines.push(`Customer: ${cust}`);
  }

  lines.push(
    divider(cols, '-'),
    padLeftRight('ITEM (QTY x RATE)', 'AMOUNT', cols),
    divider(cols, '-')
  );

  for (const item of payload.items) {
    const unitRate = formatMoney(item.unitPricePaise, payload.currencySymbol);
    const lineAmt = formatMoney(item.lineTotalPaise, payload.currencySymbol);
    lines.push(lineBytes(item.name).toString('ascii').trimEnd());
    lines.push(padLeftRight(`  ${item.quantity} x ${unitRate}`, lineAmt, cols));
  }

  lines.push(divider(cols, '-'));
  lines.push(
    padLeftRight('Subtotal', formatMoney(payload.subtotalPaise, payload.currencySymbol), cols)
  );

  if (payload.discountPaise > 0) {
    lines.push(
      padLeftRight('Discount', `-${formatMoney(payload.discountPaise, payload.currencySymbol)}`, cols)
    );
  }

  if (payload.gstEnabled && payload.taxPaise > 0) {
    lines.push(
      padLeftRight('CGST', formatMoney(payload.cgstPaise, payload.currencySymbol), cols),
      padLeftRight('SGST', formatMoney(payload.sgstPaise, payload.currencySymbol), cols)
    );
  }

  lines.push(
    divider(cols, '='),
    padLeftRight('GRAND TOTAL', formatMoney(payload.grandTotalPaise, payload.currencySymbol), cols),
    divider(cols, '='),
    padLeftRight(
      `Paid via: ${payload.paymentMethod.toUpperCase()}`,
      payload.paymentStatus.toUpperCase(),
      cols
    ),
    divider(cols, '-'),
    payload.footerMessage
  );

  return lines.join('\n');
}

export function buildCustomerReceiptBuffer(
  payload: CustomerReceiptPayload,
  paperWidthMm = 80,
  autoCut = true
): Buffer {
  const cols = getCols(paperWidthMm);
  const chunks: Buffer[] = [
    CMD_INIT,
    CMD_ALIGN_CENTER,
    CMD_BOLD_ON,
    CMD_SIZE_DOUBLE_HW,
    lineBytes(payload.cafeName),
    CMD_SIZE_NORMAL,
    CMD_BOLD_OFF,
  ];

  if (payload.address) chunks.push(lineBytes(payload.address));
  if (payload.phone) chunks.push(lineBytes(`Ph: ${payload.phone}`));
  if (payload.gstEnabled && payload.gstin) {
    chunks.push(lineBytes(`GSTIN: ${payload.gstin}`));
  }

  chunks.push(
    lineBytes(divider(cols, '=')),
    CMD_ALIGN_LEFT,
    lineBytes(
      padLeftRight(
        `Bill: ${payload.orderNumber}`,
        payload.orderType.toUpperCase().replace('_', '-'),
        cols
      )
    ),
    lineBytes(`Date: ${formatTime(payload.createdAt)}`)
  );

  if (payload.customerName || payload.customerMobile) {
    const cust = [payload.customerName, payload.customerMobile]
      .filter(Boolean)
      .join(' | ');
    chunks.push(lineBytes(`Customer: ${cust}`));
  }

  chunks.push(
    lineBytes(divider(cols, '-')),
    CMD_BOLD_ON,
    lineBytes(padLeftRight('ITEM', 'AMOUNT', cols)),
    CMD_BOLD_OFF,
    lineBytes(divider(cols, '-'))
  );

  for (const item of payload.items) {
    const unitRate = formatMoney(item.unitPricePaise, payload.currencySymbol);
    const lineAmt = formatMoney(item.lineTotalPaise, payload.currencySymbol);
    chunks.push(
      lineBytes(item.name),
      lineBytes(padLeftRight(`  ${item.quantity} x ${unitRate}`, lineAmt, cols))
    );
  }

  chunks.push(
    lineBytes(divider(cols, '-')),
    lineBytes(
      padLeftRight(
        'Subtotal',
        formatMoney(payload.subtotalPaise, payload.currencySymbol),
        cols
      )
    )
  );

  if (payload.discountPaise > 0) {
    chunks.push(
      lineBytes(
        padLeftRight(
          'Discount',
          `-${formatMoney(payload.discountPaise, payload.currencySymbol)}`,
          cols
        )
      )
    );
  }

  if (payload.gstEnabled && payload.taxPaise > 0) {
    chunks.push(
      lineBytes(
        padLeftRight(
          'CGST',
          formatMoney(payload.cgstPaise, payload.currencySymbol),
          cols
        )
      ),
      lineBytes(
        padLeftRight(
          'SGST',
          formatMoney(payload.sgstPaise, payload.currencySymbol),
          cols
        )
      )
    );
  }

  chunks.push(
    lineBytes(divider(cols, '=')),
    CMD_BOLD_ON,
    CMD_SIZE_DOUBLE_H,
    lineBytes(
      padLeftRight(
        'TOTAL',
        formatMoney(payload.grandTotalPaise, payload.currencySymbol),
        cols
      )
    ),
    CMD_SIZE_NORMAL,
    CMD_BOLD_OFF,
    lineBytes(divider(cols, '=')),
    lineBytes(
      padLeftRight(
        `Method: ${payload.paymentMethod.toUpperCase()}`,
        `Status: ${payload.paymentStatus.toUpperCase()}`,
        cols
      )
    ),
    lineBytes(divider(cols, '-')),
    CMD_ALIGN_CENTER,
    lineBytes(payload.footerMessage),
    CMD_TRAIL_FEED
  );

  if (autoCut) {
    chunks.push(CMD_PARTIAL_CUT);
  }

  return Buffer.concat(chunks);
}
