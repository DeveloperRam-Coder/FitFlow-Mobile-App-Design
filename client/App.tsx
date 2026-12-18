import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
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
import { api, ApiError, Dashboard, Member, Membership, OwnerProfile, Payment, Plan } from './src/api';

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
  purple: '#7C5CBF',
};

type Tab = 'Home' | 'Members' | 'Payments' | 'Plans' | 'Profile';

export default function App() {
  const [tokenReady, setTokenReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [tab, setTab] = useState<Tab>('Home');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [ownerProfile, setOwnerProfile] = useState<OwnerProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [modal, setModal] = useState<
    'member' | 'editMember' | 'plan' | 'editPlan' | 'payment' | 'editPayment' | null
  >(null);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});
  const [authForm, setAuthForm] = useState({ gymName: '', ownerName: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const memberSearchInitialized = useRef(false);
  const submitLock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [membershipMember, setMembershipMember] = useState<Member | null>(null);

  const reload = useCallback(async () => {
    setError('');
    const [dash, mems, plns, pays, prof] = await Promise.all([
      api.dashboard(), api.members(search), api.plans(), api.payments(),
      api.profile().catch(() => null),
    ]);
    setDashboard(dash);
    setMembers(mems);
    setPlans(plns);
    setPayments(pays);
    if (prof) setOwnerProfile(prof);
  }, [search]);

  useEffect(() => {
    let active = true;
    api.hasSession().then((hasSession) => {
      if (!active) return;
      if (hasSession) {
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
    return () => { active = false; clearTimeout(timer); };
  }, [authenticated, tokenReady, search]);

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
          method: (form.method || 'CASH') as Payment['method'],
        });
      } else if (modal === 'editPayment') {
        await api.updatePayment(form.id ?? '', {
          amount: Number(form.amount),
          method: (form.method || 'CASH') as Payment['method'],
        });
      }
      setModal(null);
      setForm({});
      await reload();
    } catch (e) { setError(errorMessage(e)); }
    finally { submitLock.current = false; setSaving(false); }
  };


  const editMember = (member: Member) => {
    setForm({ id: member.id, fullName: member.fullName, phone: member.phone, email: member.email ?? '' });
    setModal('editMember');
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
    setForm({ id: plan.id, name: plan.name, description: plan.description ?? '', durationDays: String(plan.durationDays), price: String(plan.price) });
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
            const action = activate ? api.updatePlan(plan.id, { isActive: true }) : api.deactivatePlan(plan.id);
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
    Alert.alert('Void payment?', 'The payment will remain in history and be excluded from revenue totals.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Void', style: 'destructive', onPress: () => { void api.voidPayment(payment.id).then(reload).catch((e: Error) => setError(errorMessage(e))); } },
    ]);
  };

  const logout = async () => {
    await api.logout();
    setAuthenticated(false);
    setDashboard(null);
    setOwnerProfile(null);
    setSearch('');
    setMembershipMember(null);
  };

  if (!tokenReady) return <SafeAreaView style={styles.center}><ActivityIndicator color={colors.green} /></SafeAreaView>;

  if (!authenticated) {
    return (
      <SafeAreaView style={styles.authScreen}>
        <StatusBar barStyle="dark-content" />
        <KeyboardAvoidingView style={styles.authKeyboard} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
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
              <Button title={authLoading ? 'Please wait...' : registering ? 'Create account' : 'Sign in'} onPress={() => { void submitAuth(); }} disabled={authLoading} />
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
        <Pressable onPress={() => setTab('Profile')} style={styles.avatar}>
          <Text style={styles.avatarText}>{ownerProfile ? ownerProfile.ownerName.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase() : 'GY'}</Text>
        </Pressable>
      </View>
      {!!error && <Pressable style={styles.errorBanner} onPress={() => setError('')}><Text style={styles.error}>{error}  x</Text></Pressable>}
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
          {tab === 'Home' && <DashboardScreen dashboard={dashboard} onNavigate={setTab} />}
          {tab === 'Members' && (
            <MembersScreen
              members={members} search={search} setSearch={setSearch}
              onAdd={() => { setForm({}); setModal('member'); }}
              onEdit={editMember}
              onManageMemberships={(m) => setMembershipMember(m)}
              onToggleStatus={toggleMemberStatus}
              plans={plans}
            />
          )}
          {tab === 'Payments' && (
            <PaymentsScreen
              payments={payments} members={members}
              onAdd={() => { setForm({}); setModal('payment'); }}
              onEdit={editPayment}
              onVoid={voidPayment}
            />
          )}
          {tab === 'Plans' && <PlansScreen plans={plans} onAdd={() => { setForm({}); setModal('plan'); }} onEdit={editPlan} onToggleStatus={togglePlanStatus} />}
          {tab === 'Profile' && (
            <ProfileScreen
              profile={ownerProfile} dashboard={dashboard} members={members}
              plans={plans} payments={payments}
              onProfileUpdated={(p) => setOwnerProfile(p)}
              onLogout={logout}
            />
          )}
        </ScrollView>
      )}
      <View style={styles.tabBar}>
        {([
          ['Home', 'grid'], ['Members', 'users'], ['Payments', 'credit-card'], ['Plans', 'layers'], ['Profile', 'user'],
        ] as [Tab, keyof typeof Feather.glyphMap][]).map(([name, icon]) => (
          <Pressable key={name} onPress={() => setTab(name)} style={styles.tabItem}>
            <Feather name={icon} size={19} color={tab === name ? colors.green : colors.muted} />
            <Text style={[styles.tabLabel, tab === name && styles.tabLabelActive]}>{name}</Text>
          </Pressable>
        ))}
      </View>
      <EntryModal
        visible={modal !== null} type={modal} form={form} setForm={setForm}
        saving={saving} members={members} plans={plans}
        onClose={() => setModal(null)} onSubmit={submitModal}
      />
      <MembershipModal
        member={membershipMember} plans={plans}
        onClose={() => setMembershipMember(null)}
        onError={(e) => setError(errorMessage(e))}
        onSaved={reload}
      />
    </SafeAreaView>
  );
}

