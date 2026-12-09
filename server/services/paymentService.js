import crypto from 'crypto';
import Razorpay from 'razorpay';

/**
 * Check whether Razorpay payment gateway credentials are configured
 */
export const isGatewayConfigured = () => {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  return Boolean(keyId && keyId.trim() && keySecret && keySecret.trim());
};

export const getRazorpayKeyId = () => {
  return process.env.RAZORPAY_KEY_ID || '';
};

const getRazorpayClient = () => {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
};

/**
 * Create a Razorpay payment order using the official Razorpay Node SDK.
 * By default `amount` is in INR (e.g. booking settlement); pass `amountIsPaise: true`
 * for standard `/api/create-order` calls that supply paise directly.
 */
export const createPaymentOrder = async ({
  amount,
  currency = 'INR',
  receiptNumber,
  receipt,
  bookingCode,
  notes = {},
  amountIsPaise = false
}) => {
  if (!isGatewayConfigured()) {
    return {
      success: false,
      statusCode: 503,
      gatewayConfigured: false,
      message: 'Payment gateway is not configured on this server.'
    };
  }

  const numericAmount = Number(amount);
  const amountInPaise = amountIsPaise
    ? Math.round(numericAmount)
    : Math.round(numericAmount * 100);

  if (!Number.isFinite(amountInPaise) || amountInPaise < 100) {
    return {
      success: false,
      statusCode: 400,
      gatewayConfigured: true,
      message: 'Invalid payment amount. Minimum order amount is 100 paise (₹1.00).'
    };
  }

  const keyId = getRazorpayKeyId();
  const orderReceipt = String(receipt || receiptNumber || `REC_${Date.now()}`).slice(0, 40);
  const orderCurrency = String(currency || 'INR').toUpperCase();
  const orderNotes = {
    ...(bookingCode ? { bookingCode } : {}),
    ...notes
  };

  try {
    const razorpay = getRazorpayClient();
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: orderCurrency,
      receipt: orderReceipt,
      notes: orderNotes
    });

    return {
      success: true,
      gatewayConfigured: true,
      order_id: order.id,
      orderId: order.id,
      amount: order.amount / 100,
      amountInPaise: order.amount,
      currency: order.currency || orderCurrency,
      receipt: order.receipt || orderReceipt,
      keyId
    };
  } catch (err) {
    const sdkStatusCode = err?.statusCode;
    const isMockTestMode =
      (process.env.GPS_GATE_TEST_MODE === 'true' || process.env.NODE_ENV === 'test') &&
      keyId.startsWith('rzp_test_mock');

    if (isMockTestMode) {
      const simulatedOrderId = `order_${crypto.randomBytes(10).toString('hex')}`;
      return {
        success: true,
        gatewayConfigured: true,
        order_id: simulatedOrderId,
        orderId: simulatedOrderId,
        amount: amountInPaise / 100,
        amountInPaise,
        currency: orderCurrency,
        receipt: orderReceipt,
        keyId
      };
    }

    if (sdkStatusCode === 401) {
      return {
        success: false,
        statusCode: 401,
        gatewayConfigured: true,
        message: err?.error?.description || 'Razorpay authentication failed. Verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
      };
    }

    const errorMessage =
      err?.error?.description ||
      err?.message ||
      'Payment gateway rejected order creation.';

    return {
      success: false,
      statusCode: 500,
      gatewayConfigured: true,
      message: `Failed to create payment order: ${errorMessage}`
    };
  }
};

/**
 * Verify Razorpay HMAC-SHA256 signature
 * Computes HMAC-SHA256 of `${order_id}|${payment_id}` using RAZORPAY_KEY_SECRET
 */
export const verifyPaymentSignature = ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
  if (!isGatewayConfigured()) {
    return false;
  }

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return false;
  }

  try {
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (expectedSignature.length !== razorpay_signature.length) {
      return false;
    }

    return crypto.timingSafeEqual(
      Buffer.from(expectedSignature, 'utf-8'),
      Buffer.from(razorpay_signature, 'utf-8')
    );
  } catch (err) {
    console.error('Signature verification error:', err.message);
    return false;
  }
};

/**
 * Generate matching signature for test suites that provide test keys
 */
export const generateTestSignature = (orderId, paymentId, keySecret) => {
  const secret = keySecret || process.env.RAZORPAY_KEY_SECRET;
  if (!secret) throw new Error('No secret provided for signature generation');
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
};
