import { z } from 'zod';

export const userRoleSchema = z.enum(['admin', 'staff']);
export const orderTypeSchema = z.enum(['dine_in', 'takeaway', 'delivery']);
export const paymentMethodSchema = z.enum(['cash', 'upi', 'card']);
export const discountTypeSchema = z.enum(['none', 'flat', 'percent']);
export const inventoryModeSchema = z.enum(['none', 'direct', 'recipe']);
export const ingredientUnitSchema = z.enum(['ml', 'g', 'kg', 'l', 'pcs']);
export const printerInterfaceSchema = z.enum([
  'windows_spooler',
  'tcp_escpos',
  'mock',
]);
export const paymentGatewayProviderSchema = z.enum([
  'none',
  'razorpay',
  'cashfree',
]);
export const expenseCategorySchema = z.enum([
  'ingredients',
  'utilities',
  'rent',
  'salary',
  'maintenance',
  'other',
]);

export const loginSchema = z.object({
  username: z.string().trim().min(2).max(50),
  password: z.string().min(4).max(128),
});

export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may contain letters, numbers, _, ., -'),
  fullName: z.string().trim().min(2).max(100),
  role: userRoleSchema,
  password: z.string().min(6).max(128),
});

export const updateSettingsSchema = z.object({
  cafeName: z.string().trim().min(1).max(120).optional(),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email().nullable().optional(),
  logoPath: z.string().trim().max(500).nullable().optional(),
  gstEnabled: z.boolean().optional(),
  gstin: z
    .string()
    .trim()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Invalid GSTIN format')
    .nullable()
    .optional(),
  defaultGstRateBps: z.number().int().min(0).max(2800).optional(),
  taxInclusive: z.boolean().optional(),
  receiptFooterMessage: z.string().trim().max(300).optional(),
  kotHeaderNote: z.string().trim().max(200).optional(),
  currencySymbol: z.string().trim().min(1).max(5).optional(),
  orderIdPrefix: z
    .string()
    .trim()
    .min(1)
    .max(10)
    .regex(/^[A-Z0-9-]+$/)
    .optional(),
  printerName: z.string().trim().max(200).nullable().optional(),
  printerInterface: printerInterfaceSchema.optional(),
  printerIp: z.string().trim().max(100).nullable().optional(),
  printerPort: z.number().int().min(1).max(65535).optional(),
  printerPaperWidthMm: z.number().int().min(58).max(80).optional(),
  printerAutoCut: z.boolean().optional(),
  printerPrintKotAuto: z.boolean().optional(),
  printerPrintReceiptAuto: z.boolean().optional(),
  paymentGatewayProvider: paymentGatewayProviderSchema.optional(),
  cloudRelayEnabled: z.boolean().optional(),
  cloudRelayUrl: z.string().trim().url().nullable().optional(),
  backupAutoDaily: z.boolean().optional(),
  backupDirPath: z.string().trim().max(500).nullable().optional(),
  backupRetentionDays: z.number().int().min(1).max(365).optional(),
});

export const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(250).nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  isActive: z.boolean().default(true),
});

export const productSchema = z.object({
  categoryId: z.number().int().positive(),
  sku: z.string().trim().max(50).nullable().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  aliases: z.array(z.string().trim().min(1).max(120)).optional(),
  searchKeywords: z.string().trim().max(500).optional(),
  displayOrder: z.number().int().min(0).max(99999).optional(),
  imagePath: z.string().trim().max(500).nullable().optional(),
  sellingPricePaise: z.number().int().min(0),
  purchaseCostPaise: z.number().int().min(0).default(0),
  gstRateBps: z.number().int().min(0).max(2800).default(0),
  inventoryMode: inventoryModeSchema.default('none'),
  directStockQty: z.number().min(0).default(0),
  lowStockThreshold: z.number().min(0).default(5),
  isAvailable: z.boolean().default(true),
});

export const ingredientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  unit: ingredientUnitSchema,
  currentStock: z.number().min(0).default(0),
  lowStockThreshold: z.number().min(0).default(100),
  costPerUnitPaise: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

export const recipeItemInputSchema = z.object({
  ingredientId: z.number().int().positive(),
  quantityRequired: z.number().positive(),
});

export const stockAdjustmentSchema = z.object({
  itemType: z.enum(['product', 'ingredient']),
  itemId: z.number().int().positive(),
  deltaQty: z.number().refine((v) => v !== 0, 'Delta quantity cannot be zero'),
  reason: z.enum(['restock', 'wastage', 'manual_adjustment']),
  notes: z.string().trim().max(300).nullable().optional(),
});

export const customerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  mobile: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number')
    .nullable()
    .optional(),
  email: z.string().trim().email().nullable().optional(),
  preferences: z.string().trim().max(400).nullable().optional(),
  whatsappConsent: z.boolean().default(false),
});

export const createOrderSchema = z.object({
  orderType: orderTypeSchema,
  paymentMethod: paymentMethodSchema,
  customerId: z.number().int().positive().nullable().optional(),
  customerName: z.string().trim().max(120).nullable().optional(),
  customerMobile: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number')
    .nullable()
    .optional(),
  whatsappConsent: z.boolean().optional(),
  discountType: discountTypeSchema.default('none'),
  discountValue: z.number().int().min(0).default(0),
  notes: z.string().trim().max(400).nullable().optional(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().positive().max(500),
        notes: z.string().trim().max(200).nullable().optional(),
      })
    )
    .min(1),
});

export const expenseSchema = z.object({
  title: z.string().trim().min(1).max(150),
  category: expenseCategorySchema,
  amountPaise: z.number().int().positive(),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(300).nullable().optional(),
});