function DashboardScreen({ dashboard, onNavigate }: { dashboard: Dashboard | null; onNavigate: (tab: Tab) => void }) {
  const currency = (n: number) => `\u20b9${n.toLocaleString('en-IN')}`;
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  return <>
    <Text style={styles.eyebrow}>OVERVIEW \u00b7 {today.toUpperCase()}</Text>
    <Text style={styles.heading}>Your gym, at a glance.</Text>
    <Text style={styles.subtitle}>Here's what's happening today.</Text>
    <View style={styles.heroCard}>
      <View style={styles.heroTop}><Text style={styles.heroLabel}>MONTHLY REVENUE</Text><View style={styles.heroIcon}><Feather name="trending-up" size={17} color="#AEE3BD" /></View></View>
      <Text style={styles.heroAmount}>{currency(dashboard?.monthlyRevenue ?? 0)}</Text>
      <Text style={styles.heroHint}>Collected this month</Text>
    </View>
    <View style={styles.metricGrid}>
      <Metric icon="users" label="Total members" value={dashboard?.totalMembers ?? 0} />
      <Metric icon="user-check" label="Active members" value={dashboard?.activeMembers ?? 0} />
      <Metric icon="clock" label="Expiring soon" value={dashboard?.expiringSoon ?? 0} accent />
    </View>
    <SectionTitle title="Needs your attention" action="Members" onAction={() => onNavigate('Members')} />
    <View style={styles.panel}>
      {(dashboard?.upcomingExpiries ?? []).slice(0, 3).map((member, index) => {
        const membership = member.memberships[0];
        return <View key={member.id} style={[styles.listRow, index > 0 && styles.rowBorder]}>
          <Avatar name={member.fullName} />
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{member.fullName}</Text><Text style={styles.rowSub}>{membership?.plan.name ?? 'Membership'} \u00b7 expires {formatDate(membership?.endDate)}</Text></View>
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
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{payment.member.fullName}</Text><Text style={styles.rowSub}>{formatDate(payment.paidAt)} \u00b7 {payment.status === 'VOID' ? 'Voided' : payment.method.replace('_', ' ')}</Text></View>
          <Text style={[styles.money, payment.status === 'VOID' && styles.inactiveText]}>{currency(payment.amount)}</Text>
        </View>
      ))}
      {!dashboard?.recentPayments?.length && <Empty label="Payments will appear here" />}
    </View>
    <LockedFeatureBanner icon="bar-chart-2" title="Advanced Analytics" desc="Revenue trends, retention rates & peak hours." plan="Pro" />
  </>;
}

function MembersScreen({ members, search, setSearch, onAdd, onEdit, onManageMemberships, onToggleStatus, plans }: {
  members: Member[]; search: string; setSearch: (v: string) => void;
  onAdd: () => void; onEdit: (m: Member) => void; onManageMemberships: (m: Member) => void;
  onToggleStatus: (m: Member) => void; plans: Plan[];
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
          <Text style={styles.rowSub}>{member.phone} \u00b7 {member.memberships?.[0]?.plan.name ?? 'No active plan'}</Text>
          <Text style={[styles.rowSub, member.status === 'ACTIVE' ? styles.activeText : styles.inactiveText]}>{member.status === 'ACTIVE' ? 'Active' : 'Inactive'}</Text>
        </View>
      </View>
      <View style={styles.memberActions}>
        <IconAction icon="eye" label={`View ${member.fullName}`} onPress={() => Alert.alert(member.fullName, [`Phone: ${member.phone}`, `Email: ${member.email || 'Not provided'}`, `Status: ${member.status}`, `Joined: ${formatDate(member.joinedAt)}`, `Plan: ${member.memberships?.[0]?.plan.name ?? 'None'}`].join('\n'))} />
        <IconAction icon="layers" label={`Memberships for ${member.fullName}`} onPress={() => onManageMemberships(member)} />
        <IconAction icon="edit-2" label={`Edit ${member.fullName}`} onPress={() => onEdit(member)} />
        <IconAction icon={member.status === 'ACTIVE' ? 'user-x' : 'user-check'} label={member.status === 'ACTIVE' ? `Deactivate ${member.fullName}` : `Reactivate ${member.fullName}`} color={member.status === 'ACTIVE' ? colors.red : colors.green} onPress={() => onToggleStatus(member)} />
      </View>
    </View>)}{members.length === 0 && <Empty label="No members yet. Add your first member." />}</View>
  </>;
}

