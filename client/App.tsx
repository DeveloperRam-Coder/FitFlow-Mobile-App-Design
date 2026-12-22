import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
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
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {
  api,
  ApiError,
  Dashboard,
  Member,
  Membership,
  OwnerProfile,
  Payment,
  PaymentHistoryPage,
  PaymentReceipt,
  PaymentReports,
  PaymentStats,
  PendingInvoice,
  Plan,
  setGymSetupRequiredHandler,
  setUnauthorizedHandler,
} from "./src/api";

const colors = {
  ink: "#15221E",
  muted: "#78847E",
  green: "#176B50",
  mint: "#E8F4EC",
  canvas: "#F6F8F5",
  white: "#FFFFFF",
  line: "#E7ECE7",
  orange: "#C77B27",
  red: "#C14C45",
  purple: "#7C5CBF",
};

type Tab = "Home" | "Members" | "Payments" | "Plans" | "Profile";

type ConfirmConfig = {
  icon: keyof typeof Feather.glyphMap;
  iconColor: string;
  title: string;
  message: string;
  confirmText: string;
  cancelText?: string | null;
  danger?: boolean;
  onConfirm: () => void;
};

export default function App() {
  const [tokenReady, setTokenReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [firstUser, setFirstUser] = useState(false);
  const [requiresGymSetup, setRequiresGymSetup] = useState(false);
  const [tab, setTab] = useState<Tab>("Home");
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentStats, setPaymentStats] = useState<PaymentStats | null>(null);
  const [pendingInvoices, setPendingInvoices] = useState<PendingInvoice[]>([]);
  const [ownerProfile, setOwnerProfile] = useState<OwnerProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [modal, setModal] = useState<
    | "member"
    | "editMember"
    | "plan"
    | "editPlan"
    | "payment"
    | "editPayment"
    | null
  >(null);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<Record<string, string>>({});
  const [authForm, setAuthForm] = useState({
    gymName: "",
    gymPhone: "",
    gymEmail: "",
    gymAddress: "",
    ownerName: "",
    ownerPhone: "",
    email: "",
    password: "",
    confirmPassword: "",
  });
  const [error, setError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const memberSearchInitialized = useRef(false);
  const submitLock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [membershipMember, setMembershipMember] = useState<Member | null>(null);
  const [historyMember, setHistoryMember] = useState<Member | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<PendingInvoice | null>(null);
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null);

  const reload = useCallback(async () => {
    setError("");
    const [dash, mems, plns, pays, prof] = await Promise.all([
      api.dashboard(),
      api.members(search),
      api.plans(),
      api.payments(),
      api.profile(),
    ]);
    const invoices = await api.pendingPayments();
    const paymentSummary = await api.paymentStats();
    setDashboard(dash);
    setMembers(mems);
    setPlans(plns);
    setPayments(pays);
    setPaymentStats(paymentSummary);
    setPendingInvoices(invoices);
    if (prof) setOwnerProfile(prof);
  }, [search]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthenticated(false);
      setRequiresGymSetup(false);
      setDashboard(null);
      setOwnerProfile(null);
      setRegistering(false);
      setError("Your session expired. Please sign in again.");
    });
    setGymSetupRequiredHandler(() => {
      setDashboard(null);
      setRequiresGymSetup(true);
      setLoading(false);
      setError("");
    });
    let active = true;
    const initializeSession = async () => {
      try {
        const hasSession = await api.hasSession();
        if (hasSession) {
          const profile = await api.profile();
          if (!active) return;
          setOwnerProfile(profile);
          setRequiresGymSetup(!profile.gymId);
          setAuthenticated(true);
        } else {
          setAuthenticated(false);
          try {
            const status = await api.setupStatus();
            if (!active) return;
            setFirstUser(!status.hasUsers);
            setRegistering(!status.hasUsers);
          } catch (cause) {
            if (active) setError(errorMessage(cause));
          }
        }
      } catch (cause) {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 401) {
          await api.logout();
          setError("Your session expired. Please sign in again.");
        } else {
          setError(errorMessage(cause));
        }
        setAuthenticated(false);
      } finally {
        if (active) setTokenReady(true);
      }
    };
    void initializeSession();
    return () => {
      active = false;
      setUnauthorizedHandler(null);
      setGymSetupRequiredHandler(null);
    };
  }, []);

  useEffect(() => {
    if (!authenticated || !tokenReady || requiresGymSetup) return;
    if (dashboard) return;
    setLoading(true);
    reload()
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, tokenReady, requiresGymSetup]);

  useEffect(() => {
    if (!authenticated || !tokenReady || requiresGymSetup) return;
    if (!memberSearchInitialized.current) {
      memberSearchInitialized.current = true;
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      api
        .members(search)
        .then((result) => {
          if (active) setMembers(result);
        })
        .catch((e: Error) => {
          if (active) setError(errorMessage(e));
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [authenticated, tokenReady, requiresGymSetup, search]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  };

  const submitAuth = async () => {
    setError("");
    if (registering) {
      if (!authForm.ownerName.trim() || !authForm.gymName.trim()) {
        setError("Enter your name and gym name to continue.");
        return;
      }
      if (authForm.ownerPhone.trim().length < 7 || authForm.gymPhone.trim().length < 7) {
        setError("Enter valid owner and gym phone numbers.");
        return;
      }
      if (authForm.password.length < 8) {
        setError("Use a password with at least 8 characters.");
        return;
      }
      if (authForm.password !== authForm.confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }
    setAuthLoading(true);
    try {
      if (registering) {
        await api.register({
          gymName: authForm.gymName.trim(),
          gymPhone: authForm.gymPhone.trim(),
          gymEmail: authForm.gymEmail.trim() || undefined,
          gymAddress: authForm.gymAddress.trim() || undefined,
          ownerName: authForm.ownerName.trim(),
          ownerPhone: authForm.ownerPhone.trim(),
          email: authForm.email.trim(),
          password: authForm.password,
        });
        setFirstUser(false);
      } else {
        await api.login(authForm.email.trim(), authForm.password);
      }
      const profile = await api.profile();
      setOwnerProfile(profile);
      setRequiresGymSetup(!profile.gymId);
      setDashboard(null);
      setAuthenticated(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setAuthLoading(false);
    }
  };

  const submitGymSetup = async () => {
    setError("");
    if (!authForm.gymName.trim() || authForm.gymPhone.trim().length < 7) {
      setError("Enter a gym name and valid contact phone number.");
      return;
    }
    setAuthLoading(true);
    try {
      const profile = await api.createGym({
        gymName: authForm.gymName.trim(),
        gymPhone: authForm.gymPhone.trim(),
        gymEmail: authForm.gymEmail.trim() || undefined,
        gymAddress: authForm.gymAddress.trim() || undefined,
      });
      setOwnerProfile(profile);
      setRequiresGymSetup(false);
      setDashboard(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setAuthLoading(false);
    }
  };

  const submitModal = async () => {
    if (submitLock.current) return;
    submitLock.current = true;
    setSaving(true);
    setError("");
    try {
      if (modal === "member") {
        await api.createMember({
          fullName: form.fullName ?? "",
          phone: form.phone ?? "",
          email: form.email || undefined,
          whatsappConsent: form.whatsappConsent === "true",
          planId: form.planId || undefined,
          paidAmount: form.paidAmount ? Number(form.paidAmount) : undefined,
          paymentMethod: form.paymentMethod as Payment["method"] | undefined,
        });
      } else if (modal === "plan") {
        await api.createPlan({
          name: form.name ?? "",
          description: form.description || undefined,
          durationDays: Number(form.durationDays),
          price: Number(form.price),
        });
      } else if (modal === "editMember") {
        await api.updateMember(form.id ?? "", {
          fullName: form.fullName ?? "",
          phone: form.phone ?? "",
          email: form.email || null,
          whatsappConsent: form.whatsappConsent === "true",
        });
      } else if (modal === "editPlan") {
        await api.updatePlan(form.id ?? "", {
          name: form.name ?? "",
          description: form.description || null,
          durationDays: Number(form.durationDays),
          price: Number(form.price),
        });
      } else if (modal === "payment") {
        const paymentInput = {
          memberId: form.memberId ?? "",
          amount: Number(form.amount),
          method: (form.method || "CASH") as Payment["method"],
          invoiceId: form.invoiceId || undefined,
          membershipId: form.membershipId || undefined,
          paidAt: form.paidAt ? new Date(form.paidAt).toISOString() : undefined,
          transactionReference: form.transactionReference || undefined,
          notes: form.notes || undefined,
          allowAdvance: form.allowAdvance === "true",
          idempotencyKey: form.idempotencyKey,
        };
        if (paymentInput.method === "RAZORPAY") {
          if (Platform.OS !== "android") {
            throw new Error("Razorpay checkout is only available in the Android app.");
          }
          if (!paymentInput.invoiceId) {
            throw new Error("Select an outstanding invoice for Razorpay checkout.");
          }
          const order = await api.createRazorpayOrder({
            memberId: paymentInput.memberId,
            invoiceId: paymentInput.invoiceId,
            amount: paymentInput.amount,
            idempotencyKey: paymentInput.idempotencyKey,
          });
          let RazorpayCheckout: typeof import("react-native-razorpay").default;
          try {
            RazorpayCheckout = (await import("react-native-razorpay")).default;
          } catch {
            throw new Error(
              "Razorpay checkout requires a rebuilt Android app; it is unavailable in Expo Go.",
            );
          }
          const checkout = await RazorpayCheckout.open({
            key: order.keyId,
            amount: order.amount,
            currency: order.currency,
            name: "FitFlow",
            description: `Membership payment for ${order.memberName}`,
            order_id: order.orderId,
            prefill: {
              name: order.memberName,
              email: order.memberEmail,
              contact: order.memberPhone,
            },
            theme: { color: colors.green },
          });
          if (!checkout.razorpay_signature || !checkout.razorpay_order_id) {
            throw new Error("Razorpay did not return verifiable payment details.");
          }
          await api.verifyRazorpayPayment({
            paymentRecordId: order.paymentRecordId,
            razorpay_order_id: checkout.razorpay_order_id,
            razorpay_payment_id: checkout.razorpay_payment_id,
            razorpay_signature: checkout.razorpay_signature,
          });
        } else {
          await api.createPayment(paymentInput);
        }
      } else if (modal === "editPayment") {
        await api.updatePayment(form.id ?? "", {
          method: (form.method || "CASH") as Payment["method"],
          transactionReference: form.transactionReference || undefined,
          notes: form.notes || undefined,
        });
      }
      setModal(null);
      setForm({});
      await reload();
      if (modal === "payment") {
        setConfirm({
          icon: "check-circle",
          iconColor: colors.green,
          title: "Payment recorded",
          message: "The payment and membership balance have been updated.",
          confirmText: "Done",
          cancelText: null,
          onConfirm: () => {},
        });
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  };

  const editMember = (member: Member) => {
    setForm({
      id: member.id,
      fullName: member.fullName,
      phone: member.phone,
      email: member.email ?? "",
      whatsappConsent: String(member.whatsappConsent ?? false),
    });
    setModal("editMember");
  };

  const toggleMemberStatus = (member: Member) => {
    const activate = member.status === "INACTIVE";
    setConfirm({
      icon: activate ? "user-check" : "user-x",
      iconColor: activate ? colors.green : colors.red,
      title: activate ? "Reactivate member?" : "Deactivate member?",
      message: activate
        ? `${member.fullName} will be able to check in again.`
        : `${member.fullName} will be deactivated. Their history will be retained.`,
      confirmText: activate ? "Reactivate" : "Deactivate",
      danger: !activate,
      onConfirm: () => {
        const action = activate
          ? api.updateMember(member.id, { status: "ACTIVE" })
          : api.deactivateMember(member.id);
        void action.then(reload).catch((e: Error) => setError(errorMessage(e)));
      },
    });
  };

  const deleteMember = (member: Member) => {
    setConfirm({
      icon: "trash-2",
      iconColor: colors.red,
      title: "Permanently delete member?",
      message: `This will erase ${member.fullName} and all their data forever. This cannot be undone.`,
      confirmText: "Delete permanently",
      danger: true,
      onConfirm: () => {
        void api
          .permanentDeleteMember(member.id)
          .then(reload)
          .catch((e: Error) => setError(errorMessage(e)));
      },
    });
  };

  const editPlan = (plan: Plan) => {
    setForm({
      id: plan.id,
      name: plan.name,
      description: plan.description ?? "",
      durationDays: String(plan.durationDays),
      price: String(plan.price),
    });
    setModal("editPlan");
  };

  const togglePlanStatus = (plan: Plan) => {
    const activate = !plan.isActive;
    setConfirm({
      icon: activate ? "rotate-ccw" : "trash-2",
      iconColor: activate ? colors.green : colors.red,
      title: activate ? "Reactivate plan?" : "Archive plan?",
      message: activate
        ? `${plan.name} will be available for new memberships.`
        : `${plan.name} will be archived. Existing memberships will be retained.`,
      confirmText: activate ? "Reactivate" : "Archive",
      danger: !activate,
      onConfirm: () => {
        const action = activate
          ? api.updatePlan(plan.id, { isActive: true })
          : api.deactivatePlan(plan.id);
        void action.then(reload).catch((e: Error) => setError(errorMessage(e)));
      },
    });
  };

  const editPayment = (payment: Payment) => {
    setForm({
      id: payment.id,
      amount: String(payment.amount),
      method: payment.method,
      transactionReference: payment.transactionReference ?? "",
      notes: payment.notes ?? "",
    });
    setModal("editPayment");
  };

  const openPaymentForm = (invoice?: PendingInvoice) => {
    setPaymentInvoice(invoice ?? null);
    setForm(
      invoice
        ? {
            memberId: invoice.member.id,
            invoiceId: invoice.id,
            membershipId: invoice.membershipId,
            amount: String(invoice.balance),
            paidAt: new Date().toISOString().slice(0, 10),
            method: "CASH",
            idempotencyKey: createIdempotencyKey(),
          }
        : {
            paidAt: new Date().toISOString().slice(0, 10),
            method: "CASH",
            idempotencyKey: createIdempotencyKey(),
          },
    );
    setModal("payment");
  };

  const voidPayment = (payment: Payment) => {
    setConfirm({
      icon: "slash",
      iconColor: colors.red,
      title: "Void this payment?",
      message: "The payment will remain in history but be excluded from revenue totals.",
      confirmText: "Void payment",
      danger: true,
      onConfirm: () => {
        void api.voidPayment(payment.id).then(reload).catch((e: Error) => setError(errorMessage(e)));
      },
    });
  };

  const logout = async () => {
    await api.logout();
    setAuthenticated(false);
    setDashboard(null);
    setOwnerProfile(null);
    setSearch("");
    setMembershipMember(null);
    setHistoryMember(null);
  };

  if (!tokenReady)
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator color={colors.green} />
      </SafeAreaView>
    );

  if (!authenticated) {
    return (
      <SafeAreaView style={styles.authScreen}>
        <StatusBar barStyle="dark-content" />
        <KeyboardAvoidingView
          style={styles.authKeyboard}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView
            contentContainerStyle={styles.authContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View style={styles.brandMark}>
              <Feather name="activity" size={25} color={colors.white} />
            </View>
            <Text style={styles.brand}>FitFlow</Text>
            <Text style={styles.authSubtitle}>
              A calmer way to run your gym.
            </Text>
            <View style={styles.authCard}>
              <Text style={styles.title}>
                {registering
                  ? firstUser ? "Set up FitFlow" : "Create your gym"
                  : "Welcome back"}
              </Text>
              <Text style={styles.subtitle}>
                {registering
                  ? firstUser
                    ? "Create the first owner account and gym."
                    : "Create an owner account for your gym."
                  : "Sign in to your gym workspace."}
              </Text>
              {registering && (
                <>
                  <Field
                    label="Owner full name"
                    value={authForm.ownerName}
                    onChangeText={(ownerName) =>
                      setAuthForm({ ...authForm, ownerName })
                    }
                  />
                  <Field
                    label="Owner phone"
                    value={authForm.ownerPhone}
                    onChangeText={(ownerPhone) =>
                      setAuthForm({ ...authForm, ownerPhone })
                    }
                    keyboardType="phone-pad"
                  />
                </>
              )}
              <Field
                label="Email address"
                value={authForm.email}
                onChangeText={(email) => setAuthForm({ ...authForm, email })}
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <Field
                label="Password"
                value={authForm.password}
                onChangeText={(password) =>
                  setAuthForm({ ...authForm, password })
                }
                secureTextEntry
              />
              {registering && (
                <>
                  <Field
                    label="Confirm password"
                    value={authForm.confirmPassword}
                    onChangeText={(confirmPassword) =>
                      setAuthForm({ ...authForm, confirmPassword })
                    }
                    secureTextEntry
                  />
                  <Field
                    label="Gym name"
                    value={authForm.gymName}
                    onChangeText={(gymName) =>
                      setAuthForm({ ...authForm, gymName })
                    }
                  />
                  <Field
                    label="Gym contact phone"
                    value={authForm.gymPhone}
                    onChangeText={(gymPhone) =>
                      setAuthForm({ ...authForm, gymPhone })
                    }
                    keyboardType="phone-pad"
                  />
                  <Field
                    label="Gym contact email (optional)"
                    value={authForm.gymEmail}
                    onChangeText={(gymEmail) =>
                      setAuthForm({ ...authForm, gymEmail })
                    }
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                  <Field
                    label="Gym address (optional)"
                    value={authForm.gymAddress}
                    onChangeText={(gymAddress) =>
                      setAuthForm({ ...authForm, gymAddress })
                    }
                  />
                </>
              )}
              {!!error && <Text style={styles.error}>{error}</Text>}
              <Button
                title={
                  authLoading
                    ? "Please wait..."
                    : registering
                      ? "Create owner account"
                      : "Sign in"
                }
                onPress={() => {
                  void submitAuth();
                }}
                disabled={authLoading}
              />
              <Pressable
                onPress={() => {
                  setError("");
                  setRegistering(!registering);
                }}
              >
                <Text style={styles.switchAuth}>
                  {registering
                    ? "Already have an account? Sign in"
                    : firstUser
                      ? "First time here? Set up your gym"
                      : "New to FitFlow? Create a gym account"}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.authFootnote}>
              Your gym data is private to your workspace.
            </Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  if (requiresGymSetup) {
    return (
      <GymSetupScreen
        gymName={authForm.gymName}
        gymPhone={authForm.gymPhone}
        gymEmail={authForm.gymEmail}
        gymAddress={authForm.gymAddress}
        onChange={(field, value) => setAuthForm((current) => ({ ...current, [field]: value }))}
        onSubmit={() => void submitGymSetup()}
        onLogout={() => void logout()}
        loading={authLoading}
        error={error}
      />
    );
  }

  return (
    <SafeAreaView style={styles.app} edges={["top", "left", "right"]}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.topbar}>
        <View style={styles.brandRow}>
          <View style={styles.smallMark}>
            <Feather name="activity" size={18} color={colors.white} />
          </View>
          <Text style={styles.brandSmall}>FitFlow</Text>
        </View>
        <Pressable onPress={() => setTab("Profile")} style={styles.avatar}>
          <Text style={styles.avatarText}>
            {ownerProfile
              ? ownerProfile.ownerName
                  .split(" ")
                  .map((p) => p[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()
              : "GY"}
          </Text>
        </Pressable>
      </View>
      {!!error && (
        <Pressable style={styles.errorBanner} onPress={() => setError("")}>
          <Text style={styles.error}>{error} x</Text>
        </Pressable>
      )}
      {loading && !dashboard ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.green} />
        </View>
      ) : !dashboard ? (
        <View style={styles.center}>
          <Text style={styles.error}>
            {error || "Unable to load gym data."}
          </Text>
          <Button title="Try again" onPress={refresh} />
        </View>
      ) : (
        <ScrollView
          style={styles.content}
          contentContainerStyle={styles.contentInner}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={colors.green}
            />
          }
          keyboardShouldPersistTaps="handled"
        >
          {tab === "Home" && (
            <DashboardScreen dashboard={dashboard} onNavigate={setTab} />
          )}
          {tab === "Members" && (
            <MembersScreen
              members={members}
              payments={payments}
              search={search}
              setSearch={setSearch}
              onAdd={() => {
                setForm({});
                setModal("member");
              }}
              onEdit={editMember}
              onManageMemberships={(m) => setMembershipMember(m)}
              onToggleStatus={toggleMemberStatus}
              onDelete={deleteMember}
              onViewHistory={(m) => setHistoryMember(m)}
            />
          )}
          {tab === "Payments" && (
            <PaymentsScreen
              payments={payments}
              members={members}
              stats={paymentStats}
              pendingInvoices={pendingInvoices}
              onAdd={openPaymentForm}
              onEdit={editPayment}
              onVoid={voidPayment}
              onViewHistory={(m) => setHistoryMember(m)}
              onRefresh={reload}
            />
          )}
          {tab === "Plans" && (
            <PlansScreen
              plans={plans}
              onAdd={() => {
                setForm({});
                setModal("plan");
              }}
              onEdit={editPlan}
              onToggleStatus={togglePlanStatus}
            />
          )}
          {tab === "Profile" && (
            <ProfileScreen
              profile={ownerProfile}
              dashboard={dashboard}
              members={members}
              plans={plans}
              payments={payments}
              onProfileUpdated={(p) => setOwnerProfile(p)}
              onConfirmDialog={(config) => setConfirm(config)}
              onAccountDeleted={() => {
                setAuthenticated(false);
                setDashboard(null);
                setOwnerProfile(null);
                setRegistering(false);
                setError("");
              }}
              onLogout={() =>
                setConfirm({
                  icon: "log-out",
                  iconColor: colors.red,
                  title: "Sign out?",
                  message: "You will need to sign in again to access your gym.",
                  confirmText: "Sign out",
                  danger: true,
                  onConfirm: logout,
                })
              }
            />
          )}
        </ScrollView>
      )}
      <View style={styles.tabBar}>
        {(
          [
            ["Home", "grid"],
            ["Members", "users"],
            ["Payments", "credit-card"],
            ["Plans", "layers"],
            ["Profile", "user"],
          ] as [Tab, keyof typeof Feather.glyphMap][]
        ).map(([name, icon]) => (
          <Pressable
            key={name}
            onPress={() => setTab(name)}
            style={styles.tabItem}
          >
            <Feather
              name={icon}
              size={19}
              color={tab === name ? colors.green : colors.muted}
            />
            <Text
              style={[styles.tabLabel, tab === name && styles.tabLabelActive]}
            >
              {name}
            </Text>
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
        pendingInvoices={pendingInvoices}
        selectedInvoice={paymentInvoice}
        onClose={() => {
          setModal(null);
          setPaymentInvoice(null);
        }}
        onSubmit={submitModal}
      />
      <MembershipModal
        member={membershipMember}
        visible={membershipMember !== null && confirm === null}
        plans={plans}
        onConfirmDialog={(config) => setConfirm(config)}
        onClose={() => setMembershipMember(null)}
        onError={(e) => setError(errorMessage(e))}
        onSaved={reload}
      />
      <MemberHistoryModal
        member={historyMember}
        payments={payments}
        onClose={() => setHistoryMember(null)}
      />
      <ConfirmDialog
        config={confirm}
        onClose={() => setConfirm(null)}
      />
    </SafeAreaView>
  );
}

function GymSetupScreen({
  gymName,
  gymPhone,
  gymEmail,
  gymAddress,
  onChange,
  onSubmit,
  onLogout,
  loading,
  error,
}: {
  gymName: string;
  gymPhone: string;
  gymEmail: string;
  gymAddress: string;
  onChange: (field: "gymName" | "gymPhone" | "gymEmail" | "gymAddress", value: string) => void;
  onSubmit: () => void;
  onLogout: () => void;
  loading: boolean;
  error: string;
}) {
  return (
    <SafeAreaView style={styles.authScreen}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView
        style={styles.authKeyboard}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.authContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.brandMark}>
            <Feather name="activity" size={25} color={colors.white} />
          </View>
          <Text style={styles.brand}>FitFlow</Text>
          <View style={styles.authCard}>
            <Text style={styles.title}>Set up your gym</Text>
            <Text style={styles.subtitle}>
              Add your gym details to continue to the dashboard.
            </Text>
            <Field label="Gym name" value={gymName} onChangeText={(value) => onChange("gymName", value)} />
            <Field
              label="Gym contact phone"
              value={gymPhone}
              onChangeText={(value) => onChange("gymPhone", value)}
              keyboardType="phone-pad"
            />
            <Field
              label="Gym contact email (optional)"
              value={gymEmail}
              onChangeText={(value) => onChange("gymEmail", value)}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Field label="Gym address (optional)" value={gymAddress} onChangeText={(value) => onChange("gymAddress", value)} />
            {!!error && <Text style={styles.error}>{error}</Text>}
            <Button title={loading ? "Saving..." : "Create gym"} onPress={onSubmit} disabled={loading} />
            <Pressable onPress={onLogout}>
              <Text style={styles.switchAuth}>Sign out</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function DashboardScreen({
  dashboard,
  onNavigate,
}: {
  dashboard: Dashboard | null;
  onNavigate: (tab: Tab) => void;
}) {
  const currency = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  const today = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const isNewGym =
    (dashboard?.totalMembers ?? 0) === 0 &&
    (dashboard?.monthlyRevenue ?? 0) === 0;
  const daysUntil = (d: string) => {
    const n = Math.ceil((new Date(d).getTime() - Date.now()) / 86_400_000);
    return n <= 0 ? "Today" : n === 1 ? "1 day left" : `${n} days left`;
  };
  return (
    <>
      <Text style={styles.eyebrow}>OVERVIEW · {today.toUpperCase()}</Text>
      <Text style={styles.heading}>{dashboard?.gymName ?? "Your gym"}</Text>

      {isNewGym ? (
        <View style={styles.setupCard}>
          <Feather name="flag" size={22} color={colors.green} />
          <Text style={styles.setupTitle}>Get started</Text>
          <Text style={styles.setupDesc}>
            Add your first member and plan to start tracking revenue.
          </Text>
          <View style={styles.setupActions}>
            <Pressable
              onPress={() => onNavigate("Plans")}
              style={styles.setupBtn}
            >
              <Text style={styles.setupBtnText}>Create a plan</Text>
            </Pressable>
            <Pressable
              onPress={() => onNavigate("Members")}
              style={[styles.setupBtn, styles.setupBtnPrimary]}
            >
              <Text style={[styles.setupBtnText, { color: colors.white }]}>
                Add a member
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <>
          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <Text style={styles.heroLabel}>MONTHLY REVENUE</Text>
              <View style={styles.heroIcon}>
                <Feather name="trending-up" size={17} color="#AEE3BD" />
              </View>
            </View>
            <Text style={styles.heroAmount}>
              {currency(dashboard?.monthlyRevenue ?? 0)}
            </Text>
            <Text style={styles.heroHint}>Collected this month</Text>
          </View>

          <View style={styles.metricGrid}>
            <Metric
              icon="users"
              label="Total members"
              value={dashboard?.totalMembers ?? 0}
            />
            <Metric
              icon="user-check"
              label="Active"
              value={dashboard?.activeMembers ?? 0}
            />
            <Metric
              icon="clock"
              label="Expiring soon"
              value={dashboard?.expiringSoon ?? 0}
              accent
            />
          </View>
        </>
      )}

      <SectionTitle
        title="Needs attention"
        action="Members"
        onAction={() => onNavigate("Members")}
      />
      <View style={styles.panel}>
        {(dashboard?.upcomingExpiries ?? [])
          .slice(0, 3)
          .map((member, index) => {
            const ms = member.memberships[0];
            const days = ms?.endDate
              ? Math.ceil(
                  (new Date(ms.endDate).getTime() - Date.now()) / 86_400_000,
                )
              : null;
            return (
              <Pressable
                key={member.id}
                onPress={() => onNavigate("Members")}
                style={[styles.listRow, index > 0 && styles.rowBorder]}
              >
                <Avatar name={member.fullName} />
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{member.fullName}</Text>
                  <Text style={styles.rowSub}>
                    {ms?.plan.name ?? "Membership"} · {formatDate(ms?.endDate)}
                  </Text>
                </View>
                {days !== null && (
                  <View
                    style={[
                      styles.expiryBadge,
                      days <= 3 && styles.expiryBadgeUrgent,
                    ]}
                  >
                    <Text
                      style={[
                        styles.expiryBadgeText,
                        days <= 3 && styles.expiryBadgeTextUrgent,
                      ]}
                    >
                      {daysUntil(ms!.endDate)}
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        {!dashboard?.upcomingExpiries?.length && (
          <Empty label="No memberships expiring soon" />
        )}
      </View>
      <SectionTitle
        title="Recent payments"
        action="See all"
        onAction={() => onNavigate("Payments")}
      />
      {/* <Text style={styles.subtitle}>Here’s what’s happening today.</Text> */}

      <View style={styles.panel}>
        {(dashboard?.recentPayments ?? []).slice(0, 3).map((payment, index) => (
          <View
            key={payment.id}
            style={[styles.listRow, index > 0 && styles.rowBorder]}
          >
            <View
              style={[
                styles.roundIcon,
                {
                  backgroundColor:
                    payment.status === "VOID" ? "#FCE9E7" : colors.mint,
                },
              ]}
            >
              <Feather
                name={payment.status === "VOID" ? "slash" : "arrow-down-left"}
                size={16}
                color={payment.status === "VOID" ? colors.red : colors.green}
              />
            </View>
            <View style={styles.rowMain}>
              <Text style={styles.rowTitle}>{payment.member.fullName}</Text>
              <Text style={styles.rowSub}>
                {formatDate(payment.paidAt)} ·{" "}
                {payment.status === "VOID"
                  ? "Voided"
                  : payment.method.replace("_", " ")}
              </Text>
            </View>
            <Text
              style={[
                styles.money,
                payment.status === "VOID" && styles.inactiveText,
              ]}
            >
              {currency(payment.amount)}
            </Text>
          </View>
        ))}
        {!dashboard?.recentPayments?.length && (
          <Empty label="Payments will appear here" />
        )}
      </View>
      <LockedFeatureBanner
        icon="bar-chart-2"
        title="Advanced Analytics"
        desc="Revenue trends, retention rates & peak hours."
        plan="Pro"
      />
    </>
  );
}

function MembersScreen({
  members,
  payments,
  search,
  setSearch,
  onAdd,
  onEdit,
  onManageMemberships,
  onToggleStatus,
  onDelete,
  onViewHistory,
}: {
  members: Member[];
  payments: Payment[];
  search: string;
  setSearch: (v: string) => void;
  onAdd: () => void;
  onEdit: (m: Member) => void;
  onManageMemberships: (m: Member) => void;
  onToggleStatus: (m: Member) => void;
  onDelete: (m: Member) => void;
  onViewHistory: (m: Member) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "ACTIVE" | "INACTIVE"
  >("ALL");
  const filtered = members.filter(
    (m) => statusFilter === "ALL" || m.status === statusFilter,
  );
  const activeCount = members.filter((m) => m.status === "ACTIVE").length;
  const inactiveCount = members.length - activeCount;
  return (
    <>
      <Text style={styles.eyebrow}>GYM DIRECTORY</Text>
      <Text style={styles.heading}>Members</Text>
      <View style={styles.searchBox}>
        <Feather name="search" size={17} color={colors.muted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search name or phone"
          placeholderTextColor="#A0AAA4"
          style={styles.searchInput}
        />
        {!!search && (
          <Pressable onPress={() => setSearch("")} hitSlop={6}>
            <Feather name="x" size={15} color={colors.muted} />
          </Pressable>
        )}
      </View>
      <View style={styles.filterRow}>
        {(
          [
            ["ALL", `All (${members.length})`],
            ["ACTIVE", `Active (${activeCount})`],
            ["INACTIVE", `Inactive (${inactiveCount})`],
          ] as const
        ).map(([f, label]) => (
          <Pressable
            key={f}
            onPress={() => setStatusFilter(f)}
            style={[
              styles.filterChip,
              statusFilter === f && styles.filterChipActive,
            ]}
          >
            <Text
              style={[
                styles.filterChipText,
                statusFilter === f && styles.filterChipTextActive,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>
          {filtered.length}{" "}
          {statusFilter === "ALL" ? "members" : statusFilter.toLowerCase()}
        </Text>
        <Button title="+ Add" onPress={onAdd} compact />
      </View>
      <View style={styles.panel}>
        {filtered.map((member, i) => {
          const activeMembership = member.memberships?.find(
            (ms) => ms.status === "ACTIVE",
          );
          const expiringSoon = activeMembership
            ? Math.ceil(
                (new Date(activeMembership.endDate).getTime() - Date.now()) /
                  86_400_000,
              ) <= 7
            : false;
          return (
            <View
              key={member.id}
              style={[styles.memberEntry, i > 0 && styles.rowBorder]}
            >
              <View style={styles.rowInfo}>
                <Avatar name={member.fullName} />
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{member.fullName}</Text>
                  <Text style={styles.rowSub}>
                    {member.phone}
                    {member.email ? ` · ${member.email}` : ""}
                  </Text>
                  <View style={styles.rowTags}>
                    <Text
                      style={
                        member.status === "ACTIVE"
                          ? styles.activeText
                          : styles.inactiveText
                      }
                    >
                      {member.status === "ACTIVE" ? "Active" : "Inactive"}
                    </Text>
                    {activeMembership && (
                      <Text
                        style={[
                          styles.rowSub,
                          { marginTop: 0 },
                          expiringSoon && { color: colors.orange },
                        ]}
                      >
                        · {activeMembership.plan.name} ·{" "}
                        {formatDate(activeMembership.endDate)}
                      </Text>
                    )}
                  </View>
                </View>
              </View>
              <View style={styles.rowActions}>
                <IconAction
                  icon="file-text"
                  label="History"
                  onPress={() => onViewHistory(member)}
                />
                <IconAction
                  icon="layers"
                  label="Memberships"
                  onPress={() => onManageMemberships(member)}
                />
                <IconAction
                  icon="edit-2"
                  label="Edit"
                  onPress={() => onEdit(member)}
                />
                <IconAction
                  icon={member.status === "ACTIVE" ? "user-x" : "user-check"}
                  label={member.status === "ACTIVE" ? "Deactivate" : "Reactivate"}
                  color={member.status === "ACTIVE" ? colors.orange : colors.green}
                  onPress={() => onToggleStatus(member)}
                />
                <IconAction
                  icon="trash-2"
                  label="Delete"
                  color={colors.red}
                  onPress={() => onDelete(member)}
                />
              </View>
            </View>
          );
        })}
        {filtered.length === 0 && (
          <Empty
            label={search ? "No members match your search." : "No members added yet. Tap + Add to add your first member."}
          />
        )}
      </View>
    </>
  );
}

function PaymentsScreen({
  payments,
  members,
  stats,
  pendingInvoices,
  onAdd,
  onEdit,
  onVoid,
  onViewHistory,
  onRefresh,
}: {
  payments: Payment[];
  members: Member[];
  stats: PaymentStats | null;
  pendingInvoices: PendingInvoice[];
  onAdd: (invoice?: PendingInvoice) => void;
  onEdit: (p: Payment) => void;
  onVoid: (p: Payment) => void;
  onViewHistory: (m: Member) => void;
  onRefresh: () => Promise<void>;
}) {
  const sections = ["Overview", "Collect", "History", "More"] as const;
  const [section, setSection] = useState<
    "Overview" | "Collect" | "History" | "Pending" | "Receipts" | "Reports" | "More"
  >("Overview");
  const [search, setSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [fromDate, setFromDate] = useState(monthStartInput());
  const [toDate, setToDate] = useState(new Date().toISOString().slice(0, 10));
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<PaymentHistoryPage | null>(null);
  const [rangeStats, setRangeStats] = useState<PaymentStats | null>(stats);
  const [reports, setReports] = useState<PaymentReports | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [error, setError] = useState("");
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [details, setDetails] = useState<Payment | null>(null);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [reportPeriod, setReportPeriod] = useState<"Daily" | "Weekly" | "Monthly" | "Yearly">("Daily");
  const [actionLoading, setActionLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showCustomDates, setShowCustomDates] = useState(false);
  const methods = useMemo(
    () => Array.from(new Set(payments.map((payment) => payment.method))),
    [payments],
  );
  const filteredStats = rangeStats ?? stats;

  useEffect(() => {
    let active = true;
    setLoadingHistory(true);
    api.paymentHistory({
      search,
      method: methodFilter,
      status: statusFilter,
      sort,
      from: fromDate,
      to: toDate,
      page,
      limit: 15,
    })
      .then((result) => {
        if (!active) return;
        setHistory((previous) => ({
          ...result,
          data: page === 1 ? result.data : [...(previous?.data ?? []), ...result.data],
        }));
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [search, methodFilter, statusFilter, sort, fromDate, toDate, page]);

  useEffect(() => {
    let active = true;
    setRangeStats(null);
    api.paymentStats(fromDate, toDate)
      .then((result) => {
        if (active) setRangeStats(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [fromDate, toDate, stats]);

  useEffect(() => {
    if (section !== "Reports") return;
    let active = true;
    setReports(null);
    api.paymentReports(fromDate, toDate)
      .then((result) => {
        if (active) setReports(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [section, fromDate, toDate]);

  const refresh = async () => {
    setRefreshing(true);
    setError("");
    try {
      await onRefresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  };

  const openDetails = async (payment: Payment) => {
    setSelectedPayment(payment);
    setDetails(null);
    setShowMoreDetails(false);
    setError("");
    setLoadingDetails(true);
    try {
      setDetails(await api.paymentDetails(payment.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoadingDetails(false);
    }
  };

  const openReceipt = async (payment: Payment) => {
    setError("");
    try {
      setSelectedPayment(null);
      setDetails(null);
      setReceipt(await api.paymentReceipt(payment.id));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const printReceipt = async () => {
    if (!receipt) return;
    setActionLoading(true);
    try {
      const file = await Print.printToFileAsync({
        html: receiptHtml(receipt),
        base64: false,
      });
      await Print.printAsync({ uri: file.uri });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActionLoading(false);
    }
  };

  const shareReceipt = async () => {
    if (!receipt) return;
    setActionLoading(true);
    try {
      const file = await Print.printToFileAsync({
        html: receiptHtml(receipt),
        base64: false,
      });
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error("Receipt sharing is not available on this device.");
      }
      await Sharing.shareAsync(file.uri, {
        mimeType: "application/pdf",
        dialogTitle: "Share FitFlow receipt",
        UTI: "com.adobe.pdf",
      });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActionLoading(false);
    }
  };

  const refund = async () => {
    if (!details) return;
    const amount = Number(refundAmount);
    const refundable = details.amount - (details.refundedAmount ?? 0);
    if (!Number.isFinite(amount) || amount <= 0 || amount > refundable) {
      setError(`Enter a refund amount up to ₹${refundable.toLocaleString("en-IN")}.`);
      return;
    }
    setActionLoading(true);
    setError("");
    try {
      const updated = await api.refundPayment(details.id, {
        amount,
        reason: refundReason.trim() || undefined,
      });
      setDetails(updated);
      setRefundAmount("");
      setRefundReason("");
      await onRefresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActionLoading(false);
    }
  };

  const sendConfirmation = async () => {
    if (!details) return;
    setActionLoading(true);
    setError("");
    try {
      await api.sendPaymentConfirmation(details.id);
      setError("WhatsApp payment confirmation sent.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActionLoading(false);
    }
  };

  const sendReminder = async (invoice: PendingInvoice) => {
    setActionLoading(true);
    setError("");
    try {
      await api.sendPaymentReminder(invoice.id);
      setError(`Reminder sent to ${invoice.member.fullName}.`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActionLoading(false);
    }
  };
  const reportRows = reports
    ? reportPeriod === "Daily"
      ? reports.dailyCollections
      : reportPeriod === "Weekly"
        ? reports.weeklyCollections
        : reportPeriod === "Monthly"
          ? reports.monthlyCollections
          : reports.yearlyCollections
    : [];

  return (
    <>
      <View style={styles.paymentTitleRow}>
        <View>
            <Text style={styles.eyebrow}>GYM MONEY</Text>
          <Text style={styles.heading}>Payments</Text>
        </View>
        <Pressable onPress={() => void refresh()} style={styles.paymentRefresh}>
          <Feather name="refresh-cw" size={16} color={colors.green} />
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.paymentNavScroll}>
        {sections.map((name) => (
          <Pressable
            key={name}
            onPress={() => setSection(name)}
            style={[styles.paymentNavItem, section === name && styles.paymentNavItemActive]}
          >
            <Text style={[styles.paymentNavText, section === name && styles.paymentNavTextActive]}>
              {name === "Collect" ? "Add payment" : name === "Overview" ? "Summary" : name}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      {["Overview", "History", "Reports"].includes(section) && (
        <View style={styles.paymentDatePicker}>
          <Text style={styles.paymentDateHint}>Date range for collections and history</Text>
          <View style={styles.paymentDateChoices}>
            <FilterChip
              label="This month"
              active={fromDate === monthStartInput() && toDate === new Date().toISOString().slice(0, 10)}
              onPress={() => {
                setFromDate(monthStartInput());
                setToDate(new Date().toISOString().slice(0, 10));
                setShowCustomDates(false);
              }}
            />
            <FilterChip
              label="All dates"
              active={!fromDate && !toDate}
              onPress={() => {
                setFromDate("");
                setToDate("");
                setShowCustomDates(false);
              }}
            />
            <FilterChip
              label="Choose dates"
              active={showCustomDates}
              onPress={() => setShowCustomDates((value) => !value)}
            />
          </View>
          {showCustomDates && (
            <View style={styles.paymentDateFilters}>
              <Field label="Start date" value={fromDate} onChangeText={setFromDate} placeholder="YYYY-MM-DD" />
              <Field label="End date" value={toDate} onChangeText={setToDate} placeholder="YYYY-MM-DD" />
            </View>
          )}
        </View>
      )}
      {refreshing && <ActivityIndicator color={colors.green} />}
      {!!error && <Text style={styles.paymentError}>{error}</Text>}

      {section === "Overview" && (
        <>
          <Text style={styles.paymentSectionCopy}>
            A quick look at money received and membership payments still due.
          </Text>
          <View style={styles.paymentSummaryGrid}>
            <PaymentSummary label="Collected" hint="Money received" value={filteredStats?.totalCollected ?? 0} icon="trending-up" color={colors.green} />
            <PaymentSummary label="Still due" hint="Not paid yet" value={filteredStats?.pendingAmount ?? 0} icon="clock" color={colors.orange} />
            <PaymentSummary label="Payments received" hint="Successful payments" value={filteredStats?.successfulTransactions ?? 0} icon="check-circle" color={colors.green} count />
            <PaymentSummary label="Payments failed" hint="Could not be collected" value={filteredStats?.failedTransactions ?? 0} icon="x-circle" color={colors.red} count />
          </View>
          <Pressable style={styles.dueSummaryCard} onPress={() => setSection("Pending")}>
            <View style={styles.rowMain}>
              <Text style={styles.rowTitle}>Who still needs to pay?</Text>
              <Text style={styles.rowSub}>See unpaid and partly paid memberships</Text>
            </View>
            <Text style={styles.sectionAction}>View {pendingInvoices.length} ›</Text>
          </Pressable>
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>Recent transactions</Text>
            <Pressable onPress={() => setSection("History")}>
              <Text style={styles.sectionAction}>View all ›</Text>
            </Pressable>
          </View>
          <View style={styles.panel}>
            {payments.slice(0, 5).map((payment, index) => (
              <PaymentTransaction
                key={payment.id}
                payment={payment}
                bordered={index > 0}
                onPress={() => void openDetails(payment)}
              />
            ))}
            {!payments.length && <Empty label="No transactions recorded yet." />}
          </View>
          <Button title="+ Collect payment" onPress={() => onAdd()} />
        </>
      )}

      {section === "Collect" && (
        <View style={styles.paymentSectionCard}>
          <View style={styles.paymentSectionIcon}><Feather name="plus-circle" size={22} color={colors.green} /></View>
          <Text style={styles.sectionTitle}>Add a payment</Text>
          <Text style={styles.paymentSectionCopy}>
            Choose the member, enter the amount received, and select how they paid. Their remaining balance updates automatically.
          </Text>
          <Button title="Start" onPress={() => onAdd()} disabled={!members.length} />
          {!members.length && <Empty label="Add a member before collecting a payment." />}
          {pendingInvoices.slice(0, 3).map((invoice) => (
            <Pressable key={invoice.id} style={styles.pendingQuickRow} onPress={() => onAdd(invoice)}>
              <View style={styles.rowMain}>
                <Text style={styles.rowTitle}>{invoice.member.fullName} · {invoice.planName}</Text>
                <Text style={styles.rowSub}>Outstanding · due {formatDate(invoice.dueDate)}</Text>
              </View>
              <Text style={[styles.money, { color: colors.orange }]}>₹{invoice.balance.toLocaleString("en-IN")}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {section === "History" && (
        <>
          <View style={styles.searchBox}>
            <Feather name="search" size={17} color={colors.muted} />
            <TextInput
              value={search}
              onChangeText={(value) => { setSearch(value); setPage(1); }}
              placeholder="Search member or transaction ID"
              placeholderTextColor="#A0AAA4"
              style={styles.searchInput}
            />
            {!!search && <Pressable onPress={() => { setSearch(""); setPage(1); }} hitSlop={6}><Feather name="x" size={15} color={colors.muted} /></Pressable>}
          </View>
          <View style={styles.filterHeading}>
            <Text style={styles.fieldLabel}>METHOD</Text>
            <Pressable onPress={() => setSort((value) => value === "newest" ? "oldest" : "newest")}>
              <Text style={styles.sectionAction}>Sort: {sort === "newest" ? "Newest" : "Oldest"}</Text>
            </Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
            {["ALL", ...methods].map((method) => (
              <FilterChip key={method} label={method === "ALL" ? "All" : method.replace(/_/g, " ")} active={methodFilter === method} onPress={() => { setMethodFilter(method); setPage(1); }} />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
            {["ALL", "RECORDED", "PENDING", "FAILED", "REFUNDED", "VOID"].map((status) => (
              <FilterChip key={status} label={status === "ALL" ? "All statuses" : paymentStatusLabel(status)} active={statusFilter === status} onPress={() => { setStatusFilter(status); setPage(1); }} />
            ))}
          </ScrollView>
          <View style={styles.sectionHeading}>
            <Text style={styles.sectionTitle}>{history?.total ?? 0} transactions</Text>
            <Button title="+ Record" onPress={() => onAdd()} compact disabled={!members.length} />
          </View>
          <View style={styles.panel}>
            {history?.data.map((payment, index) => (
              <PaymentTransaction
                key={payment.id}
                payment={payment}
                bordered={index > 0}
                onPress={() => void openDetails(payment)}
              />
            ))}
            {loadingHistory && <ActivityIndicator color={colors.green} style={{ margin: 15 }} />}
            {!loadingHistory && !history?.data.length && <Empty label="No transactions match these filters." />}
          </View>
          {!!history && history.data.length < history.total && (
            <Button title={loadingHistory ? "Loading..." : "Load more"} onPress={() => setPage((value) => value + 1)} disabled={loadingHistory} />
          )}
        </>
      )}

      {section === "Pending" && (
        <>
          <Text style={styles.sectionTitle}>Membership payments still due</Text>
          <Text style={styles.paymentSectionCopy}>See what each member has paid and what is left.</Text>
          <View style={styles.paymentSummaryGrid}>
            <PaymentSummary label="Still due" hint="Money to collect" value={pendingInvoices.reduce((sum, item) => sum + item.balance, 0)} icon="clock" color={colors.orange} />
            <PaymentSummary label="Members to follow up" hint="Unpaid or part-paid" value={pendingInvoices.length} icon="users" color={colors.ink} count />
          </View>
          <View style={styles.panel}>
            {pendingInvoices.map((invoice, index) => (
              <View key={invoice.id} style={[styles.pendingInvoice, index > 0 && styles.rowBorder]}>
                <View style={styles.pendingInvoiceTop}>
                  <View style={styles.rowMain}>
                    <Text style={styles.rowTitle}>{invoice.member.fullName}</Text>
                    <Text style={styles.rowSub}>{invoice.planName} · Due {formatDate(invoice.dueDate)}</Text>
                  </View>
                  <Text style={[styles.statusPill, invoice.status === "OVERDUE" ? styles.statusFailed : styles.statusPending]}>
                    {invoice.status === "OVERDUE" ? "Late" : invoice.status === "PARTIAL" ? "Part-paid" : "Unpaid"}
                  </Text>
                </View>
                <View style={styles.pendingAmounts}>
                  <Text style={styles.rowSub}>Fee ₹{invoice.totalFee.toLocaleString("en-IN")}</Text>
                  <Text style={styles.rowSub}>Already paid ₹{invoice.paidAmount.toLocaleString("en-IN")}</Text>
                  <Text style={[styles.money, { color: colors.orange }]}>Still due ₹{invoice.balance.toLocaleString("en-IN")}</Text>
                </View>
                <View style={styles.rowActions}>
                  <Button title="Collect" compact onPress={() => onAdd(invoice)} />
                  <Button
                    title={invoice.member.whatsappConsent ? "WhatsApp reminder" : "No WhatsApp consent"}
                    compact
                    disabled={!invoice.member.whatsappConsent || actionLoading}
                    onPress={() => void sendReminder(invoice)}
                  />
                  {members.some((member) => member.id === invoice.member.id) && (
                    <IconAction icon="user" label="Member details" onPress={() => {
                      const member = members.find((item) => item.id === invoice.member.id);
                      if (member) onViewHistory(member);
                    }} />
                  )}
                </View>
              </View>
            ))}
            {!pendingInvoices.length && <Empty label="No payments due right now. New invoices are created when you add a membership." />}
          </View>
        </>
      )}

      {section === "Receipts" && (
        <>
          <Text style={styles.paymentSectionCopy}>Receipts are available only for successful payments.</Text>
          <View style={styles.panel}>
            {payments.filter((payment) => payment.status === "RECORDED").map((payment, index) => (
              <PaymentTransaction
                key={payment.id}
                payment={payment}
                bordered={index > 0}
                onPress={() => void openReceipt(payment)}
              />
            ))}
            {!payments.some((payment) => payment.status === "RECORDED") && <Empty label="No successful payments to receipt yet." />}
          </View>
        </>
      )}

      {section === "Reports" && (
        <>
          <View style={styles.paymentSummaryGrid}>
            <PaymentSummary label="Net collection" value={reports?.totalCollected ?? 0} icon="trending-up" color={colors.green} />
            <PaymentSummary label="Refunds" value={reports?.refundedAmount ?? 0} icon="corner-up-left" color={colors.red} />
            <PaymentSummary label="Successful" value={reports?.successfulTransactions ?? 0} icon="check-circle" color={colors.green} count />
            <PaymentSummary label="Pending" value={reports?.pendingAmount ?? 0} icon="clock" color={colors.orange} />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
            {(["Daily", "Weekly", "Monthly", "Yearly"] as const).map((period) => (
              <FilterChip key={period} label={period} active={reportPeriod === period} onPress={() => setReportPeriod(period)} />
            ))}
          </ScrollView>
          <Text style={styles.sectionTitle}>Collections by method</Text>
          <View style={[styles.panel, styles.reportPanel]}>
            {!reports && <ActivityIndicator color={colors.green} />}
            {reports?.methodBreakdown.map((item) => {
              const max = Math.max(1, ...reports.methodBreakdown.map((entry) => entry.amount));
              return (
                <View key={item.method} style={styles.reportRow}>
                  <View style={styles.reportLabels}>
                    <Text style={styles.rowTitle}>{item.method.replace(/_/g, " ")}</Text>
                    <Text style={styles.money}>₹{item.amount.toLocaleString("en-IN")}</Text>
                  </View>
                  <View style={styles.reportTrack}><View style={[styles.reportBar, { width: `${Math.max(3, (item.amount / max) * 100)}%` }]} /></View>
                </View>
              );
            })}
            {reports && !reports.methodBreakdown.length && <Empty label="No successful collections in this period." />}
          </View>
          <Text style={styles.sectionTitle}>{reportPeriod} collection</Text>
          <View style={[styles.panel, styles.reportPanel]}>
            {reportRows.slice(-14).map((item) => (
              <View key={item.period} style={styles.reportLabels}>
                <Text style={styles.rowSub}>{reportPeriod === "Daily" || reportPeriod === "Weekly" ? formatDate(item.period) : item.period}</Text>
                <Text style={styles.money}>₹{item.amount.toLocaleString("en-IN")}</Text>
              </View>
            ))}
            {reports && !reportRows.length && <Empty label={`No ${reportPeriod.toLowerCase()} collection data yet.`} />}
          </View>
        </>
      )}

      {section === "More" && (
        <View style={styles.morePaymentOptions}>
          <Text style={styles.sectionTitle}>More payment tools</Text>
          <Text style={styles.paymentSectionCopy}>Choose what you want to do.</Text>
          <Pressable style={styles.morePaymentCard} onPress={() => setSection("Pending")}>
            <View style={styles.paymentSectionIcon}><Feather name="clock" size={20} color={colors.orange} /></View>
            <View style={styles.rowMain}>
              <Text style={styles.rowTitle}>Payments still due</Text>
              <Text style={styles.rowSub}>{pendingInvoices.length} membership balances to follow up</Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
          <Pressable style={styles.morePaymentCard} onPress={() => setSection("Receipts")}>
            <View style={styles.paymentSectionIcon}><Feather name="file-text" size={20} color={colors.green} /></View>
            <View style={styles.rowMain}>
              <Text style={styles.rowTitle}>Receipts</Text>
              <Text style={styles.rowSub}>View or share a payment receipt</Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
          <Pressable style={styles.morePaymentCard} onPress={() => setSection("Reports")}>
            <View style={styles.paymentSectionIcon}><Feather name="bar-chart-2" size={20} color={colors.purple} /></View>
            <View style={styles.rowMain}>
              <Text style={styles.rowTitle}>Reports</Text>
              <Text style={styles.rowSub}>Review collections by date and payment type</Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
        </View>
      )}

      <Modal visible={selectedPayment !== null && receipt === null} transparent animationType="fade" onRequestClose={() => setSelectedPayment(null)}>
        <View style={styles.paymentModalShade}>
          <View style={styles.paymentModalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.title}>Payment details</Text>
              <Pressable onPress={() => { setSelectedPayment(null); setDetails(null); }}><Feather name="x" size={22} color={colors.muted} /></Pressable>
            </View>
            {loadingDetails && <ActivityIndicator color={colors.green} />}
            {details && (
              <View>
                <Text style={styles.paymentDetailMember}>{details.member.fullName}</Text>
                <Text style={styles.paymentDetailAmount}>₹{details.amount.toLocaleString("en-IN")}</Text>
                <Text style={styles.paymentDetailSub}>{formatDate(details.paidAt)} · {details.method.replace(/_/g, " ")}</Text>
                <DetailLine label="Transaction ID" value={details.id} />
                <DetailLine label="Status" value={paymentStatusLabel(details.displayStatus ?? details.status)} />
                {!!details.transactionReference && <DetailLine label="Reference" value={details.transactionReference} />}
                {(details.refundedAmount ?? 0) > 0 && (
                  <DetailLine label="Refunded" value={`₹${details.refundedAmount!.toLocaleString("en-IN")}`} />
                )}
                <Pressable
                  onPress={() => setShowMoreDetails((value) => !value)}
                  style={styles.paymentMoreDetails}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showMoreDetails }}
                >
                  <Text style={styles.sectionAction}>
                    {showMoreDetails ? "Hide extra details" : "Show extra details"}
                  </Text>
                  <Feather
                    name={showMoreDetails ? "chevron-up" : "chevron-down"}
                    size={15}
                    color={colors.green}
                  />
                </Pressable>
                {showMoreDetails && (
                  <>
                    <DetailLine label="Membership" value={details.membership?.plan.name || "—"} />
                    <DetailLine label="Notes" value={details.notes || "—"} />
                    {!!details.refunds?.length && (
                      <DetailLine
                        label={`Latest refund · ${formatDate(details.refunds[0].createdAt)}`}
                        value={`₹${Number(details.refunds[0].amount).toLocaleString("en-IN")} ${details.refunds[0].reason ?? ""}`}
                      />
                    )}
                  </>
                )}
                {details.status === "RECORDED" && (
                  <>
                    <Field label="Refund amount" value={refundAmount} onChangeText={setRefundAmount} keyboardType="decimal-pad" />
                    <Field label="Refund reason (optional)" value={refundReason} onChangeText={setRefundReason} />
                    <View style={styles.popupActionRow}>
                      <Button title={actionLoading ? "Processing..." : "Refund"} compact stretch onPress={() => void refund()} disabled={actionLoading || !refundAmount} />
                      <Button title="Receipt" compact stretch onPress={() => void openReceipt(details)} />
                    </View>
                    <View style={styles.popupActionRow}>
                      {details.member.phone && details.member.whatsappConsent && (
                        <Button title={actionLoading ? "Sending..." : "WhatsApp"} compact stretch onPress={() => void sendConfirmation()} disabled={actionLoading} />
                      )}
                      <Button title="Edit" compact stretch onPress={() => { setSelectedPayment(null); onEdit(details); }} />
                      <Button title="Void" compact stretch onPress={() => { setSelectedPayment(null); onVoid(details); }} />
                    </View>
                  </>
                )}
              </View>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={receipt !== null} transparent animationType="fade" onRequestClose={() => setReceipt(null)}>
        <View style={styles.paymentModalShade}>
          <View style={styles.paymentModalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.title}>Receipt preview</Text>
              <Pressable onPress={() => setReceipt(null)}><Feather name="x" size={22} color={colors.muted} /></Pressable>
            </View>
            {receipt && (
              <>
                <View style={styles.receiptPreview}>
                  <Text style={styles.receiptGym}>{receipt.gymName}</Text>
                  <Text style={styles.rowSub}>PAYMENT RECEIPT · {receipt.receiptNumber}</Text>
                  <DetailLine label="Member" value={receipt.payment.member.fullName} />
                  <DetailLine label="Date" value={formatDate(receipt.payment.paidAt)} />
                  <DetailLine label="Amount received" value={`₹${receipt.payment.amount.toLocaleString("en-IN")}`} />
                  <DetailLine label="Method" value={receipt.payment.method.replace(/_/g, " ")} />
                  <DetailLine label="Transaction ID" value={receipt.payment.id} />
                  <DetailLine label="Membership" value={receipt.membershipName ?? "—"} />
                  <DetailLine label="Remaining balance" value={receipt.remainingBalance === null ? "—" : `₹${receipt.remainingBalance.toLocaleString("en-IN")}`} />
                </View>
                <Button title={actionLoading ? "Preparing..." : "Print / Save PDF"} onPress={() => void printReceipt()} disabled={actionLoading} />
                <Button title={actionLoading ? "Preparing..." : "Share PDF receipt"} onPress={() => void shareReceipt()} disabled={actionLoading} />
              </>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

function PaymentSummary({
  label,
  hint,
  value,
  icon,
  color,
  count = false,
}: {
  label: string;
  hint?: string;
  value: number;
  icon: keyof typeof Feather.glyphMap;
  color: string;
  count?: boolean;
}) {
  return (
    <View style={styles.paymentSummaryCard}>
      <View style={[styles.paymentSummaryIcon, { backgroundColor: color + "16" }]}>
        <Feather name={icon} size={16} color={color} />
      </View>
      <Text style={styles.paymentSummaryValue}>
        {count ? value.toLocaleString("en-IN") : `₹${value.toLocaleString("en-IN")}`}
      </Text>
      <Text style={styles.paymentSummaryLabel}>{label}</Text>
      {!!hint && <Text style={styles.paymentSummaryHint}>{hint}</Text>}
    </View>
  );
}

function PaymentTransaction({
  payment,
  bordered,
  onPress,
}: {
  payment: Payment;
  bordered: boolean;
  onPress: () => void;
}) {
  const status = payment.displayStatus ?? payment.status;
  const successful = payment.status === "RECORDED";
  return (
    <Pressable
      onPress={onPress}
      style={[styles.paymentTransaction, bordered && styles.rowBorder]}
      accessibilityRole="button"
    >
      <View style={[styles.roundIcon, { backgroundColor: successful ? colors.mint : "#FCE9E7" }]}>
        <Feather
          name={successful ? "arrow-down-left" : payment.status === "PENDING" ? "clock" : "slash"}
          size={16}
          color={successful ? colors.green : payment.status === "PENDING" ? colors.orange : colors.red}
        />
      </View>
      <View style={styles.rowMain}>
        <Text style={styles.rowTitle}>{payment.member.fullName}</Text>
        <Text style={styles.rowSub}>
          {formatDate(payment.paidAt)} · {payment.method.replace(/_/g, " ")}
        </Text>
        <Text numberOfLines={1} style={styles.paymentTransactionId}>ID · {payment.id}</Text>
      </View>
      <View style={styles.paymentTransactionRight}>
        <Text style={[styles.money, !successful && styles.inactiveText]}>
          ₹{payment.amount.toLocaleString("en-IN")}
        </Text>
        <Text style={[styles.statusPill, paymentStatusStyle(status)]}>
          {paymentStatusLabel(status)}
        </Text>
      </View>
    </Pressable>
  );
}

function FilterChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.filterChip, active && styles.filterChipActive]}
    >
      <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
        {label}
      </Text>
    </Pressable>
  );
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.paymentDetailLine}>
      <Text style={styles.paymentDetailLabel}>{label}</Text>
      <Text style={styles.paymentDetailValue}>{value}</Text>
    </View>
  );
}

function monthStartInput() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10);
}

function createIdempotencyKey() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
}

function paymentStatusLabel(status: string) {
  switch (status) {
    case "RECORDED": return "Paid";
    case "PARTIALLY_REFUNDED": return "Partial refund";
    case "REFUNDED": return "Refunded";
    case "VOID": return "Voided";
    case "PENDING": return "Pending";
    case "FAILED": return "Failed";
    case "OVERDUE": return "Overdue";
    case "PARTIAL": return "Partial";
    default: return status;
  }
}

function paymentStatusStyle(status: string) {
  if (status === "RECORDED") return styles.statusSuccess;
  if (status === "PENDING" || status === "PARTIAL") return styles.statusPending;
  if (status === "VOID" || status === "FAILED" || status === "OVERDUE") {
    return styles.statusFailed;
  }
  return styles.statusRefunded;
}

function receiptHtml(receipt: PaymentReceipt) {
  const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char] ?? char);
  const payment = receipt.payment;
  const balance = receipt.remainingBalance === null
    ? "Not applicable"
    : `₹${receipt.remainingBalance.toLocaleString("en-IN")}`;
  const rows = [
    ["Member", payment.member.fullName],
    ["Payment date", formatDate(payment.paidAt)],
    ["Amount received", `₹${payment.amount.toLocaleString("en-IN")}`],
    ["Payment method", payment.method.replace(/_/g, " ")],
    ["Transaction ID", payment.id],
    ["Membership", receipt.membershipName ?? "—"],
    ["Remaining balance", balance],
  ];
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>
    body{font-family:Arial,sans-serif;color:#15221E;padding:32px}.brand{color:#176B50;font-size:26px;font-weight:700}
    .receipt{max-width:640px;margin:auto;border:1px solid #E7ECE7;border-radius:16px;padding:28px}
    .muted{color:#78847E;font-size:12px;letter-spacing:1px;margin:8px 0 24px}
    .line{display:flex;justify-content:space-between;gap:20px;padding:13px 0;border-bottom:1px solid #E7ECE7}
    .line span:first-child{color:#78847E}.amount{font-size:30px;font-weight:700;color:#176B50;margin:12px 0}
    footer{margin-top:24px;color:#78847E;font-size:12px;text-align:center}
  </style></head><body><main class="receipt"><div class="brand">${escape(receipt.gymName)}</div>
    <div class="muted">PAYMENT RECEIPT · ${escape(receipt.receiptNumber)}</div>
    <div class="amount">₹${payment.amount.toLocaleString("en-IN")}</div>
    ${rows.map(([label, value]) => `<div class="line"><span>${escape(label)}</span><strong>${escape(value)}</strong></div>`).join("")}
    <footer>Thank you for your payment.</footer></main></body></html>`;
}

function PlansScreen({
  plans,
  onAdd,
  onEdit,
  onToggleStatus,
}: {
  plans: Plan[];
  onAdd: () => void;
  onEdit: (p: Plan) => void;
  onToggleStatus: (p: Plan) => void;
}) {
  const [planSearch, setPlanSearch] = useState("");
  const searchLower = planSearch.toLowerCase();
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "ACTIVE" | "ARCHIVED"
  >("ALL");
  const allFiltered = plans.filter((p) => {
    const matchesSearch =
      !planSearch || p.name.toLowerCase().includes(searchLower);
    const matchesStatus =
      statusFilter === "ALL" ||
      (statusFilter === "ACTIVE" ? p.isActive : !p.isActive);
    return matchesSearch && matchesStatus;
  });
  const active = allFiltered.filter((p) => p.isActive);
  const archived = allFiltered.filter((p) => !p.isActive);
  const activeCount = plans.filter((p) => p.isActive).length;
  const archivedCount = plans.length - activeCount;
  const renderPlan = (plan: Plan, i: number) => (
    <View
      key={plan.id}
      style={[styles.memberEntry, i > 0 && styles.rowBorder, !plan.isActive && { opacity: 0.55 }]}
    >
      <View style={styles.rowInfo}>
        <View style={[styles.roundIcon, { backgroundColor: plan.isActive ? colors.mint : colors.canvas }]}>
          <Feather name="layers" size={16} color={plan.isActive ? colors.green : colors.muted} />
        </View>
        <View style={styles.rowMain}>
          <Text style={styles.rowTitle}>{plan.name}</Text>
          <Text style={styles.rowSub}>
            {plan.durationDays} days · ₹{plan.price.toLocaleString("en-IN")}
            {plan.description ? ` · ${plan.description}` : ""}
          </Text>
        </View>
      </View>
      <View style={styles.rowActions}>
        <IconAction icon="edit-2" label="Edit" onPress={() => onEdit(plan)} />
        <IconAction
          icon={plan.isActive ? "trash-2" : "rotate-ccw"}
          label={plan.isActive ? "Archive" : "Reactivate"}
          color={plan.isActive ? colors.red : colors.green}
          onPress={() => onToggleStatus(plan)}
        />
      </View>
    </View>
  );
  return (
    <>
      <Text style={styles.eyebrow}>MEMBERSHIPS</Text>
      <Text style={styles.heading}>Plans</Text>
      <View style={styles.searchBox}>
        <Feather name="search" size={17} color={colors.muted} />
        <TextInput
          value={planSearch}
          onChangeText={setPlanSearch}
          placeholder="Search plans"
          placeholderTextColor="#A0AAA4"
          style={styles.searchInput}
        />
        {!!planSearch && (
          <Pressable onPress={() => setPlanSearch("")} hitSlop={6}>
            <Feather name="x" size={15} color={colors.muted} />
          </Pressable>
        )}
      </View>
      <View style={styles.filterRow}>
        {(
          [
            ["ALL", `All (${plans.length})`],
            ["ACTIVE", `Active (${activeCount})`],
            ["ARCHIVED", `Archived (${archivedCount})`],
          ] as const
        ).map(([f, label]) => (
          <Pressable
            key={f}
            onPress={() => setStatusFilter(f)}
            style={[
              styles.filterChip,
              statusFilter === f && styles.filterChipActive,
            ]}
          >
            <Text
              style={[
                styles.filterChipText,
                statusFilter === f && styles.filterChipTextActive,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>
          {active.length} active plan{active.length !== 1 ? "s" : ""}
        </Text>
        <Button title="+ Add plan" onPress={onAdd} compact />
      </View>
      {active.length === 0 && (
        <View style={styles.panel}>
          <Empty
            label={
              planSearch || statusFilter !== "ALL"
                ? "No plans match your search."
                : "No membership plans available yet. Tap + Add plan to create one."
            }
          />
        </View>
      )}
      {active.length > 0 && (
        <View style={styles.panel}>
          {active.map((p, i) => renderPlan(p, i))}
        </View>
      )}
      {archived.length > 0 && statusFilter !== "ACTIVE" && (
        <>
          <SectionTitle title={`Archived (${archived.length})`} />
          <View style={styles.panel}>
            {archived.map((p, i) => renderPlan(p, i))}
          </View>
        </>
      )}
    </>
  );
}

function ProfileScreen({
  profile,
  dashboard,
  members,
  plans,
  payments,
  onProfileUpdated,
  onConfirmDialog,
  onAccountDeleted,
  onLogout,
}: {
  profile: OwnerProfile | null;
  dashboard: Dashboard | null;
  members: Member[];
  plans: Plan[];
  payments: Payment[];
  onProfileUpdated: (p: OwnerProfile) => void;
  onConfirmDialog: (config: ConfirmConfig) => void;
  onAccountDeleted: () => void;
  onLogout: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState("");

  const openEdit = () => {
    setForm({
      ownerName: profile?.ownerName ?? "",
      gymName: profile?.gymName ?? "",
      email: profile?.email ?? "",
    });
    setLocalError("");
    setEditing(true);
  };
  const openPasswordChange = () => {
    setForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    setLocalError("");
    setChangingPassword(true);
  };

  const saveProfile = async () => {
    setSaving(true);
    setLocalError("");
    try {
      const u = await api.updateProfile({
        ownerName: form.ownerName,
        gymName: form.gymName,
        email: form.email,
      });
      onProfileUpdated(u);
      setEditing(false);
    } catch (e) {
      setLocalError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const savePassword = async () => {
    if (form.newPassword !== form.confirmPassword) {
      setLocalError("New passwords do not match.");
      return;
    }
    if ((form.newPassword ?? "").length < 7) {
      setLocalError("New password must be at least 7 characters.");
      return;
    }
    setSaving(true);
    setLocalError("");
    try {
      const u = await api.updateProfile({
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      onProfileUpdated(u);
      setChangingPassword(false);
      onConfirmDialog({
        icon: "check-circle",
        iconColor: colors.green,
        title: "Password updated",
        message: "Your password has been changed.",
        confirmText: "Got it",
        cancelText: null,
        onConfirm: () => {},
      });
    } catch (e) {
      setLocalError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const deleteAccount = async () => {
    if (!deletePassword) {
      setLocalError("Enter your current password to delete the account.");
      return;
    }
    setSaving(true);
    setLocalError("");
    try {
      await api.deleteAccount(deletePassword);
      await api.logout();
      setDeletingAccount(false);
      onConfirmDialog({
        icon: "check-circle",
        iconColor: colors.green,
        title: "Account deleted",
        message: "Your account and gym data have been permanently deleted.",
        confirmText: "Done",
        cancelText: null,
        onConfirm: onAccountDeleted,
      });
    } catch (e) {
      setLocalError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const activeMembers = members.filter((m) => m.status === "ACTIVE").length;
  const activePlans = plans.filter((p) => p.isActive).length;
  const recordedPayments = payments.filter((p) => p.status === "RECORDED");
  const totalRevenue = recordedPayments.reduce((s, p) => s + p.amount, 0);
  const initials = (profile?.ownerName ?? "GY")
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const memberSince = profile?.createdAt
    ? new Date(profile.createdAt).toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric",
      })
    : "—";

  const confirmLogout = () => {
    onLogout();
  };

  return (
    <>
      <Text style={styles.eyebrow}>ACCOUNT</Text>
      <Text style={styles.heading}>Profile</Text>

      <View style={styles.profileCard}>
        <View style={styles.profileAvatarLarge}>
          <Text style={styles.profileAvatarText}>{initials}</Text>
        </View>
        <View style={styles.profileInfo}>
          <Text style={styles.profileName}>{profile?.ownerName ?? "—"}</Text>
          <Text style={styles.profileEmail}>
            {profile?.gymName ?? dashboard?.gymName ?? "—"}
          </Text>
          <Text style={styles.profileMeta}>
            {profile?.email ?? "—"} · since {memberSince}
          </Text>
        </View>
        <Pressable onPress={openEdit} style={styles.profileEditBtn}>
          <Feather name="edit-2" size={15} color={colors.green} />
        </Pressable>
      </View>

      {/* <SectionTitle title="Your gym at a glance" /> */}
      {/* <View style={styles.metricGrid}>
        <Metric icon="users" label="Total members" value={members.length} />
        <Metric
          icon="user-check"
          label="Active members"
          value={activeMembers}
        />
        <Metric icon="layers" label="Active plans" value={activePlans} />
        <Metric
          icon="credit-card"
          label="Recorded payments"
          value={recordedPayments.length}
        />
      </View> */}
      <View style={styles.heroCard}>
        <View style={styles.heroTop}>
          <Text style={styles.heroLabel}>ALL-TIME REVENUE</Text>
          <View style={styles.heroIcon}>
            <Feather name="trending-up" size={17} color="#AEE3BD" />
          </View>
        </View>
        <Text style={styles.heroAmount}>
          ₹{totalRevenue.toLocaleString("en-IN")}
        </Text>
        <Text style={styles.heroHint}>
          {recordedPayments.length} recorded payments
        </Text>
      </View>

      <SectionTitle title="Your plan — Starter (Free)" />
      <View style={styles.panel}>
        {(
          [
            [
              "users",
              "Member management",
              "Add, edit, deactivate & search members",
            ],
            ["layers", "Membership plans", "Custom duration and pricing"],
            [
              "credit-card",
              "Manual payments",
              "Record cash, UPI & card payments",
            ],
            ["shield", "Secure workspace", "Your gym data is fully private"],
          ] as [keyof typeof Feather.glyphMap, string, string][]
        ).map(([icon, title, desc], i) => (
          <View
            key={title}
            style={[styles.featureRow, i > 0 && styles.rowBorder]}
          >
            <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}>
              <Feather name={icon} size={15} color={colors.green} />
            </View>
            <View style={styles.rowMain}>
              <Text style={styles.rowTitle}>{title}</Text>
              <Text style={styles.rowSub}>{desc}</Text>
            </View>
            <Feather name="check" size={14} color={colors.green} />
          </View>
        ))}
      </View>

      <SectionTitle title="Account" />
      <View style={styles.panel}>
        <Pressable style={styles.featureRow} onPress={openEdit}>
          <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}>
            <Feather name="edit" size={15} color={colors.green} />
          </View>
          <View style={styles.rowMain}>
            <Text style={styles.rowTitle}>Edit profile</Text>
            <Text style={styles.rowSub}>
              Update your name, gym name, or email
            </Text>
          </View>
          <Feather name="chevron-right" size={16} color={colors.muted} />
        </Pressable>
        <Pressable
          style={[styles.featureRow, styles.rowBorder]}
          onPress={openPasswordChange}
        >
          <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}>
            <Feather name="lock" size={15} color={colors.green} />
          </View>
          <View style={styles.rowMain}>
            <Text style={styles.rowTitle}>Change password</Text>
            <Text style={styles.rowSub}>Update your login password</Text>
          </View>
          <Feather name="chevron-right" size={16} color={colors.muted} />
        </Pressable>
        <Pressable
          style={[styles.featureRow, styles.rowBorder]}
          onPress={() => {
            setDeletePassword("");
            setLocalError("");
            setDeletingAccount(true);
          }}
        >
          <View style={[styles.roundIcon, { backgroundColor: "#FCE9E7" }]}>
            <Feather name="trash-2" size={15} color={colors.red} />
          </View>
          <View style={styles.rowMain}>
            <Text style={[styles.rowTitle, { color: colors.red }]}>
              Delete account
            </Text>
            <Text style={styles.rowSub}>Permanently erase your account and gym data</Text>
          </View>
          <Feather name="chevron-right" size={16} color={colors.muted} />
        </Pressable>
        <Pressable
          style={[styles.featureRow, styles.rowBorder]}
          onPress={confirmLogout}
        >
          <View style={[styles.roundIcon, { backgroundColor: "#FCE9E7" }]}>
            <Feather name="log-out" size={15} color={colors.red} />
          </View>
          <View style={styles.rowMain}>
            <Text style={[styles.rowTitle, { color: colors.red }]}>
              Sign out
            </Text>
            <Text style={styles.rowSub}>You'll need to sign in again</Text>
          </View>
        </Pressable>
      </View>

      <Modal
        visible={editing}
        transparent
        animationType="slide"
        onRequestClose={() => setEditing(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalShade}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={[styles.modalCard, styles.popupCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.title}>Edit profile</Text>
              <Pressable onPress={() => setEditing(false)}>
                <Feather name="x" size={22} color={colors.muted} />
              </Pressable>
            </View>
            <Field
              label="Your name"
              value={form.ownerName ?? ""}
              onChangeText={(v) => setForm({ ...form, ownerName: v })}
            />
            <Field
              label="Gym name"
              value={form.gymName ?? ""}
              onChangeText={(v) => setForm({ ...form, gymName: v })}
            />
            <Field
              label="Email address"
              value={form.email ?? ""}
              onChangeText={(v) => setForm({ ...form, email: v })}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            {!!localError && <Text style={styles.error}>{localError}</Text>}
            <Button
              title={saving ? "Saving..." : "Save changes"}
              onPress={() => {
                void saveProfile();
              }}
              disabled={saving}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={changingPassword}
        transparent
        animationType="slide"
        onRequestClose={() => setChangingPassword(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalShade}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={[styles.modalCard, styles.popupCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.title}>Change password</Text>
              <Pressable onPress={() => setChangingPassword(false)}>
                <Feather name="x" size={22} color={colors.muted} />
              </Pressable>
            </View>
            <Field
              label="Current password"
              value={form.currentPassword ?? ""}
              onChangeText={(v) => setForm({ ...form, currentPassword: v })}
              secureTextEntry
            />
            <Field
              label="New password"
              value={form.newPassword ?? ""}
              onChangeText={(v) => setForm({ ...form, newPassword: v })}
              secureTextEntry
            />
            <Field
              label="Confirm new password"
              value={form.confirmPassword ?? ""}
              onChangeText={(v) => setForm({ ...form, confirmPassword: v })}
              secureTextEntry
            />
            {!!localError && <Text style={styles.error}>{localError}</Text>}
            <Button
              title={saving ? "Saving..." : "Update password"}
              onPress={() => {
                void savePassword();
              }}
              disabled={saving}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <Modal
        visible={deletingAccount}
        transparent
        animationType="slide"
        onRequestClose={() => setDeletingAccount(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalShade}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={[styles.modalCard, styles.popupCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.title}>Delete account permanently?</Text>
              <Pressable onPress={() => setDeletingAccount(false)}>
                <Feather name="x" size={22} color={colors.muted} />
              </Pressable>
            </View>
            <Text style={styles.confirmMessage}>
              This permanently deletes the owner account and all gym members,
              plans, memberships, payments, invoices, and refunds.
            </Text>
            <Field
              label="Current password"
              value={deletePassword}
              onChangeText={setDeletePassword}
              secureTextEntry
            />
            {!!localError && <Text style={styles.error}>{localError}</Text>}
            <Button
              title={saving ? "Deleting..." : "Delete permanently"}
              onPress={() => {
                void deleteAccount();
              }}
              disabled={saving || !deletePassword}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

function LockedFeatureBanner({
  icon,
  title,
  desc,
  plan,
}: {
  icon: keyof typeof Feather.glyphMap;
  title: string;
  desc: string;
  plan: string;
}) {
  return (
    <View style={styles.lockedBanner}>
      <View style={[styles.roundIcon, { backgroundColor: "#F5F0FF" }]}>
        <Feather name={icon} size={15} color={colors.purple} />
      </View>
      <View style={styles.rowMain}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub}>{desc}</Text>
      </View>
      <View style={[styles.planBadge, plan === "Pro" && styles.planBadgePro]}>
        <Text
          style={[
            styles.planBadgeText,
            plan === "Pro" && styles.planBadgeTextPro,
          ]}
        >
          {plan}
        </Text>
      </View>
    </View>
  );
}

function EntryModal({
  visible,
  type,
  form,
  setForm,
  members,
  plans,
  pendingInvoices,
  selectedInvoice,
  saving,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  type:
    | "member"
    | "editMember"
    | "plan"
    | "editPlan"
    | "payment"
    | "editPayment"
    | null;
  form: Record<string, string>;
  setForm: (v: Record<string, string>) => void;
  members: Member[];
  plans: Plan[];
  pendingInvoices: PendingInvoice[];
  selectedInvoice: PendingInvoice | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const [memberSearch, setMemberSearch] = useState("");
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<Payment["method"]>("CASH");
  const [showPaymentOptions, setShowPaymentOptions] = useState(false);
  const selectedMember = members.find((member) => member.id === form.memberId);
  const memberInvoices = pendingInvoices.filter((invoice) => invoice.member.id === form.memberId);
  const matchingInvoices = memberInvoices.filter((invoice) =>
    invoice.planName.toLowerCase().includes(invoiceSearch.trim().toLowerCase()),
  );
  const matchingMembers = members.filter((member) =>
    `${member.fullName} ${member.phone}`
      .toLowerCase()
      .includes(memberSearch.trim().toLowerCase()),
  );
  const selectedPaymentInvoice = memberInvoices.find((invoice) => invoice.id === form.invoiceId);
  const amountValue = Number(form.amount);
  const memberInvalid = type === "member" && (
    (form.fullName ?? "").trim().length < 2 ||
    (form.phone ?? "").trim().length < 7
  );
  const editMemberInvalid = type === "editMember" && (
    (form.fullName ?? "").trim().length < 2 ||
    (form.phone ?? "").trim().length < 7
  );
  const planInvalid = (type === "plan" || type === "editPlan") && (
    (form.name ?? "").trim().length < 2 ||
    !Number.isFinite(Number(form.durationDays)) ||
    Number(form.durationDays) < 1 ||
    !Number.isFinite(Number(form.price)) ||
    Number(form.price) <= 0
  );
  const paymentInvalid = type === "payment" && (
    !form.memberId ||
    !Number.isFinite(amountValue) ||
    amountValue <= 0 ||
    (selectedPaymentInvoice && amountValue > selectedPaymentInvoice.balance && form.allowAdvance !== "true") ||
    (!selectedPaymentInvoice && form.allowAdvance !== "true") ||
    (paymentMethod === "RAZORPAY" && !selectedPaymentInvoice)
  );
  useEffect(() => {
    if (type === "payment") {
      const memberId = selectedInvoice?.member.id ?? form.memberId ?? members[0]?.id ?? "";
      const invoice = selectedInvoice ?? pendingInvoices.find((item) => item.member.id === memberId);
      setForm({
        ...form,
        memberId,
        invoiceId: invoice?.id ?? "",
        membershipId: invoice?.membershipId ?? "",
        amount: invoice ? String(invoice.balance) : form.amount ?? "",
        paidAt: form.paidAt ?? new Date().toISOString().slice(0, 10),
        method: form.method ?? "CASH",
        allowAdvance: invoice ? "false" : form.allowAdvance ?? "false",
      });
      setPaymentMethod((form.method as Payment["method"]) || "CASH");
      setMemberSearch("");
      setInvoiceSearch("");
      setShowPaymentOptions(false);
    }
    if (type === "editPayment" && form.method)
      setPaymentMethod(form.method as Payment["method"]);
    if (type !== "editPayment" && type !== "payment") setPaymentMethod("CASH");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const title =
    type === "member"
      ? "Add member"
      : type === "editMember"
        ? "Edit member"
        : type === "plan"
          ? "Create a plan"
          : type === "editPlan"
            ? "Edit plan"
            : type === "editPayment"
              ? "Edit payment"
              : "Record payment";

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.modalShade}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[styles.modalCard, styles.popupCard]}>
          <View style={styles.modalHeader}>
            <Text style={styles.title}>{title}</Text>
            <Pressable onPress={onClose}>
              <Feather name="x" size={22} color={colors.muted} />
            </Pressable>
          </View>
          {(type === "member" || type === "editMember") && (
            <>
              <Field
                label="Full name"
                value={form.fullName ?? ""}
                onChangeText={(v) => setForm({ ...form, fullName: v })}
              />
              <Field
                label="Mobile number"
                value={form.phone ?? ""}
                onChangeText={(v) => setForm({ ...form, phone: v })}
                keyboardType="phone-pad"
              />
              <Field
                label="Email (optional)"
                value={form.email ?? ""}
                onChangeText={(v) => setForm({ ...form, email: v })}
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <Pressable
                onPress={() => setForm({
                  ...form,
                  whatsappConsent: form.whatsappConsent === "true" ? "false" : "true",
                })}
                style={styles.consentToggle}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: form.whatsappConsent === "true" }}
              >
                <Feather
                  name={form.whatsappConsent === "true" ? "check-square" : "square"}
                  size={18}
                  color={form.whatsappConsent === "true" ? colors.green : colors.muted}
                />
                <Text style={styles.consentText}>
                  Member consents to WhatsApp payment and renewal messages
                </Text>
              </Pressable>
              {type === "member" &&
                plans.filter((p) => p.isActive).length > 0 && (
                  <>
                    <Text style={[styles.fieldLabel, { marginTop: 16 }]}>
                      MEMBERSHIP PLAN (OPTIONAL)
                    </Text>
                    <View style={styles.methods}>
                      {plans
                        .filter((p) => p.isActive)
                        .map((plan) => (
                          <Pressable
                            key={plan.id}
                            onPress={() =>
                              setForm({
                                ...form,
                                planId: form.planId === plan.id ? "" : plan.id,
                                paidAmount:
                                  form.planId === plan.id
                                    ? ""
                                    : String(plan.price),
                                paymentMethod: "CASH",
                              })
                            }
                            style={[
                              styles.choice,
                              form.planId === plan.id && styles.choiceActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.choiceText,
                                form.planId === plan.id &&
                                  styles.choiceTextActive,
                              ]}
                            >
                              {plan.name} \u00b7 \u20b9{plan.price}
                            </Text>
                          </Pressable>
                        ))}
                    </View>
                    {!!form.planId && (
                      <>
                        <Field
                          label="Amount paid (optional)"
                          value={form.paidAmount ?? ""}
                          onChangeText={(v) =>
                            setForm({ ...form, paidAmount: v })
                          }
                          keyboardType="decimal-pad"
                        />
                        {!!form.paidAmount && (
                          <>
                            <Text style={styles.fieldLabel}>
                              PAYMENT METHOD
                            </Text>
                            <View style={styles.methods}>
                              {(
                                [
                                  "CASH",
                                  "UPI",
                                  "CARD",
                                  "BANK_TRANSFER",
                                ] as Payment["method"][]
                              ).map((m) => (
                                <Pressable
                                  key={m}
                                  onPress={() =>
                                    setForm({ ...form, paymentMethod: m })
                                  }
                                  style={[
                                    styles.choice,
                                    (form.paymentMethod || "CASH") === m &&
                                      styles.choiceActive,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.choiceText,
                                      (form.paymentMethod || "CASH") === m &&
                                        styles.choiceTextActive,
                                    ]}
                                  >
                                    {m.replace("_", " ")}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          </>
                        )}
                        <Text style={styles.helper}>
                          Membership starts today. Leave payment blank to record
                          later.
                        </Text>
                      </>
                    )}
                  </>
                )}
            </>
          )}
          {(type === "plan" || type === "editPlan") && (
            <>
              <Field
                label="Plan name"
                value={form.name ?? ""}
                onChangeText={(v) => setForm({ ...form, name: v })}
              />
              <Field
                label="Duration (days)"
                value={form.durationDays ?? ""}
                onChangeText={(v) => setForm({ ...form, durationDays: v })}
                keyboardType="number-pad"
              />
              <Field
                label="Price (\u20b9)"
                value={form.price ?? ""}
                onChangeText={(v) => setForm({ ...form, price: v })}
                keyboardType="decimal-pad"
              />
              <Field
                label="Description (optional)"
                value={form.description ?? ""}
                onChangeText={(v) => setForm({ ...form, description: v })}
              />
            </>
          )}
          {type === "payment" && (
            <>
              <Field
                label="Member"
                value={memberSearch}
                onChangeText={setMemberSearch}
                placeholder="Type a member name or phone"
              />
              <View style={[styles.methods, styles.popupChoices]}>
                {matchingMembers.slice(0, 4)
                  .map((member) => (
                    <Pressable
                      key={member.id}
                      onPress={() => {
                        const invoice = pendingInvoices.find((item) => item.member.id === member.id);
                        setInvoiceSearch("");
                        setForm({
                          ...form,
                          memberId: member.id,
                          invoiceId: invoice?.id ?? "",
                          membershipId: invoice?.membershipId ?? "",
                          amount: invoice ? String(invoice.balance) : "",
                          allowAdvance: invoice ? "false" : "false",
                        });
                      }}
                      style={[
                        styles.choice,
                        form.memberId === member.id && styles.choiceActive,
                      ]}
                    >
                      <Text style={[
                        styles.choiceText,
                        form.memberId === member.id && styles.choiceTextActive,
                      ]}>
                        {member.fullName}
                      </Text>
                    </Pressable>
                  ))}
              </View>
              {matchingMembers.length > 4 && (
                <Text style={styles.helper}>Showing 4 matches. Refine the name or phone to find another member.</Text>
              )}
              {selectedMember && (
                <>
                  <Text style={styles.fieldLabel}>MEMBERSHIP BALANCE</Text>
                  {memberInvoices.length ? (
                    <>
                      <Text style={styles.helper}>Choose which membership this payment is for.</Text>
                      {memberInvoices.length > 3 && (
                        <Field
                          label="Find membership"
                          value={invoiceSearch}
                          onChangeText={setInvoiceSearch}
                          placeholder="Type a plan name"
                        />
                      )}
                    <View style={[styles.methods, styles.popupChoices]}>
                      {matchingInvoices.slice(0, 3).map((invoice) => (
                        <Pressable
                          key={invoice.id}
                          onPress={() => setForm({
                            ...form,
                            invoiceId: invoice.id,
                            membershipId: invoice.membershipId,
                            amount: String(invoice.balance),
                            allowAdvance: "false",
                          })}
                          style={[
                            styles.choice,
                            form.invoiceId === invoice.id && styles.choiceActive,
                          ]}
                        >
                          <Text style={[
                            styles.choiceText,
                            form.invoiceId === invoice.id && styles.choiceTextActive,
                          ]}>
                            {invoice.planName} · ₹{invoice.balance.toLocaleString("en-IN")} left
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                      {matchingInvoices.length > 3 && (
                        <Text style={styles.helper}>Showing 3 matches. Refine the plan name to find another membership.</Text>
                      )}
                    </>
                  ) : (
                    <Text style={styles.helper}>
                      This member has no unpaid balance. If you are taking money in advance, mark it as a credit below.
                    </Text>
                  )}
                  {selectedPaymentInvoice && (
                    <Text style={styles.helper}>
                      ₹{selectedPaymentInvoice.balance.toLocaleString("en-IN")} remains on this membership.
                    </Text>
                  )}
                  <Field
                    label="Amount received (₹)"
                    value={form.amount ?? ""}
                    onChangeText={(value) => setForm({ ...form, amount: value })}
                    keyboardType="decimal-pad"
                  />
                  {selectedPaymentInvoice && amountValue > selectedPaymentInvoice.balance && (
                    <Text style={styles.paymentFormWarning}>
                      Amount is above the remaining balance. Mark it as an advance to continue.
                    </Text>
                  )}
                  {(!selectedPaymentInvoice || amountValue > selectedPaymentInvoice.balance) && (
                    <Pressable
                      onPress={() => setForm({
                        ...form,
                        allowAdvance: form.allowAdvance === "true" ? "false" : "true",
                      })}
                      style={styles.consentToggle}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: form.allowAdvance === "true" }}
                    >
                      <Feather
                        name={form.allowAdvance === "true" ? "check-square" : "square"}
                        size={18}
                        color={form.allowAdvance === "true" ? colors.green : colors.muted}
                      />
                      <Text style={styles.consentText}>Save extra money as advance credit</Text>
                    </Pressable>
                  )}
                </>
              )}
              <Text style={styles.fieldLabel}>HOW DID THEY PAY?</Text>
              <View style={styles.methods}>
                {(
                  ["CASH", "UPI", "BANK_TRANSFER", "CARD", "RAZORPAY"] as Payment["method"][]
                ).map((method) => (
                  <Pressable
                    key={method}
                    onPress={() => {
                      setPaymentMethod(method);
                      setForm({ ...form, method });
                    }}
                    style={[
                      styles.choice,
                      paymentMethod === method && styles.choiceActive,
                    ]}
                  >
                    <Text style={[
                      styles.choiceText,
                      paymentMethod === method && styles.choiceTextActive,
                    ]}>
                      {method.replace(/_/g, " ")}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Pressable
                onPress={() => setShowPaymentOptions((value) => !value)}
                style={styles.paymentOptionsToggle}
                accessibilityRole="button"
                accessibilityState={{ expanded: showPaymentOptions }}
              >
                <Text style={styles.sectionAction}>
                  {showPaymentOptions ? "Hide optional details" : "Add date, reference or note (optional)"}
                </Text>
                <Feather name={showPaymentOptions ? "chevron-up" : "chevron-down"} size={16} color={colors.green} />
              </Pressable>
              {showPaymentOptions && (
                <>
                  <Field
                    label="Payment date"
                    value={form.paidAt ?? ""}
                    onChangeText={(value) => setForm({ ...form, paidAt: value })}
                    placeholder="YYYY-MM-DD"
                  />
                  <Field
                    label="Reference number (optional)"
                    value={form.transactionReference ?? ""}
                    onChangeText={(value) => setForm({ ...form, transactionReference: value })}
                  />
                  <Field
                    label="Note (optional)"
                    value={form.notes ?? ""}
                    onChangeText={(value) => setForm({ ...form, notes: value })}
                  />
                </>
              )}
            </>
          )}
          {type === "editPayment" && (
            <>
              <Text style={styles.paymentSectionCopy}>
                Transaction amount and status stay in the financial record. You can update its method, reference, or notes.
              </Text>
              <Text style={styles.fieldLabel}>PAYMENT METHOD</Text>
              <View style={styles.methods}>
                {(["CASH", "UPI", "BANK_TRANSFER", "CARD", "RAZORPAY"] as Payment["method"][]).map((method) => (
                  <Pressable
                    key={method}
                    onPress={() => {
                      setPaymentMethod(method);
                      setForm({ ...form, method });
                    }}
                    style={[styles.choice, paymentMethod === method && styles.choiceActive]}
                  >
                    <Text style={[styles.choiceText, paymentMethod === method && styles.choiceTextActive]}>
                      {method.replace(/_/g, " ")}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Field
                label="Transaction reference"
                value={form.transactionReference ?? ""}
                onChangeText={(value) => setForm({ ...form, transactionReference: value })}
              />
              <Field
                label="Notes"
                value={form.notes ?? ""}
                onChangeText={(value) => setForm({ ...form, notes: value })}
              />
            </>
          )}
          <Button
            title={
              saving
                ? "Saving..."
                : type === "member"
                  ? "Save member"
                  : type === "editMember"
                    ? "Update member"
                    : type === "plan"
                      ? "Save plan"
                      : type === "editPlan"
                        ? "Update plan"
                        : type === "editPayment"
                          ? "Update payment"
                          : "Save payment"
            }
            onPress={onSubmit}
            disabled={saving || memberInvalid || editMemberInvalid || planInvalid || paymentInvalid}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function MembershipModal({
  member,
  visible,
  plans,
  onConfirmDialog,
  onClose,
  onError,
  onSaved,
}: {
  member: Member | null;
  visible: boolean;
  plans: Plan[];
  onConfirmDialog: (config: ConfirmConfig) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
  onSaved: () => Promise<void>;
}) {
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Membership | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [paymentMethod, setPaymentMethod] = useState<Payment["method"]>("CASH");
  const [planSearch, setPlanSearch] = useState("");
  const mutationLock = useRef(false);
  const activePlans = plans.filter((p) => p.isActive);
  const matchingPlans = activePlans.filter((plan) =>
    plan.name.toLowerCase().includes(planSearch.trim().toLowerCase()),
  );

  useEffect(() => {
    if (!member) return;
    let active = true;
    setMemberships([]);
    setForm({});
    setEditing(null);
    setPlanSearch("");
    setLoading(true);
    api
      .memberships(member.id)
      .then((r) => {
        if (active) setMemberships(r);
      })
      .catch((e: unknown) => {
        if (active) onError(e);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [member?.id]);

  const reloadMemberships = async () => {
    if (member) setMemberships(await api.memberships(member.id));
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
        if (!form.planId) throw new Error("Choose an active plan.");
        await api.createMembership(member.id, {
          planId: form.planId,
          ...(form.paidAmount
            ? { paidAmount: Number(form.paidAmount), paymentMethod }
            : {}),
        });
      }
      setEditing(null);
      setForm({});
      setPaymentMethod("CASH");
      await reloadMemberships();
      await onSaved();
    } catch (e) {
      onError(e);
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  };

  const changeMembershipStatus = (ms: Membership) => {
    const reactivate = ms.status === "CANCELLED";
    onConfirmDialog({
      icon: reactivate ? "rotate-ccw" : "slash",
      iconColor: reactivate ? colors.green : colors.red,
      title: reactivate ? "Reactivate membership?" : "Cancel membership?",
      message: reactivate
        ? "This membership will be active again."
        : "The record will be kept in history.",
      confirmText: reactivate ? "Reactivate" : "Cancel membership",
      cancelText: "Keep",
      danger: !reactivate,
      onConfirm: () => {
        const action = reactivate
          ? api.updateMembership(ms.id, { status: "ACTIVE" })
          : api.cancelMembership(ms.id);
        void action
          .then(async () => {
            await reloadMemberships();
            await onSaved();
          })
          .catch(onError);
      },
    });
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.modalShade}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[styles.modalCard, styles.popupCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.title}>
                Memberships \u00b7 {member?.fullName}
              </Text>
              <Pressable onPress={onClose}>
                <Feather name="x" size={22} color={colors.muted} />
              </Pressable>
            </View>
            {loading ? (
              <ActivityIndicator color={colors.green} />
            ) : memberships.length === 0 ? (
              <Empty label="No memberships yet" />
            ) : (
              <View style={styles.panel}>
                {memberships.slice(0, 2).map((ms, index) => {
                  const expired =
                    ms.status === "EXPIRED" ||
                    (ms.status === "CANCELLED" &&
                      new Date(ms.endDate) < new Date());
                  const canReactivate = ms.status === "CANCELLED" && !expired;
                  return (
                    <View
                      key={ms.id}
                      style={[styles.listRow, index > 0 && styles.rowBorder]}
                    >
                      <View style={styles.rowMain}>
                        <Text style={styles.rowTitle}>{ms.plan.name}</Text>
                        <Text style={styles.rowSub}>
                          {formatMembershipDate(ms.startDate)} \u2013{" "}
                          {formatMembershipDate(ms.endDate)} \u00b7{" "}
                          {ms.status.toLowerCase()}
                        </Text>
                      </View>
                      <View style={styles.rowActions}>
                        {expired && (
                          <Pressable
                            onPress={() => {
                              setEditing(null);
                              setForm({
                                planId: activePlans.some(
                                  (p) => p.id === ms.planId,
                                )
                                  ? ms.planId
                                  : "",
                              });
                            }}
                            style={styles.checkButton}
                          >
                            <Text style={styles.checkButtonText}>Renew</Text>
                          </Pressable>
                        )}
                        <Pressable
                          onPress={() => {
                            setEditing(ms);
                            setForm({
                              startDate: ms.startDate.slice(0, 10),
                              endDate: ms.endDate.slice(0, 10),
                            });
                          }}
                          style={styles.rowAction}
                        >
                          <Feather
                            name="edit-2"
                            size={14}
                            color={colors.green}
                          />
                        </Pressable>
                        {ms.status === "ACTIVE" && (
                          <Pressable
                            onPress={() => changeMembershipStatus(ms)}
                            style={styles.rowAction}
                          >
                            <Feather name="x" size={15} color={colors.red} />
                          </Pressable>
                        )}
                        {canReactivate && (
                          <Pressable
                            onPress={() => changeMembershipStatus(ms)}
                            style={styles.rowAction}
                          >
                            <Feather
                              name="rotate-ccw"
                              size={15}
                              color={colors.green}
                            />
                          </Pressable>
                        )}
                      </View>
                    </View>
                  );
                })}
                {memberships.length > 2 && (
                  <Text style={styles.helper}>
                    Showing the 2 most recent of {memberships.length} memberships.
                  </Text>
                )}
              </View>
            )}
            <SectionTitle
              title={editing ? "Edit membership" : "Add or renew membership"}
            />
            {member?.status !== "ACTIVE" && !editing ? (
              <Empty label="Reactivate this member before assigning a membership." />
            ) : activePlans.length === 0 && !editing ? (
              <Empty label="Create an active plan before assigning a membership." />
            ) : (
              <>
                <Text style={styles.fieldLabel}>PLAN</Text>
                {activePlans.length > 4 && (
                  <Field
                    label="Find a plan"
                    value={planSearch}
                    onChangeText={setPlanSearch}
                    placeholder="Type a plan name"
                  />
                )}
                <View style={styles.methods}>
                  {matchingPlans.slice(0, 4).map((plan) => (
                    <Pressable
                      key={plan.id}
                      onPress={() => setForm({ ...form, planId: plan.id })}
                      style={[
                        styles.choice,
                        form.planId === plan.id && styles.choiceActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.choiceText,
                          form.planId === plan.id && styles.choiceTextActive,
                        ]}
                      >
                        {plan.name} \u00b7 \u20b9
                        {plan.price.toLocaleString("en-IN")}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {matchingPlans.length > 4 && (
                  <Text style={styles.helper}>Showing 4 matches. Refine the name to find another plan.</Text>
                )}
                {editing ? (
                  <>
                    <Text style={styles.helper}>
                      Leave plan unchanged by not selecting another.
                    </Text>
                    <Field
                      label="Start date (YYYY-MM-DD)"
                      value={form.startDate ?? ""}
                      onChangeText={(v) => setForm({ ...form, startDate: v })}
                      autoCapitalize="none"
                    />
                    <Field
                      label="End date (YYYY-MM-DD)"
                      value={form.endDate ?? ""}
                      onChangeText={(v) => setForm({ ...form, endDate: v })}
                      autoCapitalize="none"
                    />
                  </>
                ) : (
                  <>
                    <Text style={styles.helper}>
                      Renewals begin after the current active membership ends.
                    </Text>
                    <Field
                      label="Amount paid (optional)"
                      value={form.paidAmount ?? ""}
                      onChangeText={(v) => setForm({ ...form, paidAmount: v })}
                      keyboardType="decimal-pad"
                    />
                    {!!form.paidAmount && (
                      <View style={styles.methods}>
                        {(
                          [
                            "CASH",
                            "UPI",
                            "CARD",
                            "BANK_TRANSFER",
                          ] as Payment["method"][]
                        ).map((m) => (
                          <Pressable
                            key={m}
                            onPress={() => setPaymentMethod(m)}
                            style={[
                              styles.choice,
                              paymentMethod === m && styles.choiceActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.choiceText,
                                paymentMethod === m && styles.choiceTextActive,
                              ]}
                            >
                              {m.replace("_", " ")}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                  </>
                )}
                <Button
                  title={
                    saving
                      ? "Saving..."
                      : editing
                        ? "Save membership"
                        : "Add membership"
                  }
                  onPress={() => {
                    void saveMembership();
                  }}
                  disabled={saving || (!editing && !form.planId)}
                />
                {editing && (
                  <Pressable
                    onPress={() => {
                      setEditing(null);
                      setForm({});
                    }}
                  >
                    <Text style={styles.switchAuth}>Cancel editing</Text>
                  </Pressable>
                )}
              </>
            )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function MemberHistoryModal({
  member,
  payments,
  onClose,
}: {
  member: Member | null;
  payments: Payment[];
  onClose: () => void;
}) {
  const [historySection, setHistorySection] = useState<"Summary" | "Memberships" | "Payments">("Summary");
  useEffect(() => {
    setHistorySection("Summary");
  }, [member?.id]);

  // Filter by both member.id fields for reliability
  const memberPayments = payments.filter(
    (p) => p.member.id === member?.id || p.memberId === member?.id,
  );
  const recorded = memberPayments.filter((p) => p.status === "RECORDED");
  const voided = memberPayments.filter((p) => p.status === "VOID");
  const totalPaid = recorded.reduce((s, p) => s + p.amount, 0);
  const activeMembership = member?.memberships?.find((ms) => ms.status === "ACTIVE");

  // Months since joining
  const joinedAt = member?.joinedAt ? new Date(member.joinedAt) : null;
  const monthsSinceJoin = joinedAt
    ? Math.max(
        1,
        (new Date().getFullYear() - joinedAt.getFullYear()) * 12 +
          new Date().getMonth() -
          joinedAt.getMonth() +
          1,
      )
    : 0;

  return (
    <Modal
      visible={member !== null}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.modalShade}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[styles.modalCard, styles.popupCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.title}>Member History</Text>
              <Pressable onPress={onClose}>
                <Feather name="x" size={22} color={colors.muted} />
              </Pressable>
            </View>

            {historySection === "Summary" && (
              <>
            <View style={styles.historyProfileCard}>
              <View style={styles.profileAvatarLarge}>
                <Text style={styles.profileAvatarText}>
                  {(member?.fullName ?? "?")
                    .split(" ")
                    .map((p) => p[0])
                    .slice(0, 2)
                    .join("")
                    .toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.profileName}>{member?.fullName}</Text>
                <Text style={styles.rowSub}>{member?.phone}</Text>
                {!!member?.email && (
                  <Text style={styles.rowSub}>{member.email}</Text>
                )}
                <Text
                  style={[
                    styles.activeText,
                    member?.status === "INACTIVE" && styles.inactiveText,
                    { marginTop: 4 },
                  ]}
                >
                  {member?.status === "ACTIVE" ? "Active" : "Inactive"}
                </Text>
              </View>
            </View>

            {/* Stats row */}
            <View style={styles.historyStats}>
              <View style={styles.historyStatItem}>
                <Text style={styles.historyStatValue}>
                  ₹{totalPaid.toLocaleString("en-IN")}
                </Text>
                <Text style={styles.historyStatLabel}>Total paid</Text>
              </View>
              <View style={styles.historyStatDivider} />
              <View style={styles.historyStatItem}>
                <Text style={styles.historyStatValue}>{recorded.length}</Text>
                <Text style={styles.historyStatLabel}>Payments</Text>
              </View>
              <View style={styles.historyStatDivider} />
              <View style={styles.historyStatItem}>
                <Text style={styles.historyStatValue}>
                  {member?.memberships?.length ?? 0}
                </Text>
                <Text style={styles.historyStatLabel}>Memberships</Text>
              </View>
              <View style={styles.historyStatDivider} />
              <View style={styles.historyStatItem}>
                <Text style={styles.historyStatValue}>{monthsSinceJoin}</Text>
                <Text style={styles.historyStatLabel}>Months</Text>
              </View>
            </View>
              </>
            )}

            <View style={styles.historyTabs}>
              {(["Summary", "Memberships", "Payments"] as const).map((section) => (
                <Pressable
                  key={section}
                  onPress={() => setHistorySection(section)}
                  style={[styles.historyTab, historySection === section && styles.historyTabActive]}
                >
                  <Text style={[styles.historyTabText, historySection === section && styles.historyTabTextActive]}>
                    {section}
                  </Text>
                </Pressable>
              ))}
            </View>

            {historySection === "Summary" && activeMembership && (
              <>
                <SectionTitle title="Active membership" />
                <View style={styles.panel}>
                  <View style={styles.listRow}>
                    <View style={[styles.roundIcon, { backgroundColor: colors.mint }]}>
                      <Feather name="layers" size={15} color={colors.green} />
                    </View>
                    <View style={styles.rowMain}>
                      <Text style={styles.rowTitle}>{activeMembership.plan.name}</Text>
                      <Text style={styles.rowSub}>
                        {formatMembershipDate(activeMembership.startDate)} –{" "}
                        {formatMembershipDate(activeMembership.endDate)}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.expiryBadge,
                        Math.ceil(
                          (new Date(activeMembership.endDate).getTime() - Date.now()) / 86_400_000,
                        ) <= 3 && styles.expiryBadgeUrgent,
                      ]}
                    >
                      <Text
                        style={[
                          styles.expiryBadgeText,
                          Math.ceil(
                            (new Date(activeMembership.endDate).getTime() - Date.now()) / 86_400_000,
                          ) <= 3 && styles.expiryBadgeTextUrgent,
                        ]}
                      >
                        {(() => {
                          const d = Math.ceil(
                            (new Date(activeMembership.endDate).getTime() - Date.now()) / 86_400_000,
                          );
                          return d <= 0 ? "Today" : d === 1 ? "1 day" : `${d} days`;
                        })()}
                      </Text>
                    </View>
                  </View>
                </View>
              </>
            )}

            {historySection === "Memberships" && (
              <>
                <SectionTitle title={`All memberships (${member?.memberships?.length ?? 0})`} />
                <View style={styles.panel}>
              {(member?.memberships ?? []).length === 0 ? (
                <Empty label="No memberships yet" />
              ) : (
                (member?.memberships ?? []).slice(0, 4).map((ms, i) => (
                  <View key={ms.id} style={[styles.listRow, i > 0 && styles.rowBorder]}>
                    <View style={[
                      styles.roundIcon,
                      { backgroundColor: ms.status === "ACTIVE" ? colors.mint : colors.canvas },
                    ]}>
                      <Feather
                        name="layers"
                        size={14}
                        color={ms.status === "ACTIVE" ? colors.green : colors.muted}
                      />
                    </View>
                    <View style={styles.rowMain}>
                      <Text style={styles.rowTitle}>{ms.plan.name}</Text>
                      <Text style={styles.rowSub}>
                        {formatMembershipDate(ms.startDate)} – {formatMembershipDate(ms.endDate)}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.activeText,
                        ms.status !== "ACTIVE" && styles.inactiveText,
                      ]}
                    >
                      {ms.status.toLowerCase()}
                    </Text>
                  </View>
                ))
              )}
            </View>
                {(member?.memberships?.length ?? 0) > 4 && (
                  <Text style={styles.helper}>Showing the 4 most recent memberships.</Text>
                )}
              </>
            )}

            {historySection === "Payments" && (
              <>
                <SectionTitle title={`Payment history (${memberPayments.length})`} />
                <View style={styles.panel}>
              {memberPayments.length === 0 ? (
                <Empty label="No payments recorded" />
              ) : (
                memberPayments.slice(0, 4).map((p, i) => (
                  <View key={p.id} style={[styles.listRow, i > 0 && styles.rowBorder]}>
                    <View style={[
                      styles.roundIcon,
                      { backgroundColor: p.status === "RECORDED" ? colors.mint : "#FCE9E7" },
                    ]}>
                      <Feather
                        name={p.status === "RECORDED" ? "arrow-down-left" : "slash"}
                        size={15}
                        color={p.status === "RECORDED" ? colors.green : colors.red}
                      />
                    </View>
                    <View style={styles.rowMain}>
                      <Text style={styles.rowTitle}>
                        {p.method.replace("_", " ")}
                      </Text>
                      <Text style={styles.rowSub}>
                        {formatDate(p.paidAt)}
                        {p.status === "VOID" ? " · Voided" : ""}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.money,
                        p.status === "VOID" && styles.inactiveText,
                      ]}
                    >
                      ₹{p.amount.toLocaleString("en-IN")}
                    </Text>
                  </View>
                ))
              )}
            </View>
                {memberPayments.length > 4 && (
                  <Text style={styles.helper}>Showing the 4 most recent payments.</Text>
                )}
            {voided.length > 0 && (
              <Text style={[styles.rowSub, { marginTop: 8, textAlign: "center" }]}>
                {voided.length} voided payment{voided.length !== 1 ? "s" : ""} excluded from total
              </Text>
            )}
              </>
            )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Field(
  props: React.ComponentProps<typeof TextInput> & { label: string },
) {
  const { label, ...inputProps } = props;
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label.toUpperCase()}</Text>
      <TextInput
        {...inputProps}
        style={styles.input}
        placeholderTextColor="#A0AAA4"
      />
    </View>
  );
}

function ConfirmDialog({
  config,
  onClose,
}: {
  config: ConfirmConfig | null;
  onClose: () => void;
}) {
  if (!config) return null;

  const confirm = () => {
    onClose();
    config.onConfirm();
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.confirmOverlay}>
        <Pressable
          style={styles.confirmBackdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Dismiss dialog"
        />
        <View style={styles.confirmCard}>
          <View
            style={[
              styles.confirmIcon,
              { backgroundColor: config.danger ? "#FBECEB" : colors.mint },
            ]}
          >
            <Feather
              name={config.icon}
              size={22}
              color={config.iconColor}
            />
          </View>
          <Text style={styles.confirmTitle}>{config.title}</Text>
          <Text style={styles.confirmMessage}>{config.message}</Text>
          <View style={styles.confirmActions}>
            {config.cancelText !== null && (
              <Pressable
                style={styles.confirmCancelButton}
                onPress={onClose}
                accessibilityRole="button"
              >
                <Text style={styles.confirmCancelText}>
                  {config.cancelText ?? "Cancel"}
                </Text>
              </Pressable>
            )}
            <Pressable
              style={[
                styles.confirmButton,
                config.danger && styles.confirmDangerButton,
                config.cancelText === null && styles.confirmSingleButton,
              ]}
              onPress={confirm}
              accessibilityRole="button"
            >
              <Text style={styles.confirmButtonText}>{config.confirmText}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Button({
  title,
  onPress,
  compact = false,
  stretch = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  compact?: boolean;
  stretch?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        compact && styles.buttonCompact,
        stretch && styles.popupActionButton,
        disabled && styles.buttonDisabled,
      ]}
    >
      <Text style={[styles.buttonText, compact && styles.buttonTextCompact]}>
        {title}
      </Text>
    </Pressable>
  );
}

function IconAction({
  icon,
  label,
  onPress,
  color = colors.green,
}: {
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

function Metric({
  icon,
  label,
  value,
  accent = false,
}: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  value: number;
  accent?: boolean;
}) {
  return (
    <View style={styles.metricCard}>
      <View
        style={[styles.metricIcon, accent && { backgroundColor: "#FFF2E3" }]}
      >
        <Feather
          name={icon}
          size={16}
          color={accent ? colors.orange : colors.green}
        />
      </View>
      <Text style={styles.metricValue}>{value}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function Avatar({ name }: { name: string }) {
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <View style={styles.avatarMember}>
      <Text style={styles.avatarMemberText}>{initials}</Text>
    </View>
  );
}

function SectionTitle({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {action && (
        <Pressable onPress={onAction}>
          <Text style={styles.sectionAction}>{action} ›</Text>
        </Pressable>
      )}
    </View>
  );
}

function Empty({ label }: { label: string }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>{label}</Text>
    </View>
  );
}

function formatDate(value?: string) {
  if (!value) return "—";
  const d = new Date(value);
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString("en-IN", opts);
}

function formatMembershipDate(value: string) {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.canvas },
  authScreen: {
    flex: 1,
    backgroundColor: colors.canvas,
    paddingHorizontal: 24,
  },
  authKeyboard: { flex: 1 },
  authContent: { flexGrow: 1, justifyContent: "center", paddingVertical: 24 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.canvas,
  },
  brandMark: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: colors.green,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginBottom: 12,
  },
  brand: {
    textAlign: "center",
    fontSize: 28,
    fontWeight: "800",
    color: colors.ink,
    letterSpacing: -1,
  },
  authSubtitle: {
    textAlign: "center",
    color: colors.muted,
    marginTop: 6,
    marginBottom: 30,
    fontSize: 14,
  },
  authCard: {
    backgroundColor: colors.white,
    borderRadius: 22,
    padding: 22,
    borderWidth: 1,
    borderColor: colors.line,
  },
  title: {
    fontSize: 21,
    fontWeight: "700",
    color: colors.ink,
    letterSpacing: -0.5,
  },
  subtitle: {
    color: colors.muted,
    fontSize: 14,
    marginTop: 6,
    marginBottom: 6,
  },
  authFootnote: {
    textAlign: "center",
    color: colors.muted,
    fontSize: 12,
    marginTop: 24,
  },
  switchAuth: {
    textAlign: "center",
    color: colors.green,
    fontWeight: "600",
    fontSize: 13,
    paddingTop: 18,
  },
  topbar: {
    height: 58,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  smallMark: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.green,
    alignItems: "center",
    justifyContent: "center",
  },
  brandSmall: {
    fontSize: 19,
    fontWeight: "800",
    color: colors.ink,
    letterSpacing: -0.5,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#E5EDE7",
    alignItems: "center",
    justifyContent: "center",
    outlineColor: colors.green,
    outlineWidth: 0.5,
  },
  avatarText: { color: colors.green, fontSize: 11, fontWeight: "800" },
  content: { flex: 1 },
  contentInner: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 30 },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.4,
    color: colors.green,
    fontWeight: "800",
    marginBottom: 9,
  },
  heading: {
    color: colors.ink,
    fontSize: 28,
    fontWeight: "800",
    letterSpacing: -1.1,
  },
  heroCard: {
    backgroundColor: "#123A2B",
    borderRadius: 20,
    padding: 20,
    marginTop: 22,
    overflow: "hidden",
  },
  heroTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  heroLabel: {
    color: "#B6D4C0",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.15,
  },
  heroIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: "#285440",
    alignItems: "center",
    justifyContent: "center",
  },
  heroAmount: {
    color: colors.white,
    fontSize: 34,
    fontWeight: "800",
    letterSpacing: -1,
    marginTop: 13,
  },
  heroHint: { color: "#B6D4C0", fontSize: 12, marginTop: 3 },
  metricGrid: {
    flexDirection: "column",
    gap: 10,
    marginTop: 12,
  },

  metricCard: {
    width: "100%",
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    outlineColor: colors.green,
    outlineWidth: 0.5,
  },

  metricIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: colors.mint,
    alignItems: "center",
    justifyContent: "center",
  },

  metricValue: {
    color: colors.ink,
    fontSize: 20,
    fontWeight: "800",
  },

  metricLabel: {
    color: colors.muted,
    fontSize: 12,
    flex: 1,
  },
  sectionHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 24,
    marginBottom: 11,
  },
  sectionTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  sectionAction: { color: colors.green, fontSize: 12, fontWeight: "700" },
  panel: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    paddingHorizontal: 14,
    outlineColor: colors.green,
    outlineWidth: 0.5,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 65,
    gap: 11,
    paddingVertical: 10,
  },
  memberEntry: { paddingVertical: 12 },
  rowInfo: { flexDirection: "row", alignItems: "center", gap: 11 },
  rowTags: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.line },
  avatarMember: {
    width: 38,
    height: 38,
    borderRadius: 14,
    backgroundColor: "#F0EADF",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarMemberText: { color: "#795B38", fontSize: 11, fontWeight: "800" },
  rowMain: { flex: 1 },
  rowActions: { flexDirection: "row", alignItems: "center", gap: 5 },
  rowAction: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: colors.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  rowSub: { color: colors.muted, fontSize: 11, marginTop: 4 },
  money: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  roundIcon: {
    width: 36,
    height: 36,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  empty: { paddingVertical: 22, alignItems: "center" },
  emptyText: { color: colors.muted, fontSize: 12, textAlign: "center" },
  tabBar: {
    backgroundColor: colors.white,
    borderTopColor: colors.line,
    borderTopWidth: 1,
    height: 65,
    flexDirection: "row",
    justifyContent: "space-around",
    paddingTop: 8,
  },
  tabItem: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: 58,
    gap: 3,
  },
  tabLabel: { color: colors.muted, fontSize: 9, fontWeight: "600" },
  tabLabelActive: { color: colors.green, fontWeight: "800" },
  searchBox: {
    marginTop: 18,
    height: 46,
    borderRadius: 13,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 13,
    outlineColor: colors.green,
    outlineWidth: 0.5,
  },
  searchInput: { flex: 1, fontSize: 13, color: colors.ink, paddingVertical: 0 },
  button: {
    minHeight: 48,
    borderRadius: 13,
    backgroundColor: colors.green,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    marginTop: 15,
  },
  buttonCompact: {
    minHeight: 36,
    marginTop: 0,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  buttonDisabled: { opacity: 0.45 },
  buttonText: { color: colors.white, fontSize: 14, fontWeight: "700" },
  buttonTextCompact: { fontSize: 11 },
  checkButton: {
    backgroundColor: colors.mint,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 9,
  },
  checkButtonText: { color: colors.green, fontSize: 10, fontWeight: "700" },
  planCard: {
    backgroundColor: colors.white,
    borderRadius: 17,
    padding: 17,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 11,
  },
  planHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  planIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: colors.mint,
    alignItems: "center",
    justifyContent: "center",
  },
  planDuration: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  planName: {
    color: colors.ink,
    fontWeight: "800",
    fontSize: 18,
    marginTop: 14,
  },
  planFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderColor: colors.line,
    marginTop: 15,
    paddingTop: 13,
  },
  planPrice: { color: colors.ink, fontSize: 20, fontWeight: "800" },
  planPer: { color: colors.muted, fontSize: 11, fontWeight: "500" },
  activeText: { color: colors.green, fontWeight: "700", fontSize: 11 },
  inactiveText: { color: colors.muted, fontSize: 11 },
  modalShade: {
    flex: 1,
    justifyContent: "center",
    backgroundColor: "#00000066",
    paddingHorizontal: 12,
    paddingVertical: 24,
  },
  confirmOverlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  confirmBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#00000066",
  },
  confirmCard: {
    width: "100%",
    maxWidth: 380,
    maxHeight: "90%",
    alignItems: "center",
    backgroundColor: colors.white,
    borderRadius: 22,
    padding: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.line,
  },
  confirmIcon: {
    width: 52,
    height: 52,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 15,
  },
  confirmTitle: {
    color: colors.ink,
    fontSize: 19,
    fontWeight: "800",
    textAlign: "center",
  },
  confirmMessage: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
    marginTop: 8,
  },
  confirmActions: {
    width: "100%",
    flexDirection: "row",
    gap: 10,
    marginTop: 22,
  },
  confirmCancelButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: colors.canvas,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  confirmCancelText: {
    color: colors.ink,
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  confirmButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: colors.green,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  confirmDangerButton: { backgroundColor: colors.red },
  confirmSingleButton: { flex: 1 },
  confirmButtonText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: "800",
    textAlign: "center",
  },
  modalCard: {
    backgroundColor: colors.canvas,
    borderRadius: 24,
    padding: 20,
    paddingBottom: 22,
  },
  popupCard: {
    width: "100%",
    maxHeight: "90%",
    overflow: "hidden",
  },
  popupChoices: {
    marginTop: 6,
  },
  popupActionRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  popupActionButton: {
    flex: 1,
    minWidth: 0,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 13,
  },
  field: { marginTop: 13 },
  fieldLabel: {
    color: colors.muted,
    fontSize: 9,
    letterSpacing: 0.9,
    fontWeight: "800",
    marginBottom: 7,
  },
  input: {
    height: 45,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: 12,
    color: colors.ink,
    fontSize: 13,
  },
  helper: { color: colors.muted, fontSize: 10, marginTop: 7, marginLeft: 28 },
  consentToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    marginTop: 14,
    paddingVertical: 8,
  },
  consentText: { color: colors.muted, fontSize: 11, flex: 1, lineHeight: 16 },
  paymentFormWarning: {
    color: colors.orange,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 7,
  },
  choice: {
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    marginRight: 7,
  },
  choiceActive: { backgroundColor: colors.mint, borderColor: "#B9D7C2" },
  choiceText: { color: colors.muted, fontSize: 10, fontWeight: "700" },
  choiceTextActive: { color: colors.green },
  methods: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  error: { color: colors.red, fontSize: 12, marginTop: 9 },
  errorBanner: {
    backgroundColor: "#FBECEB",
    paddingVertical: 7,
    paddingHorizontal: 18,
  },
  featureRow: {
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
  },
  filterRow: { flexDirection: "row", gap: 7, marginTop: 14 },
  filterScroll: { flexGrow: 0, marginTop: 14 },
  filterChip: {
    borderRadius: 20,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    marginRight: 7,
    outlineColor: colors.green,
    outlineWidth: 0.5,
  },
  filterChipActive: { backgroundColor: colors.mint, borderColor: "#B9D7C2" },
  filterChipText: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  filterChipTextActive: { color: colors.green },
  paymentTitleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  paymentRefresh: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.mint,
  },
  paymentNavScroll: { flexGrow: 0, marginTop: 16 },
  paymentNavItem: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    marginRight: 7,
  },
  paymentNavItemActive: { backgroundColor: colors.green, borderColor: colors.green },
  paymentNavText: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  paymentNavTextActive: { color: colors.white },
  paymentDateFilters: {
    flexDirection: "row",
    gap: 12,
    marginTop: 8,
  },
  paymentDatePicker: {
    marginTop: 12,
    padding: 12,
    borderRadius: 13,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  paymentDateHint: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  paymentDateChoices: { flexDirection: "row", flexWrap: "wrap", marginTop: 8 },
  paymentSummaryGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 16,
  },
  paymentSummaryCard: {
    width: "48%",
    minHeight: 122,
    borderRadius: 15,
    padding: 13,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  paymentSummaryIcon: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  paymentSummaryValue: {
    color: colors.ink,
    fontSize: 20,
    fontWeight: "800",
    marginTop: 10,
  },
  paymentSummaryLabel: { color: colors.ink, fontSize: 11, fontWeight: "700", marginTop: 3 },
  paymentSummaryHint: { color: colors.muted, fontSize: 10, marginTop: 3 },
  dueSummaryCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#FFF8EE",
    borderWidth: 1,
    borderColor: "#F2DFC5",
    borderRadius: 14,
    padding: 14,
    marginTop: 12,
  },
  morePaymentOptions: { marginTop: 18 },
  morePaymentCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    padding: 12,
    marginTop: 9,
  },
  paymentTransaction: {
    minHeight: 76,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
  },
  paymentTransactionId: {
    color: colors.muted,
    fontSize: 9,
    marginTop: 4,
  },
  paymentTransactionRight: { alignItems: "flex-end", gap: 6 },
  statusPill: {
    overflow: "hidden",
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 9,
    fontWeight: "800",
  },
  statusSuccess: { color: colors.green, backgroundColor: colors.mint },
  statusPending: { color: colors.orange, backgroundColor: "#FFF2E3" },
  statusFailed: { color: colors.red, backgroundColor: "#FBECEB" },
  statusRefunded: { color: colors.purple, backgroundColor: "#F0E8FF" },
  paymentSectionCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 17,
    marginTop: 14,
  },
  paymentSectionIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: colors.mint,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  paymentSectionCopy: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
    marginBottom: 8,
  },
  paymentOptionsToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    marginTop: 4,
  },
  pendingQuickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingVertical: 12,
  },
  pendingInvoice: { paddingVertical: 13 },
  pendingInvoiceTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  pendingAmounts: {
    flexDirection: "row",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 7,
    marginTop: 11,
  },
  filterHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 15,
  },
  paymentError: {
    color: colors.red,
    backgroundColor: "#FBECEB",
    fontSize: 11,
    lineHeight: 16,
    borderRadius: 10,
    padding: 10,
    marginTop: 9,
  },
  reportPanel: { paddingVertical: 12, marginTop: 9, marginBottom: 18 },
  reportRow: { marginVertical: 8 },
  reportLabels: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 7,
  },
  reportTrack: {
    height: 7,
    borderRadius: 5,
    backgroundColor: colors.canvas,
    overflow: "hidden",
  },
  reportBar: { height: 7, borderRadius: 5, backgroundColor: colors.green },
  paymentModalShade: {
    flex: 1,
    justifyContent: "center",
    backgroundColor: "#00000066",
    paddingHorizontal: 16,
    paddingVertical: 24,
  },
  paymentModalCard: {
    width: "100%",
    maxHeight: "90%",
    backgroundColor: colors.white,
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  paymentDetailMember: { color: colors.ink, fontSize: 18, fontWeight: "800", marginTop: 8 },
  paymentDetailAmount: { color: colors.green, fontSize: 30, fontWeight: "800", marginTop: 8 },
  paymentDetailSub: { color: colors.muted, fontSize: 11, marginTop: 3, marginBottom: 12 },
  paymentMoreDetails: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  paymentDetailLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  paymentDetailLabel: { color: colors.muted, fontSize: 11, flex: 1 },
  paymentDetailValue: { color: colors.ink, fontSize: 11, fontWeight: "600", flex: 1, textAlign: "right" },
  receiptPreview: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    padding: 13,
    marginTop: 8,
  },
  receiptGym: { color: colors.green, fontSize: 20, fontWeight: "800", marginBottom: 4 },
  lockedBanner: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 15,
    padding: 12,
    marginTop: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  planBadge: {
    backgroundColor: "#F0EADF",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
  },
  planBadgePro: { backgroundColor: "#F0E8FF" },
  planBadgeText: { color: "#795B38", fontSize: 9, fontWeight: "800" },
  planBadgeTextPro: { color: colors.purple },
  profileCard: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 18,
    padding: 15,
    marginTop: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    outlineColor: colors.green,
    outlineWidth: 0.5,
  },
  profileAvatarLarge: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: colors.mint,
    alignItems: "center",
    justifyContent: "center",
  },
  profileAvatarText: { color: colors.green, fontSize: 17, fontWeight: "800" },
  profileInfo: { flex: 1 },
  profileName: { color: colors.ink, fontSize: 15, fontWeight: "800" },
  profileEmail: { color: colors.muted, fontSize: 11, marginTop: 4 },
  profileMeta: { color: colors.muted, fontSize: 10, marginTop: 5 },
  profileEditBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.mint,
    alignItems: "center",
    justifyContent: "center",
  },
  setupCard: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 18,
    padding: 20,
    marginTop: 22,
    alignItems: "center",
    gap: 8,
  },
  setupTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: "800",
    marginTop: 4,
  },
  setupDesc: {
    color: colors.muted,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 18,
  },
  setupActions: { flexDirection: "row", gap: 10, marginTop: 8 },
  setupBtn: {
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.canvas,
  },
  setupBtnPrimary: { backgroundColor: colors.green, borderColor: colors.green },
  setupBtnText: { fontSize: 12, fontWeight: "700", color: colors.ink },
  expiryBadge: {
    backgroundColor: "#FFF2E3",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  expiryBadgeUrgent: { backgroundColor: "#FCE9E7" },
  expiryBadgeText: { color: colors.orange, fontSize: 9, fontWeight: "800" },
  expiryBadgeTextUrgent: { color: colors.red },
  planCardInactive: { opacity: 0.6 },
  historyProfileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 4,
  },
  historyStats: {
    flexDirection: "row",
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    marginTop: 12,
    paddingVertical: 14,
  },
  historyTabs: {
    flexDirection: "row",
    gap: 7,
    marginTop: 12,
  },
  historyTab: {
    flex: 1,
    minHeight: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  historyTabActive: {
    borderColor: colors.green,
    backgroundColor: colors.green,
  },
  historyTabText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: "700",
  },
  historyTabTextActive: {
    color: colors.white,
  },
  historyStatItem: {
    flex: 1,
    alignItems: "center",
  },
  historyStatValue: {
    color: colors.ink,
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  historyStatLabel: {
    color: colors.muted,
    fontSize: 10,
    marginTop: 3,
  },
  historyStatDivider: {
    width: 1,
    backgroundColor: colors.line,
  },
});
