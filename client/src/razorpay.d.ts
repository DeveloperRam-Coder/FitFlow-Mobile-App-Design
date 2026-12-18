declare module "react-native-razorpay" {
  type CheckoutResult = {
    razorpay_order_id?: string;
    razorpay_payment_id: string;
    razorpay_signature?: string;
  };

  const RazorpayCheckout: {
    open: (options: {
      key: string;
      amount: number;
      currency: string;
      name: string;
      description: string;
      order_id: string;
      prefill?: { name?: string; email?: string | null; contact?: string };
      theme?: { color: string };
    }) => Promise<CheckoutResult>;
  };

  export default RazorpayCheckout;
}