function PaymentsScreen({ payments, members, onAdd, onEdit, onVoid }: {
  payments: Payment[]; members: Member[];
  onAdd: () => void; onEdit: (p: Payment) => void; onVoid: (p: Payment) => void;
}) {
  const total = useMemo(() => payments.reduce((sum, p) => sum + (p.status === 'RECORDED' ? p.amount : 0), 0), [payments]);
  return <>
    <Text style={styles.eyebrow}>REVENUE</Text><Text style={styles.heading}>Payments</Text>
    <View style={styles.heroCard}><Text style={styles.heroLabel}>RECORDED PAYMENTS</Text><Text style={styles.heroAmount}>\u20b9{total.toLocaleString('en-IN')}</Text><Text style={styles.heroHint}>{payments.length} transactions</Text></View>
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>Transactions</Text>
      <Button title="+ Record" onPress={onAdd} compact disabled={!members.length} />
    </View>
    <View style={styles.panel}>{payments.map((payment, i) => <View key={payment.id} style={[styles.activityEntry, i > 0 && styles.rowBorder]}>
      <View style={styles.activityInfo}>
        <View style={[styles.roundIcon, { backgroundColor: payment.status === 'RECORDED' ? colors.mint : '#FCE9E7' }]}><Feather name={payment.status === 'RECORDED' ? 'arrow-down-left' : 'slash'} size={16} color={payment.status === 'RECORDED' ? colors.green : colors.red} /></View>
        <View style={styles.rowMain}><Text style={styles.rowTitle}>{payment.member.fullName}</Text><Text style={styles.rowSub}>{formatDate(payment.paidAt)} \u00b7 {payment.status === 'VOID' ? 'Voided' : payment.method.replace('_', ' ')}</Text></View>
        <Text style={[styles.money, payment.status === 'VOID' && styles.inactiveText]}>\u20b9{payment.amount.toLocaleString('en-IN')}</Text>
      </View>
      <View style={styles.rowActions}>
        <IconAction icon="eye" label={`View payment`} onPress={() => Alert.alert('Payment details', [`Member: ${payment.member.fullName}`, `Amount: \u20b9${payment.amount.toLocaleString('en-IN')}`, `Method: ${payment.method.replace('_', ' ')}`, `Date: ${new Date(payment.paidAt).toLocaleString('en-IN')}`, `Status: ${payment.status}`].join('\n'))} />
        {payment.status === 'RECORDED' && <>
          <IconAction icon="edit-2" label="Edit payment" onPress={() => onEdit(payment)} />
          <IconAction icon="trash-2" label="Void payment" color={colors.red} onPress={() => onVoid(payment)} />
        </>}
      </View>
    </View>)}{payments.length === 0 && <Empty label="No payments recorded yet" />}</View>
    <LockedFeatureBanner icon="file-text" title="Invoices & Receipts" desc="Auto-generate branded PDF receipts for every payment." plan="Pro" />
  </>;
}

function PlansScreen({ plans, onAdd, onEdit, onToggleStatus }: {
  plans: Plan[]; onAdd: () => void; onEdit: (p: Plan) => void; onToggleStatus: (p: Plan) => void;
}) {
  return <>
    <Text style={styles.eyebrow}>MEMBERSHIPS</Text><Text style={styles.heading}>Plans</Text>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Your membership plans</Text><Button title="+ Add plan" onPress={onAdd} compact /></View>
    {plans.map((plan) => <View key={plan.id} style={styles.planCard}>
      <View style={styles.planHeader}><View style={styles.planIcon}><Feather name="layers" size={17} color={colors.green} /></View><Text style={styles.planDuration}>{plan.durationDays} DAYS</Text></View>
      <Text style={styles.planName}>{plan.name}</Text>
      <Text style={styles.rowSub}>{plan.description || 'Flexible gym membership'}</Text>
      <View style={styles.planFooter}>
        <Text style={styles.planPrice}>\u20b9{plan.price.toLocaleString('en-IN')}<Text style={styles.planPer}> / plan</Text></Text>
        <View style={styles.rowActions}>
          <IconAction icon="edit-2" label={`Edit ${plan.name}`} onPress={() => onEdit(plan)} />
          <IconAction icon={plan.isActive ? 'trash-2' : 'rotate-ccw'} label={plan.isActive ? `Archive ${plan.name}` : `Reactivate ${plan.name}`} color={plan.isActive ? colors.red : colors.green} onPress={() => onToggleStatus(plan)} />
          <Text style={plan.isActive ? styles.activeText : styles.inactiveText}>{plan.isActive ? 'Active' : 'Inactive'}</Text>
        </View>
      </View>
    </View>)}
    {plans.length === 0 && <View style={styles.panel}><Empty label="Create a plan to start memberships" /></View>}
  </>;
}

