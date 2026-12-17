import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, Attendance, Dashboard, GatewayPaymentOrder, Member, Membership, Payment, Plan, WhatsAppStatus } from './src/api';

const colors = {
  ink: '#15221E',
  muted: '#78847E',
  green: '#176B50',
  mint: '#E8F4EC',
  canvas: '#F6F8F5',
  white: '#FFFFFF',
  line: '#E7ECE7',
  orange: '#C77B27',
  red: '#C14C45',
};
type Tab = 'Home' | 'Members' | 'Attendance' | 'Payments' | 'Plans';

export default function App() {
  const [tokenReady, setTokenReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [tab, setTab] = useState<Tab>('Home');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [whatsappStatus, setWhatsAppStatus] = useState<WhatsAppStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [modal, setModal] = useState<
    'member' | 'editMember' | 'plan' | 'editPlan' | 'payment' | 'editPayment' | 'onlinePayment' | 'editAttendance' | null
  >(null);
  const [gatewayOrder, setGatewayOrder] = useState<GatewayPaymentOrder | null>(null);
  const [search, setSearch] = useState('');
  const [attendanceDate, setAttendanceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [form, setForm] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [authForm, setAuthForm] = useState({ gymName: '', ownerName: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const memberSearchInitialized = useRef(false);
  const submitLock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [membershipMember, setMembershipMember] = useState<Member | null>(null);

  const reload = useCallback(async () => {
    setError('');
    const [dash, mems, plns, pays, att, wa] = await Promise.all([
      api.dashboard(), api.members(search), api.plans(), api.payments(), api.attendance(attendanceDate),
      api.whatsappStatus().catch(() => null),
    ]);
    setDashboard(dash);
    setMembers(mems);
    setPlans(plns);
    setPayments(pays);
    setAttendance(att);
    setWhatsAppStatus(wa);
  }, [search, attendanceDate]);

  const checkPaymentStatus = useCallback(async (orderId: string) => {
    try {
      const latest = await api.paymentLinkStatus(orderId);
      setGatewayOrder(latest);
      if (latest.status === 'PAID') {
        await reload();
        Alert.alert('Payment verified', `${latest.memberName}'s ${latest.planName} membership is active.`);
      }
      return latest;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }, [reload]);

  useEffect(() => {
    if (!gatewayOrder || gatewayOrder.status !== 'PENDING') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkPaymentStatus(gatewayOrder.id);
    });
    return () => subscription.remove();
  }, [gatewayOrder?.id, gatewayOrder?.status, checkPaymentStatus]);

  useEffect(() => {
    let active = true;
    api.hasSession().then((hasSession) => {
      if (!active) return;
      if (hasSession) {
        // Validate the stored token before loading the complete workspace.
        api.dashboard().then(() => {
          if (!active) return;
          setAuthenticated(true);
          setTokenReady(true);
        }).catch((e: Error) => {
          if (!active) return;
          if (e instanceof ApiError && e.status === 401) {
            void api.logout();
            setAuthenticated(false);
          } else {
            setAuthenticated(true);
            setError(errorMessage(e));
          }
          setTokenReady(true);
        });
      } else {
        setAuthenticated(false);
        setTokenReady(true);
      }
    }).catch((e: Error) => {
      if (!active) return;
      setError(e.message);
      setTokenReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authenticated || !tokenReady) return;
    // Avoid reloading data already populated by another flow.
    if (dashboard) return;
    setLoading(true);
    reload().catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, tokenReady]);

  useEffect(() => {
    if (!authenticated || !tokenReady) return;
    if (!memberSearchInitialized.current) {
      memberSearchInitialized.current = true;
      return;
    }

    let active = true;
    const timer = setTimeout(() => {
      api.members(search)
        .then((result) => { if (active) setMembers(result); })
        .catch((e: Error) => { if (active) setError(errorMessage(e)); });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [authenticated, tokenReady, search]);

  useEffect(() => {
    if (!authenticated || !tokenReady) return;
    if (!isValidDateInput(attendanceDate)) return;
    let active = true;
    const timer = setTimeout(() => {
      api.attendance(attendanceDate)
        .then((result) => { if (active) setAttendance(result); })
        .catch((e: Error) => { if (active) setError(errorMessage(e)); });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [authenticated, tokenReady, attendanceDate]);

  const refresh = async () => {
    setRefreshing(true);
    try { await reload(); } catch (e) { setError(errorMessage(e)); } finally { setRefreshing(false); }
  };

  const submitAuth = async () => {
    setError('');
    setAuthLoading(true);
    try {
      if (registering) await api.register(authForm);
      else await api.login(authForm.email, authForm.password);
      setAuthenticated(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setAuthLoading(false);
    }
  };

  const submitModal = async () => {
    if (submitLock.current) return;
    submitLock.current = true;
    setSaving(true);
    setError('');
    try {
      if (modal === 'member') {
        await api.createMember({
          fullName: form.fullName ?? '',
          phone: form.phone ?? '',
          email: form.email || undefined,
          whatsappConsent: consent,
          planId: form.planId || undefined,
          paidAmount: form.paidAmount ? Number(form.paidAmount) : undefined,
          paymentMethod: form.paymentMethod as Payment['method'] | undefined,
        });
      } else if (modal === 'plan') {
        await api.createPlan({
          name: form.name ?? '',
          description: form.description || undefined,
          durationDays: Number(form.durationDays),
          price: Number(form.price),
        });
      } else if (modal === 'editMember') {
        await api.updateMember(form.id ?? '', {
          fullName: form.fullName ?? '',
          phone: form.phone ?? '',
          email: form.email || null,
        });
      } else if (modal === 'editPlan') {
        await api.updatePlan(form.id ?? '', {
          name: form.name ?? '',
          description: form.description || null,
          durationDays: Number(form.durationDays),
          price: Number(form.price),
        });
      } else if (modal === 'payment') {
        await api.createPayment({
          memberId: form.memberId ?? '',
          amount: Number(form.amount),
          method: (form.method || 'UPI') as Payment['method'],
        });
      } else if (modal === 'editPayment') {
        await api.updatePayment(form.id ?? '', {
          amount: Number(form.amount),
          method: (form.method || 'UPI') as Payment['method'],
        });
      } else if (modal === 'editAttendance') {
        const updated = await api.updateAttendance(form.id ?? '', form.checkedInAt ?? '');
        setAttendanceDate(updated.checkedInAt.slice(0, 10));
      } else if (modal === 'onlinePayment') {
        const order = await api.createPaymentLink({
          memberId: form.memberId ?? '',
          planId: form.planId ?? '',
        });
        setGatewayOrder(order);
        setModal(null);
        setForm({});
        await openCheckout(order);
        return;
      }
      setModal(null);
      setForm({});
      await reload();
    } catch (e) { setError(errorMessage(e)); }
    finally {
      submitLock.current = false;
      setSaving(false);
    }
  };

  const checkIn = async (memberId: string) => {
    try { await api.checkIn(memberId); await reload(); }
    catch (e) { Alert.alert('Could not check in', errorMessage(e)); }
  };

  const openCheckout = async (order: GatewayPaymentOrder) => {
    if (!order.checkoutUrl) {
      setError('This payment order has no checkout link. Create a new payment link.');
      return;
    }
    try {
      await Linking.openURL(order.checkoutUrl);
    } catch (e) {
      setError(`Could not open Razorpay checkout: ${errorMessage(e)}`);
    }
  };

  const changeWhatsAppConsent = (member: Member) => {
    const enabled = !member.whatsappConsent;
    const confirmChange = async () => {
      try {
        await api.setWhatsAppConsent(member.id, enabled);
        await reload();
      } catch (e) {
        setError(errorMessage(e));
      }
    };
    Alert.alert(
      enabled ? 'Confirm WhatsApp opt-in' : 'Stop WhatsApp updates',
      enabled
        ? `Confirm that ${member.fullName} explicitly agreed to receive payment, attendance, and membership updates from ${dashboard?.gymName ?? 'your gym'} on WhatsApp.`
        : `Stop WhatsApp messages for ${member.fullName}? Queued messages will be cancelled.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: enabled ? 'Confirm opt-in' : 'Stop messages', style: enabled ? 'default' : 'destructive', onPress: () => { void confirmChange(); } },
      ],
    );
  };

  const editMember = (member: Member) => {
    setForm({ id: member.id, fullName: member.fullName, phone: member.phone, email: member.email ?? '' });
    setModal('editMember');
  };

  const manageMemberships = (member: Member) => {
    setMembershipMember(member);
  };

  const toggleMemberStatus = (member: Member) => {
    const activate = member.status === 'INACTIVE';
    Alert.alert(
      activate ? 'Reactivate member?' : 'Deactivate member?',
      activate ? `${member.fullName} can check in again.` : `Deactivate ${member.fullName}? Their history will be retained.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: activate ? 'Reactivate' : 'Deactivate',
          style: activate ? 'default' : 'destructive',
          onPress: () => {
            const action = activate
              ? api.updateMember(member.id, { status: 'ACTIVE' })
              : api.deactivateMember(member.id);
            void action.then(reload).catch((e: Error) => setError(errorMessage(e)));
          },
        },
      ],
    );
  };

  const editPlan = (plan: Plan) => {
    setForm({
      id: plan.id,
      name: plan.name,
      description: plan.description ?? '',
      durationDays: String(plan.durationDays),
      price: String(plan.price),
    });
    setModal('editPlan');
  };

  const togglePlanStatus = (plan: Plan) => {
    const activate = !plan.isActive;
    Alert.alert(
      activate ? 'Reactivate plan?' : 'Archive plan?',
      activate ? `${plan.name} will be available for new memberships.` : `Archive ${plan.name}? Existing memberships will be retained.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: activate ? 'Reactivate' : 'Archive',
          style: activate ? 'default' : 'destructive',
          onPress: () => {
            const action = activate
              ? api.updatePlan(plan.id, { isActive: true })
              : api.deactivatePlan(plan.id);
            void action.then(reload).catch((e: Error) => setError(errorMessage(e)));
          },
        },
      ],
    );
  };

  const editPayment = (payment: Payment) => {
    setForm({ id: payment.id, amount: String(payment.amount), method: payment.method });
    setModal('editPayment');
  };

  const voidPayment = (payment: Payment) => {
    Alert.alert('Void recorded payment?', 'The payment will remain in the history and be excluded from revenue totals.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Void payment',
        style: 'destructive',
        onPress: () => { void api.voidPayment(payment.id).then(reload).catch((e: Error) => setError(errorMessage(e))); },
      },
    ]);
  };

  const editAttendance = (row: Attendance) => {
    setForm({ id: row.id, checkedInAt: toLocalDateTimeInput(row.checkedInAt) });
    setModal('editAttendance');
  };

  const voidAttendance = (row: Attendance) => {
    Alert.alert('Void attendance entry?', 'The entry will stay in history and no longer count as a check-in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Void entry',
        style: 'destructive',
        onPress: () => { void api.voidAttendance(row.id).then(reload).catch((e: Error) => setError(errorMessage(e))); },
      },
    ]);
  };

  const logout = async () => {
    await api.logout();
    setAuthenticated(false);
    setDashboard(null);
    setGatewayOrder(null);
    setWhatsAppStatus(null);
    setSearch('');
    setMembershipMember(null);
  };

  if (!tokenReady) return <SafeAreaView style={styles.center}><ActivityIndicator color={colors.green} /></SafeAreaView>;
  if (!authenticated) {
    return (
      <SafeAreaView style={styles.authScreen}>
        <StatusBar barStyle="dark-content" />
        <KeyboardAvoidingView style={styles.authKeyboard} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView
            contentContainerStyle={styles.authContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View style={styles.brandMark}><Feather name="activity" size={25} color={colors.white} /></View>
            <Text style={styles.brand}>FitFlow</Text>
            <Text style={styles.authSubtitle}>A calmer way to run your gym.</Text>
            <View style={styles.authCard}>
              <Text style={styles.title}>{registering ? 'Create your gym' : 'Welcome back'}</Text>
              <Text style={styles.subtitle}>{registering ? 'Set up your gym workspace.' : 'Sign in to your gym workspace.'}</Text>
              {registering && <>
                <Field label="Gym name" value={authForm.gymName} onChangeText={(gymName) => setAuthForm({ ...authForm, gymName })} />
                <Field label="Your name" value={authForm.ownerName} onChangeText={(ownerName) => setAuthForm({ ...authForm, ownerName })} />
              </>}
              <Field label="Email address" value={authForm.email} onChangeText={(email) => setAuthForm({ ...authForm, email })} keyboardType="email-address" autoCapitalize="none" />
              <Field label="Password" value={authForm.password} onChangeText={(password) => setAuthForm({ ...authForm, password })} secureTextEntry />
              {!!error && <Text style={styles.error}>{error}</Text>}
              <Button title={authLoading ? 'Please wait…' : registering ? 'Create account' : 'Sign in'} onPress={() => { void submitAuth(); }} disabled={authLoading} />
              <Pressable onPress={() => { setError(''); setRegistering(!registering); }}>
                <Text style={styles.switchAuth}>{registering ? 'Already have an account? Sign in' : 'New to FitFlow? Create a gym account'}</Text>
              </Pressable>
            </View>
            <Text style={styles.authFootnote}>Your gym data is private to your workspace.</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.app} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.canvas} />
      <View style={styles.topbar}>
        <View style={styles.brandRow}>
          <View style={styles.smallMark}><Feather name="activity" size={18} color={colors.white} /></View>
          <Text style={styles.brandSmall}>FitFlow</Text>
        </View>
        <Pressable onPress={logout} style={styles.avatar}><Text style={styles.avatarText}>GY</Text></Pressable>
      </View>
      {!!error && <Pressable style={styles.errorBanner} onPress={() => setError('')}><Text style={styles.error}>{error}  ×</Text></Pressable>}
      {loading && !dashboard ? <View style={styles.center}><ActivityIndicator color={colors.green} /></View> : !dashboard ? (
        <View style={styles.center}>
          <Text style={styles.error}>{error || 'Unable to load gym data.'}</Text>
          <Button title="Try again" onPress={refresh} />
        </View>
      ) : (
        <ScrollView
          style={styles.content}
          contentContainerStyle={styles.contentInner}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.green} />}
          keyboardShouldPersistTaps="handled"
        >
          {tab === 'Home' && <DashboardScreen dashboard={dashboard} whatsappStatus={whatsappStatus} onNavigate={setTab} />}
          {tab === 'Members' && <MembersScreen members={members} search={search} setSearch={setSearch} onAdd={() => { setForm({}); setConsent(false); setModal('member'); }} onEdit={editMember} onManageMemberships={manageMemberships} onToggleStatus={toggleMemberStatus} onCheckIn={checkIn} onConsentChange={changeWhatsAppConsent} />}
          {tab === 'Attendance' && <AttendanceScreen rows={attendance} date={attendanceDate} onDateChange={setAttendanceDate} members={members} onCheckIn={checkIn} onEdit={editAttendance} onVoid={voidAttendance} />}
          {tab === 'Payments' && <PaymentsScreen
            payments={payments}
            members={members}
            plans={plans}
            gatewayOrder={gatewayOrder}
            onAdd={() => { setForm({}); setModal('payment'); }}
            onEdit={editPayment}
            onVoid={voidPayment}
            onCreatePaymentLink={() => {
              const activeMember = members.find((member) => member.status === 'ACTIVE');
              const activePlan = plans.find((plan) => plan.isActive);
              setForm({ memberId: activeMember?.id ?? '', planId: activePlan?.id ?? '' });
              setModal('onlinePayment');
            }}
            onOpenCheckout={openCheckout}
            onCheckPayment={() => {
              if (gatewayOrder) void checkPaymentStatus(gatewayOrder.id);
            }}
          />}
          {tab === 'Plans' && <PlansScreen plans={plans} onAdd={() => { setForm({}); setModal('plan'); }} onEdit={editPlan} onToggleStatus={togglePlanStatus} />}
          {tab === 'Home' && <Pressable style={styles.logoutLink} onPress={logout}><Feather name="log-out" size={15} color={colors.muted} /><Text style={styles.logoutText}>Sign out</Text></Pressable>}
        </ScrollView>
      )}
      <View style={styles.tabBar}>
        {([
          ['Home', 'grid'], ['Members', 'users'], ['Attendance', 'check-square'], ['Payments', 'credit-card'], ['Plans', 'layers'],
        ] as [Tab, keyof typeof Feather.glyphMap][]).map(([name, icon]) => (
          <Pressable key={name} onPress={() => setTab(name)} style={styles.tabItem}>
            <Feather name={icon} size={19} color={tab === name ? colors.green : colors.muted} />
            <Text style={[styles.tabLabel, tab === name && styles.tabLabelActive]}>{name}</Text>
          </Pressable>
        ))}
      </View>
      <EntryModal
        visible={modal !== null}
        type={modal}
        form={form}
        setForm={setForm}
        saving={saving}
        members={members}
        plans={plans}
        consent={consent}
        setConsent={setConsent}
        gymName={dashboard?.gymName ?? ''}
        onClose={() => setModal(null)}
        onSubmit={submitModal}
      />
      <MembershipModal
        member={membershipMember}
        plans={plans}
        onClose={() => setMembershipMember(null)}
        onError={(e) => setError(errorMessage(e))}
        onSaved={reload}
      />
    </SafeAreaView>
  );
}

function DashboardScreen({ dashboard, whatsappStatus, onNavigate }: {
  dashboard: Dashboard | null;
  whatsappStatus: WhatsAppStatus | null;
  onNavigate: (tab: Tab) => void;
}) {
  const currency = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  return <>
    <Text style={styles.eyebrow}>OVERVIEW · {today.toUpperCase()}</Text>
    <Text style={styles.heading}>Your gym, at a glance.</Text>
    <Text style={styles.subtitle}>Here’s what’s happening today.</Text>
    {whatsappStatus && (!whatsappStatus.configured || whatsappStatus.failed > 0) && (
      <View style={styles.integrationNotice}>
        <Feather name="message-circle" size={17} color={colors.orange} />
        <Text style={styles.integrationNoticeText}>
          {!whatsappStatus.configured
            ? 'WhatsApp is not configured. Add the Cloud API credentials and approved templates on the server.'
            : `${whatsappStatus.failed} WhatsApp message${whatsappStatus.failed === 1 ? '' : 's'} failed. Check the server delivery logs.`}
        </Text>
      </View>
    )}
    <View style={styles.heroCard}>
      <View style={styles.heroTop}><Text style={styles.heroLabel}>MONTHLY REVENUE</Text><View style={styles.heroIcon}><Feather name="trending-up" size={17} color="#AEE3BD" /></View></View>
      <Text style={styles.heroAmount}>{currency(dashboard?.monthlyRevenue ?? 0)}</Text>
      <Text style={styles.heroHint}>Collected this month</Text>
      <View style={styles.heroDivider} />
      <View style={styles.heroFooter}><Text style={styles.heroHint}>Today’s check-ins</Text><Text style={styles.heroFootValue}>{dashboard?.todayAttendance ?? 0}</Text></View>
    </View>
    <View style={styles.metricGrid}>
      <Metric icon="users" label="Total members" value={dashboard?.totalMembers ?? 0} />
      <Metric icon="user-check" label="Active members" value={dashboard?.activeMembers ?? 0} />
      <Metric icon="clock" label="Expiring soon" value={dashboard?.expiringSoon ?? 0} accent />
      <Metric icon="activity" label="Check-ins today" value={dashboard?.todayAttendance ?? 0} />
    </View>
    <SectionTitle title="Needs your attention" action="Members" onAction={() => onNavigate('Members')} />
    <View style={styles.panel}>
      {(dashboard?.upcomingExpiries ?? []).slice(0, 3).map((member, index) => {
        const membership = member.memberships[0];
        return <View key={member.id} style={[styles.listRow, index > 0 && styles.rowBorder]}>
          <Avatar name={member.fullName} />
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{member.fullName}</Text><Text style={styles.rowSub}>{membership?.plan.name ?? 'Membership'} · expires {formatDate(membership?.endDate)}</Text></View>
          <Feather name="chevron-right" size={17} color={colors.muted} />
        </View>;
      })}
      {!dashboard?.upcomingExpiries?.length && <Empty label="No memberships expiring soon" />}
    </View>
    <SectionTitle title="Recent payments" action="See all" onAction={() => onNavigate('Payments')} />
    <View style={styles.panel}>
      {(dashboard?.recentPayments ?? []).slice(0, 3).map((payment, index) => (
        <View key={payment.id} style={[styles.listRow, index > 0 && styles.rowBorder]}>
          <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}><Feather name="arrow-down-left" size={16} color={colors.green} /></View>
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{payment.member.fullName}</Text><Text style={styles.rowSub}>{formatDate(payment.paidAt)} · {payment.status === 'VOID' ? 'Voided' : payment.method.replace('_', ' ')}</Text></View>
          <Text style={[styles.money, payment.status === 'VOID' && styles.inactiveText]}>{currency(payment.amount)}</Text>
        </View>
      ))}
      {!dashboard?.recentPayments?.length && <Empty label="Payments will appear here" />}
    </View>
    <Pressable onPress={() => onNavigate('Attendance')} style={styles.quickAction}><View style={styles.quickIcon}><Feather name="user-plus" size={18} color={colors.green} /></View><View style={styles.rowMain}><Text style={styles.rowTitle}>Member check-in</Text><Text style={styles.rowSub}>Record today’s attendance</Text></View><Feather name="arrow-up-right" size={18} color={colors.green} /></Pressable>
  </>;
}

function MembersScreen({ members, search, setSearch, onAdd, onEdit, onManageMemberships, onToggleStatus, onCheckIn, onConsentChange }: {
  members: Member[];
  search: string;
  setSearch: (value: string) => void;
  onAdd: () => void;
  onEdit: (member: Member) => void;
  onManageMemberships: (member: Member) => void;
  onToggleStatus: (member: Member) => void;
  onCheckIn: (id: string) => void;
  onConsentChange: (member: Member) => void;
}) {
  return <>
    <Text style={styles.eyebrow}>GYM DIRECTORY</Text><Text style={styles.heading}>Members</Text>
    <View style={styles.searchBox}><Feather name="search" size={17} color={colors.muted} /><TextInput value={search} onChangeText={setSearch} placeholder="Search name or phone" placeholderTextColor="#A0AAA4" style={styles.searchInput} /></View>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{members.length} members</Text><Button title="+ Add member" onPress={onAdd} compact /></View>
    <View style={styles.panel}>{members.map((member, i) => <View key={member.id} style={[styles.memberEntry, i > 0 && styles.rowBorder]}>
      <View style={styles.memberInfo}>
        <Avatar name={member.fullName} />
        <View style={styles.rowMain}>
          <Text style={styles.rowTitle}>{member.fullName}</Text>
          <Text style={styles.rowSub}>{member.phone} · {member.memberships?.[0]?.plan.name ?? 'No active plan'}</Text>
          <Pressable onPress={() => onConsentChange(member)} accessibilityRole="button" disabled={member.status === 'INACTIVE'}>
            <Text style={[styles.rowSub, member.whatsappConsent ? styles.consentEnabled : styles.consentDisabled]}>
              {member.whatsappConsent ? 'WhatsApp updates on · tap to stop' : member.status === 'INACTIVE' ? 'Reactivate to manage WhatsApp updates' : 'WhatsApp updates off · tap after opt-in'}
            </Text>
          </Pressable>
        </View>
      </View>
      <View style={styles.memberActions}>
        <IconAction icon="eye" label={`View ${member.fullName}`} onPress={() => Alert.alert(
          member.fullName,
          [
            `Phone: ${member.phone}`,
            `Email: ${member.email || 'Not provided'}`,
            `Status: ${member.status}`,
            `Joined: ${formatDate(member.joinedAt)}`,
            `Active plan: ${member.memberships?.[0]?.plan.name ?? 'None'}`,
          ].join('\n'),
        )} />
        <IconAction icon="layers" label={`Manage memberships for ${member.fullName}`} onPress={() => onManageMemberships(member)} />
        <IconAction icon="edit-2" label={`Edit ${member.fullName}`} onPress={() => onEdit(member)} />
        <IconAction
          icon={member.status === 'ACTIVE' ? 'user-x' : 'user-check'}
          label={member.status === 'ACTIVE' ? `Deactivate ${member.fullName}` : `Reactivate ${member.fullName}`}
          color={member.status === 'ACTIVE' ? colors.red : colors.green}
          onPress={() => onToggleStatus(member)}
        />
        {member.status === 'ACTIVE' && <IconAction icon="user-plus" label={`Check in ${member.fullName}`} onPress={() => onCheckIn(member.id)} />}
      </View>
    </View>)}{members.length === 0 && <Empty label="No members yet. Add your first member." />}</View>
  </>;
}

function AttendanceScreen({ rows, date, onDateChange, members, onCheckIn, onEdit, onVoid }: {
  rows: Attendance[];
  date: string;
  onDateChange: (date: string) => void;
  members: Member[];
  onCheckIn: (id: string) => void;
  onEdit: (row: Attendance) => void;
  onVoid: (row: Attendance) => void;
}) {
  const checkedMemberIds = new Set(rows.filter((row) => row.status === 'PRESENT').map((row) => row.memberId));
  const isToday = date === new Date().toISOString().slice(0, 10);
  return <>
    <Text style={styles.eyebrow}>FRONT DESK</Text><Text style={styles.heading}>Attendance</Text>
    <View style={styles.searchBox}>
      <Feather name="calendar" size={17} color={colors.muted} />
      <TextInput value={date} onChangeText={onDateChange} placeholder="YYYY-MM-DD" placeholderTextColor="#A0AAA4" style={styles.searchInput} autoCapitalize="none" />
      <Pressable onPress={() => onDateChange(new Date().toISOString().slice(0, 10))}><Text style={styles.sectionAction}>Today</Text></Pressable>
    </View>
    {!isValidDateInput(date) && <Text style={styles.error}>Enter a valid date in YYYY-MM-DD format.</Text>}
    <Text style={styles.subtitle}>{rows.filter((row) => row.status === 'PRESENT').length} check-ins · {date || 'Select a date'} (UTC)</Text>
    <SectionTitle title="Today’s activity" />
    <View style={styles.panel}>{rows.map((row, i) => <View key={row.id} style={[styles.activityEntry, i > 0 && styles.rowBorder]}>
      <View style={styles.activityInfo}>
        <View style={[styles.roundIcon, { backgroundColor: row.status === 'PRESENT' ? colors.mint : '#FCE9E7' }]}><Feather name={row.status === 'PRESENT' ? 'check' : 'slash'} size={16} color={row.status === 'PRESENT' ? colors.green : colors.red} /></View>
        <View style={styles.rowMain}>
          <Text style={styles.rowTitle}>{row.member.fullName}</Text>
          <Text style={styles.rowSub}>{new Date(row.checkedInAt).toLocaleString('en-IN')} · {row.status === 'PRESENT' ? 'Checked in' : 'Voided'}</Text>
        </View>
      </View>
      <View style={styles.rowActions}>
        <IconAction icon="eye" label={`View attendance for ${row.member.fullName}`} onPress={() => Alert.alert(
          'Attendance details',
          `Member: ${row.member.fullName}\nChecked in: ${new Date(row.checkedInAt).toLocaleString('en-IN')}\nStatus: ${row.status}`,
        )} />
        <IconAction icon="edit-2" label={`Edit attendance for ${row.member.fullName}`} onPress={() => onEdit(row)} />
        {row.status === 'PRESENT' && <IconAction icon="trash-2" label={`Delete attendance for ${row.member.fullName}`} color={colors.red} onPress={() => onVoid(row)} />}
      </View>
    </View>)}{rows.length === 0 && <Empty label="No check-ins recorded today" />}</View>
    {isToday && <><SectionTitle title="Quick check-in" />
    <View style={styles.panel}>{members.filter((m) => m.status === 'ACTIVE' && !checkedMemberIds.has(m.id)).map((member, i) => <View key={member.id} style={[styles.listRow, i > 0 && styles.rowBorder]}>
      <Avatar name={member.fullName} /><View style={styles.rowMain}><Text style={styles.rowTitle}>{member.fullName}</Text><Text style={styles.rowSub}>{member.phone}</Text></View><Pressable onPress={() => onCheckIn(member.id)} style={styles.checkButton}><Text style={styles.checkButtonText}>Check in</Text></Pressable>
    </View>)}</View></>}
  </>;
}

function PaymentsScreen({ payments, members, plans, gatewayOrder, onAdd, onEdit, onVoid, onCreatePaymentLink, onOpenCheckout, onCheckPayment }: {
  payments: Payment[];
  members: Member[];
  plans: Plan[];
  gatewayOrder: GatewayPaymentOrder | null;
  onAdd: () => void;
  onEdit: (payment: Payment) => void;
  onVoid: (payment: Payment) => void;
  onCreatePaymentLink: () => void;
  onOpenCheckout: (order: GatewayPaymentOrder) => void;
  onCheckPayment: () => void;
}) {
  const total = useMemo(() => payments.reduce((sum, payment) => sum + (payment.status === 'RECORDED' ? payment.amount : 0), 0), [payments]);
  const canCreatePaymentLink = members.some((member) => member.status === 'ACTIVE') && plans.some((plan) => plan.isActive);
  return <>
    <Text style={styles.eyebrow}>REVENUE</Text><Text style={styles.heading}>Payments</Text>
    <View style={styles.heroCard}><Text style={styles.heroLabel}>RECORDED PAYMENTS</Text><Text style={styles.heroAmount}>₹{total.toLocaleString('en-IN')}</Text><Text style={styles.heroHint}>{payments.length} transactions</Text></View>
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>Transactions</Text>
      <View style={styles.paymentActions}>
        <Button title="Pay online" onPress={onCreatePaymentLink} compact disabled={!canCreatePaymentLink} />
        <Button title="+ Record" onPress={onAdd} compact disabled={!members.length} />
      </View>
    </View>
    {gatewayOrder && <View style={styles.gatewayPanel}>
      <Text style={styles.heroLabel}>RAZORPAY PAYMENT · {gatewayOrder.status}</Text>
      <Text style={styles.rowTitle}>{gatewayOrder.memberName} · {gatewayOrder.planName}</Text>
      <Text style={styles.rowSub}>₹{gatewayOrder.amount.toLocaleString('en-IN')} · {gatewayOrder.currency}</Text>
      {gatewayOrder.status === 'PENDING' && <View style={styles.paymentActions}>
        <Button title="Open checkout" onPress={() => onOpenCheckout(gatewayOrder)} compact disabled={!gatewayOrder.checkoutUrl} />
        <Button title="Check status" onPress={onCheckPayment} compact />
      </View>}
      {gatewayOrder.status === 'PAID' && <Text style={styles.consentEnabled}>Payment verified and membership activated.</Text>}
      {gatewayOrder.status !== 'PENDING' && gatewayOrder.status !== 'PAID' && (
        <Text style={styles.consentDisabled}>This payment link is {gatewayOrder.status.toLowerCase()}. Create a new link to retry.</Text>
      )}
    </View>}
    <View style={styles.panel}>{payments.map((payment, i) => <View key={payment.id} style={[styles.activityEntry, i > 0 && styles.rowBorder]}>
      <View style={styles.activityInfo}>
        <View style={[styles.roundIcon, { backgroundColor: payment.status === 'RECORDED' ? colors.mint : '#FCE9E7' }]}><Feather name={payment.status === 'RECORDED' ? 'arrow-down-left' : 'slash'} size={16} color={payment.status === 'RECORDED' ? colors.green : colors.red} /></View>
        <View style={styles.rowMain}><Text style={styles.rowTitle}>{payment.member.fullName}</Text><Text style={styles.rowSub}>{formatDate(payment.paidAt)} · {payment.status === 'VOID' ? 'Voided' : payment.method.replace('_', ' ')}</Text></View>
        <Text style={[styles.money, payment.status === 'VOID' && styles.inactiveText]}>₹{payment.amount.toLocaleString('en-IN')}</Text>
      </View>
      <View style={styles.rowActions}>
        <IconAction icon="eye" label={`View payment for ${payment.member.fullName}`} onPress={() => Alert.alert(
          'Payment details',
          [
            `Member: ${payment.member.fullName}`,
            `Amount: ₹${payment.amount.toLocaleString('en-IN')}`,
            `Method: ${payment.method.replace('_', ' ')}`,
            `Date: ${new Date(payment.paidAt).toLocaleString('en-IN')}`,
            `Status: ${payment.status}`,
            payment.paymentOrderId ? 'Settled by Razorpay; edits and voiding are locked.' : '',
          ].filter(Boolean).join('\n'),
        )} />
        {payment.status === 'RECORDED' && !payment.paymentOrderId && <>
          <IconAction icon="edit-2" label={`Edit payment for ${payment.member.fullName}`} onPress={() => onEdit(payment)} />
          <IconAction icon="trash-2" label={`Delete payment for ${payment.member.fullName}`} color={colors.red} onPress={() => onVoid(payment)} />
        </>}
      </View>
    </View>)}{payments.length === 0 && <Empty label="No payments recorded yet" />}</View>
  </>;
}

function PlansScreen({ plans, onAdd, onEdit, onToggleStatus }: {
  plans: Plan[];
  onAdd: () => void;
  onEdit: (plan: Plan) => void;
  onToggleStatus: (plan: Plan) => void;
}) {
  return <>
    <Text style={styles.eyebrow}>MEMBERSHIPS</Text><Text style={styles.heading}>Plans</Text>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Your membership plans</Text><Button title="+ Add plan" onPress={onAdd} compact /></View>
    {plans.map((plan) => <View key={plan.id} style={styles.planCard}><View style={styles.planHeader}><View style={styles.planIcon}><Feather name="layers" size={17} color={colors.green} /></View><Text style={styles.planDuration}>{plan.durationDays} DAYS</Text></View><Text style={styles.planName}>{plan.name}</Text><Text style={styles.rowSub}>{plan.description || 'Flexible gym membership'}</Text><View style={styles.planFooter}><Text style={styles.planPrice}>₹{plan.price.toLocaleString('en-IN')}<Text style={styles.planPer}> / plan</Text></Text><View style={styles.rowActions}>
      <IconAction icon="eye" label={`View ${plan.name}`} onPress={() => Alert.alert(
        plan.name,
        `Duration: ${plan.durationDays} days\nPrice: ₹${plan.price.toLocaleString('en-IN')}\nDescription: ${plan.description || 'Flexible gym membership'}\nStatus: ${plan.isActive ? 'Active' : 'Archived'}`,
      )} />
      <IconAction icon="edit-2" label={`Edit ${plan.name}`} onPress={() => onEdit(plan)} />
      <IconAction
        icon={plan.isActive ? 'trash-2' : 'rotate-ccw'}
        label={plan.isActive ? `Delete ${plan.name}` : `Reactivate ${plan.name}`}
        color={plan.isActive ? colors.red : colors.green}
        onPress={() => onToggleStatus(plan)}
      />
      <Text style={plan.isActive ? styles.activeText : styles.inactiveText}>{plan.isActive ? 'Active' : 'Inactive'}</Text>
    </View></View></View>)}
    {plans.length === 0 && <View style={styles.panel}><Empty label="Create a plan to start memberships" /></View>}
  </>;
}

function EntryModal({ visible, type, form, setForm, members, plans, consent, setConsent, gymName, saving, onClose, onSubmit }: {
  visible: boolean;
  type: 'member' | 'editMember' | 'plan' | 'editPlan' | 'payment' | 'editPayment' | 'onlinePayment' | 'editAttendance' | null;
  form: Record<string, string>;
  setForm: (v: Record<string, string>) => void; members: Member[]; plans: Plan[]; consent: boolean;
  setConsent: (v: boolean) => void; gymName: string; saving: boolean; onClose: () => void; onSubmit: () => void;
}) {
  const [memberIndex, setMemberIndex] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<Payment['method']>('UPI');
  useEffect(() => {
    if (type === 'payment' && members.length && !form.memberId) {
      setForm({ memberId: members[0].id, amount: '' });
    }
    if (type === 'onlinePayment' && (!form.memberId || !form.planId)) {
      setForm({
        ...form,
        memberId: members.find((member) => member.status === 'ACTIVE')?.id ?? '',
        planId: plans.find((plan) => plan.isActive)?.id ?? '',
      });
    }
    if (type === 'editPayment' && form.method) setPaymentMethod(form.method as Payment['method']);
    setMemberIndex(0);
    if (type !== 'editPayment') setPaymentMethod('UPI');
  // The form is initialized when its modal opens, not when each form field changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);
  const title = type === 'member' ? 'Add member'
    : type === 'editMember' ? 'Edit member'
      : type === 'plan' ? 'Create a plan'
        : type === 'editPlan' ? 'Edit plan'
      : type === 'onlinePayment' ? 'Pay online'
        : type === 'editPayment' ? 'Edit payment'
          : type === 'editAttendance' ? 'Edit attendance'
        : 'Record payment';
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.modalShade} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.modalCard}>
        <View style={styles.modalHeader}><Text style={styles.title}>{title}</Text><Pressable onPress={onClose}><Feather name="x" size={22} color={colors.muted} /></Pressable></View>
        {(type === 'member' || type === 'editMember') && <>
          <Field label="Full name" value={form.fullName ?? ''} onChangeText={(v) => setForm({ ...form, fullName: v })} />
          <Field label="Mobile number" value={form.phone ?? ''} onChangeText={(v) => setForm({ ...form, phone: v })} keyboardType="phone-pad" />
          <Field label="Email (optional)" value={form.email ?? ''} onChangeText={(v) => setForm({ ...form, email: v })} keyboardType="email-address" autoCapitalize="none" />
          {type === 'member' && plans.filter((plan) => plan.isActive).length > 0 && <>
            <Text style={[styles.fieldLabel, { marginTop: 16 }]}>MEMBERSHIP PLAN (OPTIONAL)</Text>
            <View style={styles.methods}>{plans.filter((plan) => plan.isActive).map((plan) => <Pressable key={plan.id} onPress={() => setForm({ ...form, planId: form.planId === plan.id ? '' : plan.id, paidAmount: form.planId === plan.id ? '' : String(plan.price), paymentMethod: 'UPI' })} style={[styles.choice, form.planId === plan.id && styles.choiceActive]}><Text style={[styles.choiceText, form.planId === plan.id && styles.choiceTextActive]}>{plan.name} · ₹{plan.price}</Text></Pressable>)}</View>
            {!!form.planId && <>
              <Field label="Amount paid (optional)" value={form.paidAmount ?? ''} onChangeText={(v) => setForm({ ...form, paidAmount: v })} keyboardType="decimal-pad" />
              {!!form.paidAmount && <>
                <Text style={styles.fieldLabel}>PAYMENT METHOD</Text>
                <View style={styles.methods}>{(['UPI', 'CASH', 'CARD', 'BANK_TRANSFER'] as Payment['method'][]).map((method) => (
                  <Pressable key={method} onPress={() => setForm({ ...form, paymentMethod: method })} style={[styles.choice, (form.paymentMethod || 'UPI') === method && styles.choiceActive]}>
                    <Text style={[styles.choiceText, (form.paymentMethod || 'UPI') === method && styles.choiceTextActive]}>{method.replace('_', ' ')}</Text>
                  </Pressable>
                ))}</View>
              </>}
              <Text style={styles.helper}>An active membership starts today. Leave payment blank if it will be recorded later.</Text>
            </>}
          </>}
          {type === 'member' && <>
            <Pressable style={styles.consentRow} onPress={() => setConsent(!consent)}><View style={[styles.checkbox, consent && styles.checkboxOn]}>{consent && <Feather name="check" size={13} color={colors.white} />}</View><Text style={styles.consentText}>I agree to receive payment, attendance, and membership updates from {gymName || 'this gym'} by WhatsApp and can opt out at any time.</Text></Pressable>
            <Text style={styles.helper}>Record consent only after the member has explicitly opted in. Approved utility templates are used.</Text>
          </>}
        </>}
        {(type === 'plan' || type === 'editPlan') && <>
          <Field label="Plan name" value={form.name ?? ''} onChangeText={(v) => setForm({ ...form, name: v })} />
          <Field label="Duration (days)" value={form.durationDays ?? ''} onChangeText={(v) => setForm({ ...form, durationDays: v })} keyboardType="number-pad" />
          <Field label="Price (₹)" value={form.price ?? ''} onChangeText={(v) => setForm({ ...form, price: v })} keyboardType="decimal-pad" />
          <Field label="Description (optional)" value={form.description ?? ''} onChangeText={(v) => setForm({ ...form, description: v })} />
        </>}
        {(type === 'payment' || type === 'editPayment') && <>
          {type === 'payment' && <Text style={styles.fieldLabel}>MEMBER</Text>}
          {type === 'payment' &&
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.choiceScroll}>{members.map((member, index) => <Pressable key={member.id} onPress={() => { setMemberIndex(index); setForm({ ...form, memberId: member.id }); }} style={[styles.choice, memberIndex === index && styles.choiceActive]}><Text style={[styles.choiceText, memberIndex === index && styles.choiceTextActive]}>{member.fullName}</Text></Pressable>)}</ScrollView>
          }
          <Field label="Amount (₹)" value={form.amount ?? ''} onChangeText={(v) => setForm({ ...form, amount: v })} keyboardType="decimal-pad" />
          <Text style={styles.fieldLabel}>PAYMENT METHOD</Text>
          <View style={styles.methods}>{(['UPI', 'CASH', 'CARD', 'BANK_TRANSFER'] as Payment['method'][]).map((method) => <Pressable key={method} onPress={() => { setPaymentMethod(method); setForm({ ...form, method }); }} style={[styles.choice, paymentMethod === method && styles.choiceActive]}><Text style={[styles.choiceText, paymentMethod === method && styles.choiceTextActive]}>{method.replace('_', ' ')}</Text></Pressable>)}</View>
        </>}
        {type === 'onlinePayment' && <>
          <Text style={styles.fieldLabel}>MEMBER</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.choiceScroll}>
            {members.filter((member) => member.status === 'ACTIVE').map((member) => (
              <Pressable key={member.id} onPress={() => setForm({ ...form, memberId: member.id })} style={[styles.choice, form.memberId === member.id && styles.choiceActive]}>
                <Text style={[styles.choiceText, form.memberId === member.id && styles.choiceTextActive]}>{member.fullName}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Text style={styles.fieldLabel}>MEMBERSHIP PLAN</Text>
          <View style={styles.methods}>
            {plans.filter((plan) => plan.isActive).map((plan) => (
              <Pressable key={plan.id} onPress={() => setForm({ ...form, planId: plan.id })} style={[styles.choice, form.planId === plan.id && styles.choiceActive]}>
                <Text style={[styles.choiceText, form.planId === plan.id && styles.choiceTextActive]}>{plan.name} · ₹{plan.price.toLocaleString('en-IN')}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.helper}>The server sets the price and activates the membership only after Razorpay verifies payment. Test mode is enabled by default.</Text>
        </>}
        {type === 'editAttendance' && <Field label="Check-in time (ISO date/time)" value={form.checkedInAt ?? ''} onChangeText={(v) => setForm({ ...form, checkedInAt: v })} />}
        <Button
          title={saving ? 'Saving…' : type === 'member' ? 'Save member'
            : type === 'editMember' ? 'Update member'
              : type === 'plan' ? 'Save plan'
                : type === 'editPlan' ? 'Update plan'
                  : type === 'onlinePayment' ? 'Create secure link'
                    : type === 'editPayment' ? 'Update payment'
                      : type === 'editAttendance' ? 'Update check-in'
                        : 'Save payment'}
          onPress={onSubmit}
          disabled={saving || (type === 'onlinePayment' && (!form.memberId || !form.planId))}
        />
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function MembershipModal({ member, plans, onClose, onError, onSaved }: {
  member: Member | null;
  plans: Plan[];
  onClose: () => void;
  onError: (error: unknown) => void;
  onSaved: () => Promise<void>;
}) {
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Membership | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [paymentMethod, setPaymentMethod] = useState<Payment['method']>('UPI');
  const mutationLock = useRef(false);
  const activePlans = plans.filter((plan) => plan.isActive);

  useEffect(() => {
    if (!member) return;
    let active = true;
    setMemberships([]);
    setForm({});
    setEditing(null);
    setLoading(true);
    api.memberships(member.id)
      .then((result) => { if (active) setMemberships(result); })
      .catch((error: unknown) => { if (active) onError(error); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [member?.id]);

  const reloadMemberships = async () => {
    if (!member) return;
    setMemberships(await api.memberships(member.id));
  };

  const saveMembership = async () => {
    if (!member || mutationLock.current) return;
    mutationLock.current = true;
    setSaving(true);
    try {
      if (editing) {
        await api.updateMembership(editing.id, {
          ...(form.planId ? { planId: form.planId } : {}),
          startDate: form.startDate,
          endDate: form.endDate,
        });
      } else {
        if (!form.planId) throw new Error('Choose an active plan.');
        await api.createMembership(member.id, {
          planId: form.planId,
          ...(form.paidAmount ? { paidAmount: Number(form.paidAmount), paymentMethod } : {}),
        });
      }
      setEditing(null);
      setForm({});
      setPaymentMethod('UPI');
      await reloadMemberships();
      await onSaved();
    } catch (error) {
      onError(error);
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  };

  const editMembership = (membership: Membership) => {
    setEditing(membership);
    setForm({
      startDate: toDateInput(membership.startDate),
      endDate: toDateInput(membership.endDate),
    });
  };

  const renewMembership = (membership: Membership) => {
    setEditing(null);
    setForm({
      planId: activePlans.some((plan) => plan.id === membership.planId) ? membership.planId : '',
    });
  };

  const changeMembershipStatus = (membership: Membership) => {
    const reactivate = membership.status === 'CANCELLED';
    Alert.alert(
      reactivate ? 'Reactivate membership?' : 'Cancel membership?',
      reactivate
        ? 'This membership will be active again for its saved dates.'
        : 'The membership record will be kept in history.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: reactivate ? 'Reactivate' : 'Cancel membership',
          style: reactivate ? 'default' : 'destructive',
          onPress: () => {
            const action = reactivate
              ? api.updateMembership(membership.id, { status: 'ACTIVE' })
              : api.cancelMembership(membership.id);
            void action
              .then(async () => { await reloadMemberships(); await onSaved(); })
              .catch(onError);
          },
        },
      ],
    );
  };

  return <Modal visible={member !== null} transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.modalShade} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.modalCard, { maxHeight: '90%' }]}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <View style={styles.modalHeader}>
            <Text style={styles.title}>Memberships · {member?.fullName}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close memberships">
              <Feather name="x" size={22} color={colors.muted} />
            </Pressable>
          </View>
          {loading ? <ActivityIndicator color={colors.green} /> : memberships.length === 0
            ? <Empty label="No memberships yet" />
            : <View style={styles.panel}>{memberships.map((membership, index) => {
              const expired = membership.status === 'EXPIRED'
                || (membership.status === 'CANCELLED' && toDateInput(membership.endDate) < new Date().toISOString().slice(0, 10));
              const canReactivate = membership.status === 'CANCELLED' && !expired;
              return <View key={membership.id} style={[styles.listRow, index > 0 && styles.rowBorder]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{membership.plan.name}</Text>
                  <Text style={styles.rowSub}>
                    {formatMembershipDate(membership.startDate)} – {formatMembershipDate(membership.endDate)} · {membership.status.toLowerCase()}
                  </Text>
                </View>
                <View style={styles.rowActions}>
                  {expired && <Pressable onPress={() => renewMembership(membership)} style={styles.checkButton}>
                    <Text style={styles.checkButtonText}>Renew</Text>
                  </Pressable>}
                  <Pressable onPress={() => editMembership(membership)} style={styles.rowAction} accessibilityRole="button" accessibilityLabel={`Edit ${membership.plan.name} membership`}>
                    <Feather name="edit-2" size={14} color={colors.green} />
                  </Pressable>
                  {membership.status === 'ACTIVE' && <Pressable onPress={() => changeMembershipStatus(membership)} style={styles.rowAction} accessibilityRole="button" accessibilityLabel="Cancel membership">
                    <Feather name="x" size={15} color={colors.red} />
                  </Pressable>}
                  {canReactivate && <Pressable onPress={() => changeMembershipStatus(membership)} style={styles.rowAction} accessibilityRole="button" accessibilityLabel="Reactivate membership">
                    <Feather name="rotate-ccw" size={15} color={colors.green} />
                  </Pressable>}
                </View>
              </View>;
            })}</View>}

          <SectionTitle title={editing ? 'Edit membership' : 'Add or renew membership'} />
          {member?.status !== 'ACTIVE' && !editing
            ? <Empty label="Reactivate this member before assigning a membership." />
            : activePlans.length === 0 && !editing
              ? <Empty label="Create an active plan before assigning a membership." />
              : <>
                <Text style={styles.fieldLabel}>PLAN</Text>
                <View style={styles.methods}>{activePlans.map((plan) => (
                  <Pressable key={plan.id} onPress={() => setForm({ ...form, planId: plan.id })} style={[styles.choice, form.planId === plan.id && styles.choiceActive]}>
                    <Text style={[styles.choiceText, form.planId === plan.id && styles.choiceTextActive]}>{plan.name} · ₹{plan.price.toLocaleString('en-IN')}</Text>
                  </Pressable>
                ))}</View>
                {editing ? <>
                  <Text style={styles.helper}>Leave the plan unchanged by not selecting another plan.</Text>
                  <Field label="Start date (YYYY-MM-DD)" value={form.startDate ?? ''} onChangeText={(value) => setForm({ ...form, startDate: value })} placeholder="YYYY-MM-DD" autoCapitalize="none" />
                  <Field label="End date (YYYY-MM-DD)" value={form.endDate ?? ''} onChangeText={(value) => setForm({ ...form, endDate: value })} placeholder="YYYY-MM-DD" autoCapitalize="none" />
                </> : <>
                  <Text style={styles.helper}>Renewals begin after the current active membership ends.</Text>
                  <Field label="Amount paid (optional)" value={form.paidAmount ?? ''} onChangeText={(value) => setForm({ ...form, paidAmount: value })} keyboardType="decimal-pad" />
                  {!!form.paidAmount && <View style={styles.methods}>{(['UPI', 'CASH', 'CARD', 'BANK_TRANSFER'] as Payment['method'][]).map((method) => (
                    <Pressable key={method} onPress={() => setPaymentMethod(method)} style={[styles.choice, paymentMethod === method && styles.choiceActive]}>
                      <Text style={[styles.choiceText, paymentMethod === method && styles.choiceTextActive]}>{method.replace('_', ' ')}</Text>
                    </Pressable>
                  ))}</View>}
                </>}
                <Button
                  title={saving ? 'Saving…' : editing ? 'Save membership' : 'Add membership'}
                  onPress={() => { void saveMembership(); }}
                  disabled={saving || (!editing && !form.planId)}
                />
                {editing && <Pressable onPress={() => { setEditing(null); setForm({}); }}>
                  <Text style={styles.switchAuth}>Cancel editing</Text>
                </Pressable>}
              </>}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { label, ...inputProps } = props;
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label.toUpperCase()}</Text><TextInput {...inputProps} style={styles.input} placeholderTextColor="#A0AAA4" /></View>;
}

function Button({ title, onPress, compact = false, disabled = false }: { title: string; onPress: () => void; compact?: boolean; disabled?: boolean }) {
  return <Pressable disabled={disabled} onPress={onPress} style={[styles.button, compact && styles.buttonCompact, disabled && styles.buttonDisabled]}><Text style={[styles.buttonText, compact && styles.buttonTextCompact]}>{title}</Text></Pressable>;
}

function IconAction({ icon, label, onPress, color = colors.green }: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  onPress: () => void;
  color?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.rowAction}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
    >
      <Feather name={icon} size={15} color={color} />
    </Pressable>
  );
}

function Metric({ icon, label, value, accent = false }: { icon: keyof typeof Feather.glyphMap; label: string; value: number; accent?: boolean }) {
  return <View style={styles.metricCard}><View style={[styles.metricIcon, accent && { backgroundColor: '#FFF2E3' }]}><Feather name={icon} size={16} color={accent ? colors.orange : colors.green} /></View><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>;
}
function Avatar({ name }: { name: string }) {
  const initials = name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  return <View style={styles.avatarMember}><Text style={styles.avatarMemberText}>{initials}</Text></View>;
}
function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{title}</Text>{action && <Pressable onPress={onAction}><Text style={styles.sectionAction}>{action}  ›</Text></Pressable>}</View>;
}
function Empty({ label }: { label: string }) { return <View style={styles.empty}><Text style={styles.emptyText}>{label}</Text></View>; }
function formatDate(value?: string) { return value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—'; }
function toLocalDateTimeInput(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
function toDateInput(value: string) {
  return new Date(value).toISOString().slice(0, 10);
}
function isValidDateInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function formatMembershipDate(value: string) {
  return new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
function errorMessage(error: unknown) { return error instanceof Error ? error.message : 'Something went wrong.'; }

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.canvas },
  authScreen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 24 },
  authKeyboard: { flex: 1 },
  authContent: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.canvas },
  brandMark: { width: 52, height: 52, borderRadius: 16, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginBottom: 12 },
  brand: { textAlign: 'center', fontSize: 28, fontWeight: '800', color: colors.ink, letterSpacing: -1 },
  authSubtitle: { textAlign: 'center', color: colors.muted, marginTop: 6, marginBottom: 30, fontSize: 14 },
  authCard: { backgroundColor: colors.white, borderRadius: 22, padding: 22, borderWidth: 1, borderColor: colors.line },
  title: { fontSize: 21, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  subtitle: { color: colors.muted, fontSize: 14, marginTop: 6, marginBottom: 20 },
  authFootnote: { textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: 24 },
  switchAuth: { textAlign: 'center', color: colors.green, fontWeight: '600', fontSize: 13, paddingTop: 18 },
  integrationNotice: { flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: '#FFF4E6', borderRadius: 12, padding: 12, marginTop: 14 },
  integrationNoticeText: { flex: 1, color: '#85561B', fontSize: 11 },
  topbar: { height: 58, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  smallMark: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  brandSmall: { fontSize: 19, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#E5EDE7', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.green, fontSize: 11, fontWeight: '800' },
  content: { flex: 1 },
  contentInner: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 30 },
  eyebrow: { fontSize: 10, letterSpacing: 1.4, color: colors.green, fontWeight: '800', marginBottom: 9 },
  heading: { color: colors.ink, fontSize: 28, fontWeight: '800', letterSpacing: -1.1 },
  heroCard: { backgroundColor: '#123A2B', borderRadius: 20, padding: 20, marginTop: 22, overflow: 'hidden' },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroLabel: { color: '#B6D4C0', fontSize: 10, fontWeight: '800', letterSpacing: 1.15 },
  heroIcon: { width: 30, height: 30, borderRadius: 10, backgroundColor: '#285440', alignItems: 'center', justifyContent: 'center' },
  heroAmount: { color: colors.white, fontSize: 34, fontWeight: '800', letterSpacing: -1, marginTop: 13 },
  heroHint: { color: '#B6D4C0', fontSize: 12, marginTop: 3 },
  heroDivider: { height: 1, backgroundColor: '#365B49', marginTop: 18 },
  heroFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 13 },
  heroFootValue: { color: colors.white, fontWeight: '700', fontSize: 18 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  metricCard: { width: '48%', backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 14 },
  metricIcon: { width: 29, height: 29, borderRadius: 9, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  metricValue: { color: colors.ink, fontSize: 23, fontWeight: '800', marginTop: 12 },
  metricLabel: { color: colors.muted, fontSize: 11, marginTop: 2 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24, marginBottom: 11 },
  sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  paymentActions: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  gatewayPanel: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 15, marginBottom: 14 },
  sectionAction: { color: colors.green, fontSize: 12, fontWeight: '700' },
  panel: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, paddingHorizontal: 14 },
  listRow: { flexDirection: 'row', alignItems: 'center', minHeight: 65, gap: 11, paddingVertical: 10 },
  memberEntry: { paddingVertical: 12 },
  memberInfo: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  memberActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 5, marginTop: 9 },
  activityEntry: { paddingVertical: 12, gap: 8 },
  activityInfo: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.line },
  avatarMember: { width: 38, height: 38, borderRadius: 14, backgroundColor: '#F0EADF', alignItems: 'center', justifyContent: 'center' },
  avatarMemberText: { color: '#795B38', fontSize: 11, fontWeight: '800' },
  rowMain: { flex: 1 },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rowAction: { width: 30, height: 30, borderRadius: 9, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  rowSub: { color: colors.muted, fontSize: 11, marginTop: 4 },
  consentEnabled: { color: colors.green, fontSize: 10, fontWeight: '700', marginTop: 5 },
  consentDisabled: { color: colors.muted, fontSize: 10, marginTop: 5 },
  money: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  roundIcon: { width: 36, height: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingVertical: 22, alignItems: 'center' },
  emptyText: { color: colors.muted, fontSize: 12, textAlign: 'center' },
  quickAction: { marginTop: 14, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, backgroundColor: colors.mint },
  quickIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  tabBar: { backgroundColor: colors.white, borderTopColor: colors.line, borderTopWidth: 1, height: 65, flexDirection: 'row', justifyContent: 'space-around', paddingTop: 8 },
  tabItem: { alignItems: 'center', justifyContent: 'center', minWidth: 58, gap: 3 },
  tabLabel: { color: colors.muted, fontSize: 9, fontWeight: '600' },
  tabLabelActive: { color: colors.green, fontWeight: '800' },
  searchBox: { marginTop: 18, height: 46, borderRadius: 13, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 13 },
  searchInput: { flex: 1, fontSize: 13, color: colors.ink, paddingVertical: 0 },
  button: { minHeight: 48, borderRadius: 13, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 15 },
  buttonCompact: { minHeight: 36, marginTop: 0, borderRadius: 10, paddingHorizontal: 12 },
  buttonDisabled: { opacity: 0.45 },
  buttonText: { color: colors.white, fontSize: 14, fontWeight: '700' },
  buttonTextCompact: { fontSize: 11 },
  checkButton: { backgroundColor: colors.mint, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 9 },
  checkButtonText: { color: colors.green, fontSize: 10, fontWeight: '700' },
  statusPill: { color: colors.green, backgroundColor: colors.mint, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 6, fontSize: 9, fontWeight: '700' },
  planCard: { backgroundColor: colors.white, borderRadius: 17, padding: 17, borderWidth: 1, borderColor: colors.line, marginBottom: 11 },
  planHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  planIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  planDuration: { color: colors.muted, fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  planName: { color: colors.ink, fontWeight: '800', fontSize: 18, marginTop: 14 },
  planFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderColor: colors.line, marginTop: 15, paddingTop: 13 },
  planPrice: { color: colors.ink, fontSize: 20, fontWeight: '800' },
  planPer: { color: colors.muted, fontSize: 11, fontWeight: '500' },
  activeText: { color: colors.green, fontWeight: '700', fontSize: 11 },
  inactiveText: { color: colors.muted, fontSize: 11 },
  logoutLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 23, padding: 10 },
  logoutText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  modalShade: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000066' },
  modalCard: { backgroundColor: colors.canvas, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 32 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 13 },
  field: { marginTop: 13 },
  fieldLabel: { color: colors.muted, fontSize: 9, letterSpacing: 0.9, fontWeight: '800', marginBottom: 7 },
  input: { height: 45, borderRadius: 11, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, paddingHorizontal: 12, color: colors.ink, fontSize: 13 },
  consentRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 16 },
  checkbox: { width: 19, height: 19, borderWidth: 1, borderColor: colors.line, borderRadius: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  checkboxOn: { backgroundColor: colors.green, borderColor: colors.green },
  consentText: { color: colors.ink, fontSize: 11, flex: 1 },
  helper: { color: colors.muted, fontSize: 10, marginTop: 7, marginLeft: 28 },
  choiceScroll: { flexGrow: 0, marginTop: 2, marginBottom: 12 },
  choice: { borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, marginRight: 7 },
  choiceActive: { backgroundColor: colors.mint, borderColor: '#B9D7C2' },
  choiceText: { color: colors.muted, fontSize: 10, fontWeight: '700' },
  choiceTextActive: { color: colors.green },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  error: { color: colors.red, fontSize: 12, marginTop: 9 },
  errorBanner: { backgroundColor: '#FBECEB', paddingVertical: 7, paddingHorizontal: 18 },
});
