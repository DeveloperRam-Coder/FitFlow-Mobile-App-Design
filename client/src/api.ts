import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

declare const __DEV__: boolean;
declare const process: { env: Record<string, string | undefined> };

const developmentHost = Constants.expoConfig?.hostUri
  ? new URL(`http://${Constants.expoConfig.hostUri}`).hostname
  : null;
const defaultApiHost = developmentHost ?? '10.0.2.2';
const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL;
const API_URL = (__DEV__
  ? (configuredApiUrl ?? `http://${defaultApiHost}:3000/api`)
  : configuredApiUrl
)?.replace(/\/$/, '');
const TOKEN_KEY = 'fitflow.accessToken';
const TIMEOUT_MS = 15_000;
let unauthorizedHandler: (() => void) | null = null;
let gymSetupRequiredHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

export function setGymSetupRequiredHandler(handler: (() => void) | null) {
  gymSetupRequiredHandler = handler;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export type Member = {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  whatsappConsent?: boolean;
  joinedAt: string;
  memberships?: { id: string; planId: string; startDate: string; endDate: string; status: string; plan: { name: string; price?: number } }[];
};

export type Plan = {
  id: string;
  name: string;
  description: string | null;
  durationDays: number;
  price: number;
  isActive: boolean;
};

export type Membership = {
  id: string;
  memberId: string;
  planId: string;
  startDate: string;
  endDate: string;
  status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
  plan: { name: string; price: number };
};

export type Payment = {
  id: string;
  amount: number;
  method: 'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER' | 'NET_BANKING' | 'WALLET' | 'EMI' | 'OTHER' | 'RAZORPAY';
  status: 'RECORDED' | 'VOID' | 'PENDING' | 'FAILED';
  paidAt: string;
  memberId: string | null;
  member: { id?: string; fullName: string; phone?: string; email?: string | null; whatsappConsent?: boolean };
  memberName?: string | null;
  transactionReference?: string | null;
  notes?: string | null;
  isAdvance?: boolean;
  refundedAmount?: number;
  displayStatus?: string;
  invoiceId?: string | null;
  membership?: { plan: { name: string; price: number } } | null;
  refunds?: { id: string; amount: number; reason: string | null; reference: string | null; createdAt: string }[];
  deletedAt?: string | null;
};

export type PendingInvoice = {
  id: string;
  member: { id: string; fullName: string; phone: string; whatsappConsent: boolean };
  membershipId: string;
  planName: string;
  totalFee: number;
  paidAmount: number;
  balance: number;
  dueDate: string;
  status: 'PENDING' | 'PARTIAL' | 'OVERDUE';
};

export type PaymentStats = {
  totalCollected: number;
  pendingAmount: number;
  successfulTransactions: number;
  failedTransactions: number;
  refundedAmount: number;
  pendingInvoices: number;
};

export type PaymentHistoryPage = {
  data: Payment[];
  total: number;
  page: number;
  limit: number;
};

export type PaymentReceipt = {
  gymName: string;
  receiptNumber: string;
  payment: Payment;
  remainingBalance: number | null;
  membershipName: string | null;
};

export type PaymentReports = PaymentStats & {
  grossCollected: number;
  dailyCollections: { period: string; amount: number }[];
  weeklyCollections: { period: string; amount: number }[];
  monthlyCollections: { period: string; amount: number }[];
  yearlyCollections: { period: string; amount: number }[];
  methodBreakdown: { method: string; amount: number }[];
};

export type RazorpayOrder = {
  paymentRecordId: string;
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  memberName: string;
  memberPhone: string;
  memberEmail: string | null;
};

export type OwnerProfile = {
  ownerName: string;
  ownerPhone: string | null;
  email: string;
  role: string;
  gymName: string | null;
  gymId: string | null;
  gymPhone: string | null;
  gymEmail: string | null;
  gymAddress: string | null;
  createdAt: string;
};

export type Dashboard = {
  gymName: string;
  totalMembers: number;
  activeMembers: number;
  expiringSoon: number;
  monthlyRevenue: number;
  recentPayments: Payment[];
  upcomingExpiries: (Member & { memberships: NonNullable<Member['memberships']> })[];
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!API_URL) {
    throw new Error('Production API URL is not configured. Set EXPO_PUBLIC_API_URL to an HTTPS origin.');
  }
  if (!__DEV__ && !API_URL.startsWith('https://')) {
    throw new Error('Production API URL must use HTTPS.');
  }
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch (err) {
    const msg = err instanceof Error && err.name === 'AbortError'
      ? `Request timed out. Is the server running at ${API_URL}?`
      : `Network request failed. Is the server running at ${API_URL}?`;
    throw new Error(msg);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const bodyText = await response.text();
    let body: { message?: string | string[] } | null = null;
    try {
      body = JSON.parse(bodyText) as { message?: string | string[] };
    } catch {
      body = null;
    }
    const message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
    if (
      response.status === 401 &&
      token &&
      !path.startsWith('/auth/login') &&
      !path.startsWith('/auth/register')
    ) {
      await SecureStore.deleteItemAsync(TOKEN_KEY);
      unauthorizedHandler?.();
    }
    if (
      response.status === 403 &&
      message === 'Set up your gym before accessing gym data'
    ) {
      gymSetupRequiredHandler?.();
    }
    const fallback = response.status >= 500
      ? 'The server could not complete the request. Please try again.'
      : `Request failed (${response.status})`;
    const safeMessage = response.status >= 500 && response.status !== 503
      ? fallback
      : message ?? fallback;
    throw new ApiError(safeMessage, response.status);
  }
  return response.json() as Promise<T>;
}