function ProfileScreen({ profile, dashboard, members, plans, payments, onProfileUpdated, onLogout }: {
  profile: OwnerProfile | null; dashboard: Dashboard | null; members: Member[];
  plans: Plan[]; payments: Payment[];
  onProfileUpdated: (p: OwnerProfile) => void; onLogout: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');

  const openEdit = () => { setForm({ ownerName: profile?.ownerName ?? '', gymName: profile?.gymName ?? '', email: profile?.email ?? '' }); setLocalError(''); setEditing(true); };
  const openPasswordChange = () => { setForm({ currentPassword: '', newPassword: '', confirmPassword: '' }); setLocalError(''); setChangingPassword(true); };

  const saveProfile = async () => {
    setSaving(true); setLocalError('');
    try { const u = await api.updateProfile({ ownerName: form.ownerName, gymName: form.gymName, email: form.email }); onProfileUpdated(u); setEditing(false); }
    catch (e) { setLocalError(errorMessage(e)); } finally { setSaving(false); }
  };

  const savePassword = async () => {
    if (form.newPassword !== form.confirmPassword) { setLocalError('New passwords do not match.'); return; }
    if ((form.newPassword ?? '').length < 7) { setLocalError('New password must be at least 7 characters.'); return; }
    setSaving(true); setLocalError('');
    try { const u = await api.updateProfile({ currentPassword: form.currentPassword, newPassword: form.newPassword }); onProfileUpdated(u); setChangingPassword(false); Alert.alert('Password updated', 'Your password has been changed.'); }
    catch (e) { setLocalError(errorMessage(e)); } finally { setSaving(false); }
  };

  const activeMembers = members.filter((m) => m.status === 'ACTIVE').length;
  const activePlans = plans.filter((p) => p.isActive).length;
  const totalRevenue = payments.filter((p) => p.status === 'RECORDED').reduce((s, p) => s + p.amount, 0);
  const initials = (profile?.ownerName ?? 'GY').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const memberSince = profile?.createdAt ? new Date(profile.createdAt).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : '\u2014';

  return <>
    <Text style={styles.eyebrow}>ACCOUNT</Text>
    <Text style={styles.heading}>Profile</Text>

    <View style={styles.profileCard}>
      <View style={styles.profileAvatarLarge}><Text style={styles.profileAvatarText}>{initials}</Text></View>
      <View style={styles.profileInfo}>
        <Text style={styles.profileName}>{profile?.ownerName ?? '\u2014'}</Text>
        <Text style={styles.profileEmail}>{profile?.email ?? '\u2014'}</Text>
        <Text style={styles.profileMeta}>Since {memberSince}</Text>
      </View>
      <Pressable onPress={openEdit} style={styles.profileEditBtn}><Feather name="edit-2" size={15} color={colors.green} /></Pressable>
    </View>

    <View style={styles.panel}>
      <View style={[styles.listRow, { minHeight: 52 }]}>
        <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}><Feather name="home" size={16} color={colors.green} /></View>
        <View style={styles.rowMain}><Text style={styles.rowTitle}>{profile?.gymName ?? dashboard?.gymName ?? '\u2014'}</Text><Text style={styles.rowSub}>Gym name</Text></View>
      </View>
    </View>

    <SectionTitle title="Your gym at a glance" />
    <View style={styles.metricGrid}>
      <Metric icon="users" label="Total members" value={members.length} />
      <Metric icon="user-check" label="Active members" value={activeMembers} />
      <Metric icon="layers" label="Active plans" value={activePlans} />
      <Metric icon="credit-card" label="Payments" value={payments.filter((p) => p.status === 'RECORDED').length} />
    </View>
    <View style={styles.heroCard}>
      <View style={styles.heroTop}><Text style={styles.heroLabel}>ALL-TIME REVENUE</Text><View style={styles.heroIcon}><Feather name="trending-up" size={17} color="#AEE3BD" /></View></View>
      <Text style={styles.heroAmount}>\u20b9{totalRevenue.toLocaleString('en-IN')}</Text>
      <Text style={styles.heroHint}>{payments.filter((p) => p.status === 'RECORDED').length} recorded payments</Text>
    </View>

    <SectionTitle title="Your plan \u2014 Starter (Free)" />
    <View style={styles.panel}>
      {([
        ['users', 'Member management', 'Add, edit, deactivate & search members'],
        ['layers', 'Membership plans', 'Custom duration and pricing'],
        ['credit-card', 'Manual payments', 'Record cash, UPI & card payments'],
        ['shield', 'Secure workspace', 'Your gym data is fully private'],
      ] as [keyof typeof Feather.glyphMap, string, string][]).map(([icon, title, desc], i) => (
        <View key={title} style={[styles.featureRow, i > 0 && styles.rowBorder]}>
          <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}><Feather name={icon} size={15} color={colors.green} /></View>
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{title}</Text><Text style={styles.rowSub}>{desc}</Text></View>
          <Feather name="check" size={14} color={colors.green} />
        </View>
      ))}
    </View>

    <SectionTitle title="Upgrade to unlock" />
    <View style={styles.panel}>
      {([
        ['bar-chart-2', 'Advanced Analytics', 'Revenue trends & retention heatmaps', 'Pro'],
        ['calendar', 'Class Scheduling', 'Timetables, bookings & capacity limits', 'Pro'],
        ['users', 'Staff Accounts', 'Role-based access for trainers & front desk', 'Pro'],
        ['globe', 'Multi-Branch', 'Manage multiple locations under one account', 'Pro'],
        ['file-text', 'Invoices & Receipts', 'Auto-generate branded PDF receipts', 'Pro'],
      ] as [keyof typeof Feather.glyphMap, string, string, string][]).map(([icon, title, desc, plan], i) => (
        <View key={title} style={[styles.featureRow, i > 0 && styles.rowBorder]}>
          <View style={[styles.roundIcon, { backgroundColor: '#F5F0FF' }]}><Feather name={icon} size={15} color={colors.purple} /></View>
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{title}</Text><Text style={styles.rowSub}>{desc}</Text></View>
          <View style={[styles.planBadge, plan === 'Pro' && styles.planBadgePro]}><Text style={[styles.planBadgeText, plan === 'Pro' && styles.planBadgeTextPro]}>{plan}</Text></View>
        </View>
      ))}
    </View>

    <View style={styles.upgradeBanner}>
      <Feather name="zap" size={18} color={colors.white} />
      <View style={styles.rowMain}><Text style={styles.upgradeTitle}>More features coming soon</Text><Text style={styles.upgradeDesc}>Advanced analytics, scheduling & team tools</Text></View>
      <View style={styles.upgradePricePill}><Text style={styles.upgradePriceText}>Coming soon</Text></View>
    </View>

    <SectionTitle title="Account" />
    <View style={styles.panel}>
      <Pressable style={styles.featureRow} onPress={openEdit}>
        <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}><Feather name="edit" size={15} color={colors.green} /></View>
        <View style={styles.rowMain}><Text style={styles.rowTitle}>Edit profile</Text><Text style={styles.rowSub}>Update your name, gym name, or email</Text></View>
        <Feather name="chevron-right" size={16} color={colors.muted} />
      </Pressable>
      <Pressable style={[styles.featureRow, styles.rowBorder]} onPress={openPasswordChange}>
        <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}><Feather name="lock" size={15} color={colors.green} /></View>
        <View style={styles.rowMain}><Text style={styles.rowTitle}>Change password</Text><Text style={styles.rowSub}>Update your login password</Text></View>
        <Feather name="chevron-right" size={16} color={colors.muted} />
      </Pressable>
      <Pressable style={[styles.featureRow, styles.rowBorder]} onPress={onLogout}>
        <View style={[styles.roundIcon, { backgroundColor: '#FCE9E7' }]}><Feather name="log-out" size={15} color={colors.red} /></View>
        <View style={styles.rowMain}><Text style={[styles.rowTitle, { color: colors.red }]}>Sign out</Text><Text style={styles.rowSub}>You'll need to sign in again</Text></View>
      </Pressable>
    </View>

    <Modal visible={editing} transparent animationType="slide" onRequestClose={() => setEditing(false)}>
      <KeyboardAvoidingView style={styles.modalShade} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}><Text style={styles.title}>Edit profile</Text><Pressable onPress={() => setEditing(false)}><Feather name="x" size={22} color={colors.muted} /></Pressable></View>
          <Field label="Your name" value={form.ownerName ?? ''} onChangeText={(v) => setForm({ ...form, ownerName: v })} />
          <Field label="Gym name" value={form.gymName ?? ''} onChangeText={(v) => setForm({ ...form, gymName: v })} />
          <Field label="Email address" value={form.email ?? ''} onChangeText={(v) => setForm({ ...form, email: v })} keyboardType="email-address" autoCapitalize="none" />
          {!!localError && <Text style={styles.error}>{localError}</Text>}
          <Button title={saving ? 'Saving...' : 'Save changes'} onPress={() => { void saveProfile(); }} disabled={saving} />
        </View>
      </KeyboardAvoidingView>
    </Modal>

    <Modal visible={changingPassword} transparent animationType="slide" onRequestClose={() => setChangingPassword(false)}>
      <KeyboardAvoidingView style={styles.modalShade} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}><Text style={styles.title}>Change password</Text><Pressable onPress={() => setChangingPassword(false)}><Feather name="x" size={22} color={colors.muted} /></Pressable></View>
          <Field label="Current password" value={form.currentPassword ?? ''} onChangeText={(v) => setForm({ ...form, currentPassword: v })} secureTextEntry />
          <Field label="New password" value={form.newPassword ?? ''} onChangeText={(v) => setForm({ ...form, newPassword: v })} secureTextEntry />
          <Field label="Confirm new password" value={form.confirmPassword ?? ''} onChangeText={(v) => setForm({ ...form, confirmPassword: v })} secureTextEntry />
          {!!localError && <Text style={styles.error}>{localError}</Text>}
          <Button title={saving ? 'Saving...' : 'Update password'} onPress={() => { void savePassword(); }} disabled={saving} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </>;
}

