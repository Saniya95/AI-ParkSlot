import express from 'express';
import {
  createPaymentOrder,
  verifyPaymentSignature,
  isGatewayConfigured
} from '../services/paymentService.js';

const router = express.Router();

/**
 * POST /api/create-order
 * Standard Razorpay order creation endpoint (expects amount in paise >= 100)
 */
router.post('/create-order', async (req, res) => {
  try {
    const { amount, currency = 'INR', receipt, notes } = req.body || {};

    if (!isGatewayConfigured()) {
      return res.status(401).json({
        success: false,
        message: 'Razorpay credentials are not configured on the server.'
      });
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 100) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be at least 100 paise.'
      });
    }

    const orderResult = await createPaymentOrder({
      amount: numericAmount,
      currency,
      receipt,
      notes,
      amountIsPaise: true
    });

    if (!orderResult.success) {
      const status = orderResult.statusCode || 500;
      return res.status(status).json({
        success: false,
        message: orderResult.message || 'Failed to create Razorpay order.'
      });
    }

    return res.status(200).json({
      success: true,
      order_id: orderResult.order_id,
      amount: orderResult.amountInPaise,
      currency: orderResult.currency,
      receipt: orderResult.receipt,
      key_id: orderResult.keyId
    });
  } catch (error) {
    console.error('POST /api/create-order error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Internal error creating Razorpay order.'
    });
  }
});

/**
 * POST /api/verify-payment
 * Standard Razorpay HMAC-SHA256 payment signature verification endpoint
 */
router.post('/verify-payment', (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return res.status(400).json({
      success: false,
      verified: false,
      message: 'Missing required fields: razorpay_order_id, razorpay_payment_id, razorpay_signature.'
    });
  }

  if (!isGatewayConfigured()) {
    return res.status(401).json({
      success: false,
      verified: false,
      message: 'Razorpay credentials are not configured on the server.'
    });
  }

  const isValid = verifyPaymentSignature({
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature
  });

  if (!isValid) {
    return res.status(400).json({
      success: false,
      verified: false,
      message: 'Payment signature verification failed.'
    });
  }

  return res.status(200).json({
    success: true,
    verified: true,
    order_id: razorpay_order_id,
    payment_id: razorpay_payment_id,
    message: 'Payment signature verified successfully.'
  });
});

export default router;
