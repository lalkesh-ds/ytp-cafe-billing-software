export type UserRole = 'admin' | 'staff';

export type OrderType = 'dine_in' | 'takeaway' | 'delivery';

export type OrderStatus =
  | 'pending_payment'
  | 'completed'
  | 'cancelled'
  | 'refunded';

export type PaymentMethod = 'cash' | 'upi' | 'card';

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export type PaymentRecordStatus =
  | 'created'
  | 'pending'
  | 'verified'
  | 'failed'
  | 'refunded';

export type DiscountType = 'none' | 'flat' | 'percent';

export type InventoryMode = 'none' | 'direct' | 'recipe';

export type IngredientUnit = 'ml' | 'g' | 'kg' | 'l' | 'pcs';

export type StockMovementReason =
  | 'order_deduction'
  | 'order_reversal'
  | 'restock'
  | 'wastage'
  | 'manual_adjustment';

export type PrinterInterfaceMode = 'windows_spooler' | 'tcp_escpos' | 'mock';

export type PaymentGatewayProvider = 'none' | 'razorpay' | 'cashfree';

export type KotStatus = 'pending' | 'printed' | 'failed';

export type ExpenseCategory =
  | 'ingredients'
  | 'utilities'
  | 'rent'
  | 'salary'
  | 'maintenance'
  | 'other';

export type BackupType =
  | 'auto_daily'
  | 'manual_local'
  | 'manual_usb'
  | 'pre_restore';

export interface CafeSettings {
  id: number;
  cafeName: string;
  address: string;
  phone: string;
  email: string | null;
  logoPath: string | null;
  gstEnabled: boolean;
  gstin: string | null;
  defaultGstRateBps: number;
  taxInclusive: boolean;
  receiptFooterMessage: string;
  kotHeaderNote: string;
  currencySymbol: string;
  orderIdPrefix: string;
  printerName: string | null;
  printerInterface: PrinterInterfaceMode;
  printerIp: string | null;
  printerPort: number;
  printerPaperWidthMm: number;
  printerAutoCut: boolean;
  printerPrintKotAuto: boolean;
  printerPrintReceiptAuto: boolean;
  paymentGatewayProvider: PaymentGatewayProvider;
  cloudRelayEnabled: boolean;
  cloudRelayUrl: string | null;
  backupAutoDaily: boolean;
  backupDirPath: string | null;
  backupRetentionDays: number;
  lastBackupAt: string | null;
  updatedAt: string;
}

export interface UserRecord {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: number;
  categoryId: number;
  sku: string | null;
  name: string;
  normalizedName: string;
  description: string | null;
  aliases: string[];
  searchKeywords: string;
  displayOrder: number;
  imagePath: string | null;
  sellingPricePaise: number;
  purchaseCostPaise: number;
  gstRateBps: number;
  inventoryMode: InventoryMode;
  directStockQty: number;
  lowStockThreshold: number;
  isAvailable: boolean;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Ingredient {
  id: number;
  name: string;
  unit: IngredientUnit;
  currentStock: number;
  lowStockThreshold: number;
  costPerUnitPaise: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductRecipeItem {
  id: number;
  productId: number;
  ingredientId: number;
  ingredientName?: string;
  ingredientUnit?: IngredientUnit;
  quantityRequired: number;
}

export interface StockMovement {
  id: number;
  itemType: 'product' | 'ingredient';
  productId: number | null;
  ingredientId: number | null;
  changeQty: number;
  balanceAfter: number;
  reason: StockMovementReason;
  referenceOrderId: number | null;
  notes: string | null;
  createdByUserId: number;
  createdAt: string;
}

export interface Customer {
  id: number;
  name: string;
  mobile: string | null;
  email: string | null;
  preferences: string | null;
  whatsappConsent: boolean;
  totalOrders: number;
  totalSpentPaise: number;
  lastVisitAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  id: number;
  orderId: number;
  productId: number;
  productNameSnapshot: string;
  unitPricePaise: number;
  unitCostPaise: number;
  quantity: number;
  gstRateBps: number;
  taxPaise: number;
  lineTotalPaise: number;
  notes: string | null;
}

export interface Order {
  id: number;
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  customerId: number | null;
  customerNameSnapshot: string | null;
  customerMobileSnapshot: string | null;
  subtotalPaise: number;
  discountType: DiscountType;
  discountValue: number;
  discountPaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  grandTotalPaise: number;
  inventoryDeducted: boolean;
  kotPrintedCount: number;
  receiptPrintedCount: number;
  whatsappSharedAt: string | null;
  notes: string | null;
  createdByUserId: number;
  paidAt: string | null;
  cancelledAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items?: OrderItem[];
}

export interface KotTicket {
  id: number;
  orderId: number;
  kotNumber: string;
  status: KotStatus;
  printerName: string | null;
  errorMessage: string | null;
  printedAt: string | null;
  createdAt: string;
}

export interface PaymentRecord {
  id: number;
  orderId: number;
  method: PaymentMethod;
  provider: 'cash' | 'razorpay' | 'cashfree' | 'manual_card';
  amountPaise: number;
  status: PaymentRecordStatus;
  idempotencyKey: string;
  gatewayQrId: string | null;
  gatewayPaymentId: string | null;
  gatewayOrderId: string | null;
  qrPayload: string | null;
  upiVpaMasked: string | null;
  verificationSource: 'cashier_cash' | 'webhook' | 'api_poll' | null;
  rawVerifiedPayload: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Expense {
  id: number;
  title: string;
  category: ExpenseCategory;
  amountPaise: number;
  expenseDate: string;
  notes: string | null;
  createdByUserId: number;
  createdAt: string;
}

export interface ActivityLog {
  id: number;
  userId: number | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  detailsJson: string | null;
  createdAt: string;
}

export interface BackupLog {
  id: number;
  backupType: BackupType;
  filePath: string;
  fileSizeBytes: number;
  checksumSha256: string;
  status: 'success' | 'failed';
  errorMessage: string | null;
  createdByUserId: number | null;
  createdAt: string;
}