function LockedFeatureBanner({ icon, title, desc, plan }: { icon: keyof typeof Feather.glyphMap; title: string; desc: string; plan: string }) {
  return (
    <View style={styles.lockedBanner}>
      <View style={[styles.roundIcon, { backgroundColor: '#F5F0FF' }]}><Feather name={icon} size={15} color={colors.purple} /></View>
      <View style={styles.rowMain}><Text style={styles.rowTitle}>{title}</Text><Text style={styles.rowSub}>{desc}</Text></View>
      <View style={[styles.planBadge, plan === 'Pro' && styles.planBadgePro]}><Text style={[styles.planBadgeText, plan === 'Pro' && styles.planBadgeTextPro]}>{plan}</Text></View>
    </View>
  );
}

function EntryModal({ visible, type, form, setForm, members, plans, saving, onClose, onSubmit }: {
  visible: boolean;
  type: 'member' | 'editMember' | 'plan' | 'editPlan' | 'payment' | 'editPayment' | null;
  form: Record<string, string>; setForm: (v: Record<string, string>) => void;
  members: Member[]; plans: Plan[]; saving: boolean; onClose: () => void; onSubmit: () => void;
}) {
  const [memberIndex, setMemberIndex] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<Payment['method']>('CASH');
  useEffect(() => {
    if (type === 'payment' && members.length && !form.memberId) setForm({ memberId: members[0].id, amount: '' });
    if (type === 'editPayment' && form.method) setPaymentMethod(form.method as Payment['method']);
    setMemberIndex(0);
    if (type !== 'editPayment') setPaymentMethod('CASH');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const title = type === 'member' ? 'Add member' : type === 'editMember' ? 'Edit member'
    : type === 'plan' ? 'Create a plan' : type === 'editPlan' ? 'Edit plan'
    : type === 'editPayment' ? 'Edit payment' : 'Record payment';

  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.modalShade} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.modalCard}>
        <View style={styles.modalHeader}>
          <Text style={styles.title}>{title}</Text>
          <Pressable onPress={onClose}><Feather name="x" size={22} color={colors.muted} /></Pressable>
        </View>
        {(type === 'member' || type === 'editMember') && <>
          <Field label="Full name" value={form.fullName ?? ''} onChangeText={(v) => setForm({ ...form, fullName: v })} />
          <Field label="Mobile number" value={form.phone ?? ''} onChangeText={(v) => setForm({ ...form, phone: v })} keyboardType="phone-pad" />
          <Field label="Email (optional)" value={form.email ?? ''} onChangeText={(v) => setForm({ ...form, email: v })} keyboardType="email-address" autoCapitalize="none" />
          {type === 'member' && plans.filter((p) => p.isActive).length > 0 && <>
            <Text style={[styles.fieldLabel, { marginTop: 16 }]}>MEMBERSHIP PLAN (OPTIONAL)</Text>
            <View style={styles.methods}>{plans.filter((p) => p.isActive).map((plan) =>
              <Pressable key={plan.id} onPress={() => setForm({ ...form, planId: form.planId === plan.id ? '' : plan.id, paidAmount: form.planId === plan.id ? '' : String(plan.price), paymentMethod: 'CASH' })} style={[styles.choice, form.planId === plan.id && styles.choiceActive]}>
                <Text style={[styles.choiceText, form.planId === plan.id && styles.choiceTextActive]}>{plan.name} \u00b7 \u20b9{plan.price}</Text>
              </Pressable>
            )}</View>
            {!!form.planId && <>
              <Field label="Amount paid (optional)" value={form.paidAmount ?? ''} onChangeText={(v) => setForm({ ...form, paidAmount: v })} keyboardType="decimal-pad" />
              {!!form.paidAmount && <>
                <Text style={styles.fieldLabel}>PAYMENT METHOD</Text>
                <View style={styles.methods}>{(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER'] as Payment['method'][]).map((m) =>
                  <Pressable key={m} onPress={() => setForm({ ...form, paymentMethod: m })} style={[styles.choice, (form.paymentMethod || 'CASH') === m && styles.choiceActive]}>
                    <Text style={[styles.choiceText, (form.paymentMethod || 'CASH') === m && styles.choiceTextActive]}>{m.replace('_', ' ')}</Text>
                  </Pressable>
                )}</View>
              </>}
              <Text style={styles.helper}>Membership starts today. Leave payment blank to record later.</Text>
            </>}
          </>}
        </>}
        {(type === 'plan' || type === 'editPlan') && <>
          <Field label="Plan name" value={form.name ?? ''} onChangeText={(v) => setForm({ ...form, name: v })} />
          <Field label="Duration (days)" value={form.durationDays ?? ''} onChangeText={(v) => setForm({ ...form, durationDays: v })} keyboardType="number-pad" />
          <Field label="Price (\u20b9)" value={form.price ?? ''} onChangeText={(v) => setForm({ ...form, price: v })} keyboardType="decimal-pad" />
          <Field label="Description (optional)" value={form.description ?? ''} onChangeText={(v) => setForm({ ...form, description: v })} />
        </>}
        {(type === 'payment' || type === 'editPayment') && <>
          {type === 'payment' && <>
            <Text style={styles.fieldLabel}>MEMBER</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.choiceScroll}>
              {members.map((m, index) =>
                <Pressable key={m.id} onPress={() => { setMemberIndex(index); setForm({ ...form, memberId: m.id }); }} style={[styles.choice, memberIndex === index && styles.choiceActive]}>
                  <Text style={[styles.choiceText, memberIndex === index && styles.choiceTextActive]}>{m.fullName}</Text>
                </Pressable>
              )}
            </ScrollView>
          </>}
          <Field label="Amount (\u20b9)" value={form.amount ?? ''} onChangeText={(v) => setForm({ ...form, amount: v })} keyboardType="decimal-pad" />
          <Text style={styles.fieldLabel}>PAYMENT METHOD</Text>
          <View style={styles.methods}>{(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER'] as Payment['method'][]).map((m) =>
            <Pressable key={m} onPress={() => { setPaymentMethod(m); setForm({ ...form, method: m }); }} style={[styles.choice, paymentMethod === m && styles.choiceActive]}>
              <Text style={[styles.choiceText, paymentMethod === m && styles.choiceTextActive]}>{m.replace('_', ' ')}</Text>
            </Pressable>
          )}</View>
        </>}
        <Button
          title={saving ? 'Saving...' : type === 'member' ? 'Save member' : type === 'editMember' ? 'Update member'
            : type === 'plan' ? 'Save plan' : type === 'editPlan' ? 'Update plan'
            : type === 'editPayment' ? 'Update payment' : 'Save payment'}
          onPress={onSubmit} disabled={saving}
        />
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function MembershipModal({ member, plans, onClose, onError, onSaved }: {
  member: Member | null; plans: Plan[]; onClose: () => void;
  onError: (e: unknown) => void; onSaved: () => Promise<void>;
}) {
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Membership | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [paymentMethod, setPaymentMethod] = useState<Payment['method']>('CASH');
  const mutationLock = useRef(false);
  const activePlans = plans.filter((p) => p.isActive);

  useEffect(() => {
    if (!member) return;
    let active = true;
    setMemberships([]); setForm({}); setEditing(null); setLoading(true);
    api.memberships(member.id)
      .then((r) => { if (active) setMemberships(r); })
      .catch((e: unknown) => { if (active) onError(e); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [member?.id]);

  const reloadMemberships = async () => { if (member) setMemberships(await api.memberships(member.id)); };

  const saveMembership = async () => {
    if (!member || mutationLock.current) return;
    mutationLock.current = true; setSaving(true);
    try {
      if (editing) {
        await api.updateMembership(editing.id, { ...(form.planId ? { planId: form.planId } : {}), startDate: form.startDate, endDate: form.endDate });
      } else {
        if (!form.planId) throw new Error('Choose an active plan.');
        await api.createMembership(member.id, { planId: form.planId, ...(form.paidAmount ? { paidAmount: Number(form.paidAmount), paymentMethod } : {}) });
      }
      setEditing(null); setForm({}); setPaymentMethod('CASH');
      await reloadMemberships(); await onSaved();
    } catch (e) { onError(e); } finally { mutationLock.current = false; setSaving(false); }
  };

  const changeMembershipStatus = (ms: Membership) => {
    const reactivate = ms.status === 'CANCELLED';
    Alert.alert(reactivate ? 'Reactivate membership?' : 'Cancel membership?',
      reactivate ? 'This membership will be active again.' : 'The record will be kept in history.',
      [{ text: 'Keep', style: 'cancel' }, {
        text: reactivate ? 'Reactivate' : 'Cancel membership', style: reactivate ? 'default' : 'destructive',
        onPress: () => {
          const action = reactivate ? api.updateMembership(ms.id, { status: 'ACTIVE' }) : api.cancelMembership(ms.id);
          void action.then(async () => { await reloadMemberships(); await onSaved(); }).catch(onError);
        },
      }],
    );
  };

  return <Modal visible={member !== null} transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.modalShade} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.modalCard, { maxHeight: '90%' }]}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <View style={styles.modalHeader}>
            <Text style={styles.title}>Memberships \u00b7 {member?.fullName}</Text>
            <Pressable onPress={onClose}><Feather name="x" size={22} color={colors.muted} /></Pressable>
          </View>
          {loading ? <ActivityIndicator color={colors.green} /> : memberships.length === 0
            ? <Empty label="No memberships yet" />
            : <View style={styles.panel}>{memberships.map((ms, index) => {
              const expired = ms.status === 'EXPIRED' || (ms.status === 'CANCELLED' && new Date(ms.endDate) < new Date());
              const canReactivate = ms.status === 'CANCELLED' && !expired;
              return <View key={ms.id} style={[styles.listRow, index > 0 && styles.rowBorder]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{ms.plan.name}</Text>
                  <Text style={styles.rowSub}>{formatMembershipDate(ms.startDate)} \u2013 {formatMembershipDate(ms.endDate)} \u00b7 {ms.status.toLowerCase()}</Text>
                </View>
                <View style={styles.rowActions}>
                  {expired && <Pressable onPress={() => { setEditing(null); setForm({ planId: activePlans.some((p) => p.id === ms.planId) ? ms.planId : '' }); }} style={styles.checkButton}><Text style={styles.checkButtonText}>Renew</Text></Pressable>}
                  <Pressable onPress={() => { setEditing(ms); setForm({ startDate: ms.startDate.slice(0, 10), endDate: ms.endDate.slice(0, 10) }); }} style={styles.rowAction}><Feather name="edit-2" size={14} color={colors.green} /></Pressable>
                  {ms.status === 'ACTIVE' && <Pressable onPress={() => changeMembershipStatus(ms)} style={styles.rowAction}><Feather name="x" size={15} color={colors.red} /></Pressable>}
                  {canReactivate && <Pressable onPress={() => changeMembershipStatus(ms)} style={styles.rowAction}><Feather name="rotate-ccw" size={15} color={colors.green} /></Pressable>}
                </View>
              </View>;
            })}</View>}
          <SectionTitle title={editing ? 'Edit membership' : 'Add or renew membership'} />
          {member?.status !== 'ACTIVE' && !editing ? <Empty label="Reactivate this member before assigning a membership." />
            : activePlans.length === 0 && !editing ? <Empty label="Create an active plan before assigning a membership." />
            : <>
              <Text style={styles.fieldLabel}>PLAN</Text>
              <View style={styles.methods}>{activePlans.map((plan) =>
                <Pressable key={plan.id} onPress={() => setForm({ ...form, planId: plan.id })} style={[styles.choice, form.planId === plan.id && styles.choiceActive]}>
                  <Text style={[styles.choiceText, form.planId === plan.id && styles.choiceTextActive]}>{plan.name} \u00b7 \u20b9{plan.price.toLocaleString('en-IN')}</Text>
                </Pressable>
              )}</View>
              {editing ? <>
                <Text style={styles.helper}>Leave plan unchanged by not selecting another.</Text>
                <Field label="Start date (YYYY-MM-DD)" value={form.startDate ?? ''} onChangeText={(v) => setForm({ ...form, startDate: v })} autoCapitalize="none" />
                <Field label="End date (YYYY-MM-DD)" value={form.endDate ?? ''} onChangeText={(v) => setForm({ ...form, endDate: v })} autoCapitalize="none" />
              </> : <>
                <Text style={styles.helper}>Renewals begin after the current active membership ends.</Text>
                <Field label="Amount paid (optional)" value={form.paidAmount ?? ''} onChangeText={(v) => setForm({ ...form, paidAmount: v })} keyboardType="decimal-pad" />
                {!!form.paidAmount && <View style={styles.methods}>{(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER'] as Payment['method'][]).map((m) =>
                  <Pressable key={m} onPress={() => setPaymentMethod(m)} style={[styles.choice, paymentMethod === m && styles.choiceActive]}>
                    <Text style={[styles.choiceText, paymentMethod === m && styles.choiceTextActive]}>{m.replace('_', ' ')}</Text>
                  </Pressable>
                )}</View>}
              </>}
              <Button title={saving ? 'Saving...' : editing ? 'Save membership' : 'Add membership'} onPress={() => { void saveMembership(); }} disabled={saving || (!editing && !form.planId)} />
              {editing && <Pressable onPress={() => { setEditing(null); setForm({}); }}><Text style={styles.switchAuth}>Cancel editing</Text></Pressable>}
            </>}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { label, ...inputProps } = props;
  return <View style={styles.field}>
    <Text style={styles.fieldLabel}>{label.toUpperCase()}</Text>
    <TextInput {...inputProps} style={styles.input} placeholderTextColor="#A0AAA4" />
  </View>;
}

function Button({ title, onPress, compact = false, disabled = false }: {
  title: string; onPress: () => void; compact?: boolean; disabled?: boolean;
}) {
  return <Pressable disabled={disabled} onPress={onPress} style={[
    styles.button, compact && styles.buttonCompact, disabled && styles.buttonDisabled,
  ]}>
    <Text style={[styles.buttonText, compact && styles.buttonTextCompact]}>{title}</Text>
  </Pressable>;
}

function IconAction({ icon, label, onPress, color = colors.green }: {
  icon: keyof typeof Feather.glyphMap; label: string; onPress: () => void; color?: string;
}) {
  return <Pressable
    onPress={onPress}
    style={styles.rowAction}
    accessibilityRole="button"
    accessibilityLabel={label}
    hitSlop={4}
  >
    <Feather name={icon} size={15} color={color} />
  </Pressable>;
}

function Metric({ icon, label, value, accent = false }: {
  icon: keyof typeof Feather.glyphMap; label: string; value: number; accent?: boolean;
}) {
  return <View style={styles.metricCard}>
    <View style={[styles.metricIcon, accent && { backgroundColor: '#FFF2E3' }]}>
      <Feather name={icon} size={16} color={accent ? colors.orange : colors.green} />
    </View>
    <Text style={styles.metricValue}>{value}</Text>
    <Text style={styles.metricLabel}>{label}</Text>
  </View>;
}

function Avatar({ name }: { name: string }) {
  const initials = name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  return <View style={styles.avatarMember}><Text style={styles.avatarMemberText}>{initials}</Text></View>;
}

function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return <View style={styles.sectionHeading}>
    <Text style={styles.sectionTitle}>{title}</Text>
    {action && <Pressable onPress={onAction}><Text style={styles.sectionAction}>{action}  ›</Text></Pressable>}
  </View>;
}

