import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

const developmentHost = Constants.expoConfig?.hostUri
  ? new URL(`http://${Constants.expoConfig.hostUri}`).hostname
  : null;
const defaultApiHost = developmentHost ?? '10.0.2.2';
const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? `http://${defaultApiHost}:3000/api`).replace(/\/$/, '');
const TOKEN_KEY = 'fitflow.accessToken';
const TIMEOUT_MS = 15_000;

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
  joinedAt: string;
  whatsappConsent: boolean;
  memberships?: { endDate: string; status: string; plan: { name: string } }[];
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
  memberId: string;
  paymentOrderId: string | null;
  amount: number;
  method: 'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER' | 'NET_BANKING' | 'WALLET' | 'EMI' | 'OTHER';
  status: 'RECORDED' | 'VOID';
  paidAt: string;
  member: { fullName: string };
};

export type GatewayPaymentOrder = {
  id: string;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
  checkoutUrl: string | null;
  amount: number;
  currency: 'INR';
  memberName: string;
  planName: string;
  paidAt: string | null;
};

export type WhatsAppStatus = {
  configured: boolean;
  pending: number;
  failed: number;
  sent: number;
};

export type Attendance = {
  id: string;
  memberId: string;
  checkedInAt: string;
  status: 'PRESENT' | 'VOID';
  member: { fullName: string };
};

export type Dashboard = {
  gymName: string;
  totalMembers: number;
  activeMembers: number;
  expiringSoon: number;
  monthlyRevenue: number;
  todayAttendance: number;
  recentPayments: Payment[];
  upcomingExpiries: (Member & { memberships: NonNullable<Member['memberships']> })[];
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await AsyncStorage.getItem(TOKEN_KEY);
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
    const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
    const message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
    throw new ApiError(message ?? `Request failed (${response.status})`, response.status);
  }
  return response.json() as Promise<T>;
}

export const api = {
  hasSession: () => AsyncStorage.getItem(TOKEN_KEY).then((token) => Boolean(token)),
  async login(email: string, password: string) {
    const result = await request<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    await AsyncStorage.setItem(TOKEN_KEY, result.accessToken);
  },
  async register(input: { gymName: string; ownerName: string; email: string; password: string }) {
    const result = await request<{ accessToken: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    await AsyncStorage.setItem(TOKEN_KEY, result.accessToken);
  },
  async logout() {
    await AsyncStorage.removeItem(TOKEN_KEY);
  },
  dashboard: () => request<Dashboard>('/dashboard'),
  members: (search = '') => request<Member[]>(`/members${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  createMember: (input: {
    fullName: string; phone: string; email?: string; whatsappConsent: boolean;
    planId?: string; paidAmount?: number; paymentMethod?: Payment['method'];
  }) =>
    request<Member>('/members', { method: 'POST', body: JSON.stringify(input) }),
  updateMember: (id: string, input: { fullName?: string; phone?: string; email?: string | null; status?: Member['status'] }) =>
    request<Member>(`/members/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deactivateMember: (id: string) =>
    request<Member>(`/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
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
  createPayment: (input: { memberId: string; amount: number; method: Payment['method'] }) =>
    request<Payment>('/payments', { method: 'POST', body: JSON.stringify(input) }),
  updatePayment: (id: string, input: { amount?: number; method?: Payment['method'] }) =>
    request<Payment>(`/payments/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  voidPayment: (id: string) =>
    request<Payment>(`/payments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createPaymentLink: (input: { memberId: string; planId: string }) =>
    request<GatewayPaymentOrder>('/payments/razorpay', { method: 'POST', body: JSON.stringify(input) }),
  paymentLinkStatus: (orderId: string) =>
    request<GatewayPaymentOrder>(`/payments/razorpay/${encodeURIComponent(orderId)}`),
  whatsappStatus: () => request<WhatsAppStatus>('/whatsapp/status'),
  setWhatsAppConsent: (memberId: string, enabled: boolean) =>
    request<Member>(`/members/${encodeURIComponent(memberId)}/whatsapp-consent`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  checkIn: (memberId: string) =>
    request<{ id: string }>('/attendance/check-in', { method: 'POST', body: JSON.stringify({ memberId }) }),
  attendance: (date?: string) =>
    request<Attendance[]>(`/attendance${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  updateAttendance: (id: string, checkedInAt: string) => {
    const date = new Date(checkedInAt);
    if (Number.isNaN(date.getTime())) throw new Error('Enter a valid check-in date and time.');
    return request<Attendance>(`/attendance/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ checkedInAt: date.toISOString() }),
    });
  },
  voidAttendance: (id: string) =>
    request<Attendance>(`/attendance/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
