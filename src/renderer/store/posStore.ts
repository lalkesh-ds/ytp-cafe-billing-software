import { create } from 'zustand';
import type {
  CafeSettings,
  DiscountType,
  OrderType,
  PaymentMethod,
  Product,
} from '../../shared/types';

export interface CartItem {
  product: Product;
  quantity: number;
  notes: string;
}

export interface BillTotals {
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  grandTotalPaise: number;
}

interface PosState {
  items: CartItem[];
  orderType: OrderType;
  paymentMethod: PaymentMethod;
  discountType: DiscountType;
  discountInputRupeesOrPct: string;
  customerId: number | null;
  customerName: string;
  customerMobile: string;
  whatsappConsent: boolean;
  orderNotes: string;
  addProduct: (product: Product) => void;
  incrementQty: (productId: number) => void;
  decrementQty: (productId: number) => void;
  removeItem: (productId: number) => void;
  setOrderType: (type: OrderType) => void;
  setPaymentMethod: (method: PaymentMethod) => void;
  setDiscount: (type: DiscountType, rawValue: string) => void;
  setCustomer: (patch: {
    customerId?: number | null;
    customerName?: string;
    customerMobile?: string;
    whatsappConsent?: boolean;
  }) => void;
  setOrderNotes: (notes: string) => void;
  clearCart: () => void;
}

export const usePosStore = create<PosState>((set) => ({
  items: [],
  orderType: 'takeaway',
  paymentMethod: 'cash',
  discountType: 'none',
  discountInputRupeesOrPct: '',
  customerId: null,
  customerName: '',
  customerMobile: '',
  whatsappConsent: false,
  orderNotes: '',

  addProduct: (product) =>
    set((state) => {
      const existing = state.items.find((i) => i.product.id === product.id);
      if (existing) {
        return {
          items: state.items.map((i) =>
            i.product.id === product.id
              ? { ...i, quantity: i.quantity + 1 }
              : i
          ),
        };
      }
      return {
        items: [...state.items, { product, quantity: 1, notes: '' }],
      };
    }),

  incrementQty: (productId) =>
    set((state) => ({
      items: state.items.map((i) =>
        i.product.id === productId ? { ...i, quantity: i.quantity + 1 } : i
      ),
    })),

  decrementQty: (productId) =>
    set((state) => ({
      items: state.items
        .map((i) =>
          i.product.id === productId ? { ...i, quantity: i.quantity - 1 } : i
        )
        .filter((i) => i.quantity > 0),
    })),

  removeItem: (productId) =>
    set((state) => ({
      items: state.items.filter((i) => i.product.id !== productId),
    })),

  setOrderType: (orderType) => set({ orderType }),
  setPaymentMethod: (paymentMethod) => set({ paymentMethod }),
  setDiscount: (discountType, discountInputRupeesOrPct) =>
    set({ discountType, discountInputRupeesOrPct }),
  setCustomer: (patch) => set((state) => ({ ...state, ...patch })),
  setOrderNotes: (orderNotes) => set({ orderNotes }),

  clearCart: () =>
    set({
      items: [],
      discountType: 'none',
      discountInputRupeesOrPct: '',
      customerId: null,
      customerName: '',
      customerMobile: '',
      whatsappConsent: false,
      orderNotes: '',
    }),
}));

export function parseDiscountValue(
  discountType: DiscountType,
  rawValue: string
): number {
  const num = Number.parseFloat(rawValue);
  if (Number.isNaN(num) || num <= 0 || discountType === 'none') return 0;
  if (discountType === 'flat') {
    return Math.round(num * 100); // rupees -> paise
  }
  return Math.min(10000, Math.round(num * 100)); // percent -> basis points
}

export function calculateBillTotals(
  items: CartItem[],
  discountType: DiscountType,
  rawDiscountValue: string,
  settings: CafeSettings | null
): BillTotals {
  const subtotalPaise = items.reduce(
    (sum, item) => sum + item.product.sellingPricePaise * item.quantity,
    0
  );

  const discountVal = parseDiscountValue(discountType, rawDiscountValue);
  let discountPaise = 0;
  if (discountType === 'flat') {
    discountPaise = Math.min(discountVal, subtotalPaise);
  } else if (discountType === 'percent') {
    discountPaise = Math.round((subtotalPaise * discountVal) / 10000);
  }

  const taxableSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);
  let totalTaxPaise = 0;

  if (settings?.gstEnabled && subtotalPaise > 0) {
    for (const item of items) {
      const rateBps =
        item.product.gstRateBps > 0
          ? item.product.gstRateBps
          : settings.defaultGstRateBps;
      if (rateBps <= 0) continue;
      const lineSubtotal = item.product.sellingPricePaise * item.quantity;
      const lineShare = Math.round(
        (lineSubtotal / subtotalPaise) * taxableSubtotalPaise
      );
      const lineTax = settings.taxInclusive
        ? Math.round(lineShare - (lineShare * 10000) / (10000 + rateBps))
        : Math.round((lineShare * rateBps) / 10000);
      totalTaxPaise += lineTax;
    }
  }

  const cgstPaise = Math.floor(totalTaxPaise / 2);
  const sgstPaise = totalTaxPaise - cgstPaise;
  const grandTotalPaise = settings?.taxInclusive
    ? taxableSubtotalPaise
    : taxableSubtotalPaise + totalTaxPaise;

  return {
    subtotalPaise,
    discountPaise,
    taxPaise: totalTaxPaise,
    cgstPaise,
    sgstPaise,
    grandTotalPaise,
  };
}