function Empty({ label }: { label: string }) {
  return <View style={styles.empty}><Text style={styles.emptyText}>{label}</Text></View>;
}

function formatDate(value?: string) {
  return value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
}

function formatMembershipDate(value: string) {
  return new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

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
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  metricCard: { width: '48%', backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 14 },
  metricIcon: { width: 29, height: 29, borderRadius: 9, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  metricValue: { color: colors.ink, fontSize: 23, fontWeight: '800', marginTop: 12 },
  metricLabel: { color: colors.muted, fontSize: 11, marginTop: 2 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24, marginBottom: 11 },
  sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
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
  money: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  roundIcon: { width: 36, height: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingVertical: 22, alignItems: 'center' },
  emptyText: { color: colors.muted, fontSize: 12, textAlign: 'center' },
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
  modalShade: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000066' },
  modalCard: { backgroundColor: colors.canvas, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 32 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 13 },
  field: { marginTop: 13 },
  fieldLabel: { color: colors.muted, fontSize: 9, letterSpacing: 0.9, fontWeight: '800', marginBottom: 7 },
  input: { height: 45, borderRadius: 11, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, paddingHorizontal: 12, color: colors.ink, fontSize: 13 },
  helper: { color: colors.muted, fontSize: 10, marginTop: 7, marginLeft: 28 },
  choiceScroll: { flexGrow: 0, marginTop: 2, marginBottom: 12 },
  choice: { borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, marginRight: 7 },
  choiceActive: { backgroundColor: colors.mint, borderColor: '#B9D7C2' },
  choiceText: { color: colors.muted, fontSize: 10, fontWeight: '700' },
  choiceTextActive: { color: colors.green },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  error: { color: colors.red, fontSize: 12, marginTop: 9 },
  errorBanner: { backgroundColor: '#FBECEB', paddingVertical: 7, paddingHorizontal: 18 },
  featureRow: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  lockedBanner: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 15, padding: 12, marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  planBadge: { backgroundColor: '#F0EADF', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 10 },
  planBadgePro: { backgroundColor: '#F0E8FF' },
  planBadgeText: { color: '#795B38', fontSize: 9, fontWeight: '800' },
  planBadgeTextPro: { color: colors.purple },
  profileCard: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 18, padding: 15, marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  profileAvatarLarge: { width: 54, height: 54, borderRadius: 18, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  profileAvatarText: { color: colors.green, fontSize: 17, fontWeight: '800' },
  profileInfo: { flex: 1 },
  profileName: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  profileEmail: { color: colors.muted, fontSize: 11, marginTop: 4 },
  profileMeta: { color: colors.muted, fontSize: 10, marginTop: 5 },
  profileEditBtn: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  upgradeBanner: { backgroundColor: colors.green, borderRadius: 16, padding: 15, marginTop: 20, flexDirection: 'row', alignItems: 'center', gap: 11 },
  upgradeTitle: { color: colors.white, fontSize: 13, fontWeight: '800' },
  upgradeDesc: { color: '#C6DDD0', fontSize: 10, marginTop: 4 },
  upgradePricePill: { backgroundColor: '#285440', borderRadius: 10, paddingHorizontal: 9, paddingVertical: 7 },
  upgradePriceText: { color: colors.white, fontSize: 9, fontWeight: '700' },
});