export const api = {
  async hasSession() {
    const secureToken = await SecureStore.getItemAsync(TOKEN_KEY);
    if (secureToken) return true;
    const legacyToken = await AsyncStorage.getItem(TOKEN_KEY);
    if (!legacyToken) return false;
    await SecureStore.setItemAsync(TOKEN_KEY, legacyToken);
    await AsyncStorage.removeItem(TOKEN_KEY);
    return true;
  },
  setupStatus: () => request<{ hasUsers: boolean }>('/auth/setup-status'),
  async login(email: string, password: string) {
    const result = await request<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    await SecureStore.setItemAsync(TOKEN_KEY, result.accessToken);
  },
  createGym: (input: {
    gymName: string; gymPhone: string; gymEmail?: string; gymAddress?: string;
  }) =>
    request<OwnerProfile>('/auth/gym', { method: 'POST', body: JSON.stringify(input) }),
  async register(input: {
    gymName: string;
    gymPhone: string;
    gymEmail?: string;
    gymAddress?: string;
    ownerName: string;
    ownerPhone: string;
    email: string;
    password: string;
  }) {
    const result = await request<{ accessToken: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    await SecureStore.setItemAsync(TOKEN_KEY, result.accessToken);
  },
  async logout() {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  },
  dashboard: () => request<Dashboard>('/dashboard'),
  members: (search = '') => request<Member[]>(`/members${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  createMember: (input: {
    fullName: string; phone: string; email?: string; whatsappConsent?: boolean;
    planId?: string; paidAmount?: number; paymentMethod?: Payment['method'];
  }) =>
    request<Member>('/members', { method: 'POST', body: JSON.stringify(input) }),
  updateMember: (id: string, input: { fullName?: string; phone?: string; email?: string | null; status?: Member['status']; whatsappConsent?: boolean }) =>
    request<Member>(`/members/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deactivateMember: (id: string) =>
    request<Member>(`/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  permanentDeleteMember: (id: string) =>
    request<void>(`/members/${encodeURIComponent(id)}/permanent`, { method: 'DELETE' }),
  memberships: (memberId: string) =>
    request<Membership[]>(`/members/${encodeURIComponent(memberId)}/memberships`),
  createMembership: (memberId: string, input: {
    planId: string; paidAmount?: number; paymentMethod?: Payment['method'];
  }) =>
    request<Membership>(`/members/${encodeURIComponent(memberId)}/memberships`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateMembership: (id: string, input: {
    planId?: string; startDate?: string; endDate?: string; status?: 'ACTIVE' | 'CANCELLED';
  }) =>
    request<Membership>(`/memberships/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...input,
        ...(input.startDate ? { startDate: `${input.startDate}T00:00:00.000Z` } : {}),
        ...(input.endDate ? { endDate: `${input.endDate}T00:00:00.000Z` } : {}),
      }),
    }),
  cancelMembership: (id: string) =>
    request<Membership>(`/memberships/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  plans: () => request<Plan[]>('/plans'),
  createPlan: (input: { name: string; durationDays: number; price: number; description?: string }) =>
    request<Plan>('/plans', { method: 'POST', body: JSON.stringify(input) }),
  updatePlan: (id: string, input: { name?: string; durationDays?: number; price?: number; description?: string | null; isActive?: boolean }) =>
    request<Plan>(`/plans/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deactivatePlan: (id: string) =>
    request<Plan>(`/plans/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  payments: () => request<Payment[]>('/payments'),
  createPayment: (input: {
    memberId: string; amount: number; method: Payment['method']; invoiceId?: string;
    membershipId?: string; paidAt?: string; transactionReference?: string;
    notes?: string; allowAdvance?: boolean; idempotencyKey?: string;
  }) =>
    request<Payment>('/payments', { method: 'POST', body: JSON.stringify(input) }),
  updatePayment: (id: string, input: {
    amount?: number; method?: Payment['method']; transactionReference?: string; notes?: string;
  }) =>
    request<Payment>(`/payments/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  voidPayment: (id: string) =>
    request<Payment>(`/payments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  paymentHistory: (filters: {
    search?: string; from?: string; to?: string; method?: string; status?: string;
    sort?: 'newest' | 'oldest'; page?: number; limit?: number;
  } = {}) => {
    const query = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== '') query.set(key, String(value));
    });
    const search = query.toString();
    return request<PaymentHistoryPage>(`/payments/history${search ? `?${search}` : ''}`);
  },
  paymentStats: (from?: string, to?: string) => {
    const query = new URLSearchParams();
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    const search = query.toString();
    return request<PaymentStats>(`/payments/stats${search ? `?${search}` : ''}`);
  },
  pendingPayments: () => request<PendingInvoice[]>('/payments/pending'),
  paymentReports: (from?: string, to?: string) => {
    const query = new URLSearchParams();
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    const search = query.toString();
    return request<PaymentReports>(`/payments/reports${search ? `?${search}` : ''}`);
  },
  paymentDetails: (id: string) => request<Payment>(`/payments/${encodeURIComponent(id)}`),
  paymentReceipt: (id: string) => request<PaymentReceipt>(`/payments/${encodeURIComponent(id)}/receipt`),
  refundPayment: (id: string, input: { amount: number; reason?: string; reference?: string }) =>
    request<Payment>(`/payments/${encodeURIComponent(id)}/refunds`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  createRazorpayOrder: (input: {
    memberId: string; invoiceId: string; amount: number; idempotencyKey?: string;
  }) =>
    request<RazorpayOrder>('/payments/razorpay/order', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  verifyRazorpayPayment: (input: {
    paymentRecordId: string; razorpay_order_id: string;
    razorpay_payment_id: string; razorpay_signature: string;
  }) =>
    request<Payment>('/payments/razorpay/verify', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  sendPaymentConfirmation: (id: string) =>
    request<{ sent: boolean }>(`/payments/${encodeURIComponent(id)}/confirmation`, { method: 'POST' }),
  sendPaymentReminder: (invoiceId: string) =>
    request<{ sent: boolean }>(`/payments/pending/${encodeURIComponent(invoiceId)}/reminder`, {
      method: 'POST',
    }),
  profile: () => request<OwnerProfile>('/auth/profile'),
  updateProfile: (input: { ownerName?: string; gymName?: string; email?: string; currentPassword?: string; newPassword?: string }) =>
    request<OwnerProfile>('/auth/profile', { method: 'PATCH', body: JSON.stringify(input) }),
  deleteAccount: (currentPassword: string) =>
    request<{ deleted: boolean }>('/auth/account', {
      method: 'DELETE',
      body: JSON.stringify({ currentPassword }),
    }),
};
