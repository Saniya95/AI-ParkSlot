import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Receipt from '../models/Receipt.js';
import Booking from '../models/Booking.js';
import Slot from '../models/Slot.js';
import Venue from '../models/Venue.js';
import { generateReceiptQrCode } from '../services/qrService.js';
import { 
  isGatewayConfigured, 
  getRazorpayKeyId, 
  createPaymentOrder, 
  verifyPaymentSignature 
} from '../services/paymentService.js';
import { requireAuth, requireAdmin, requireStaff } from '../middleware/authMiddleware.js';

const router = express.Router();

/**
 * Pure calculation helper: computes live duration, grace period, base fee, overtime fee, and net amount due
 */
export const calculateExitCharges = (booking, atTime = new Date()) => {
  const checkIn = new Date(booking.checkInTime || booking.startTime);
  const now = new Date(atTime);
  const durationMs = Math.max(0, now.getTime() - checkIn.getTime());
  const durationMinutes = Math.max(1, Math.round(durationMs / 60000));
  const durationHours = Math.max(0.5, Math.ceil((durationMs / (1000 * 60 * 60)) * 10) / 10);

  const estimatedHours = Number(booking.estimatedHours) || 2;
  const ratePerHour = Number(booking.ratePerHour) || 40;
  const gracePeriodMinutes = booking.gracePeriodMinutes !== undefined ? Number(booking.gracePeriodMinutes) : 30;

  const prepaidMinutes = estimatedHours * 60;
  const allowedMinutes = prepaidMinutes + gracePeriodMinutes;

  let overtimeHours = 0;
  let overtimeFee = 0;
  let isOvertime = false;

  if (durationMinutes > allowedMinutes) {
    const extraMinutes = durationMinutes - prepaidMinutes;
    overtimeHours = Math.ceil(extraMinutes / 60);
    overtimeFee = overtimeHours * ratePerHour;
    isOvertime = true;
  }

  const baseAmount = Number(booking.totalAmount) || 0;
  const finalAmount = baseAmount + overtimeFee;

  let alreadyPaid = 0;
  if (booking.paidAmount !== undefined && booking.paidAmount !== null && Number(booking.paidAmount) > 0) {
    alreadyPaid = Number(booking.paidAmount);
  } else if (booking.paymentStatus === 'paid' || booking.paymentStatus === 'settled') {
    // Backward compatibility for historical/test fixtures created as paid without paidAmount
    alreadyPaid = booking.paymentStatus === 'settled'
      ? Math.max(baseAmount, Number(booking.finalAmount) || baseAmount)
      : baseAmount;
  }

  const amountDue = Math.max(0, finalAmount - alreadyPaid);

  return {
    checkInTime: checkIn,
    previewTime: now,
    durationMs,
    durationMinutes,
    durationHours,
    estimatedHours,
    gracePeriodMinutes,
    ratePerHour,
    prepaidMinutes,
    allowedMinutes,
    overtimeHours,
    overtimeFee,
    isOvertime,
    baseAmount,
    prepaidAmount: alreadyPaid,
    alreadyPaid,
    finalAmount,
    pendingAmount: amountDue,
    amountDue
  };
};

/**
 * Shared helper: Generate or update the single Digital Receipt for a booking (prevents duplicate receipts)
 */
export const upsertDigitalReceiptForBooking = async ({
  booking,
  calculation,
  paymentMethod,
  paymentStatus,
  transactionRef,
  now = new Date(),
  exitCleared = false,
  verifiedBy = '',
  session = null
}) => {
  const queryOpts = session ? { session } : {};
  let receipt = await Receipt.findOne({ bookingId: booking._id }, null, queryOpts);

  if (receipt) {
    receipt.actualHours = calculation.durationHours;
    receipt.baseAmount = calculation.baseAmount;
    receipt.advancePaid = calculation.baseAmount;
    receipt.overtimeFee = calculation.overtimeFee;
    receipt.totalPaid = calculation.finalAmount;
    receipt.paymentStatus = paymentStatus;
    receipt.paymentMethod = paymentMethod;
    if (transactionRef) receipt.transactionRef = transactionRef;
    if (exitCleared) {
      receipt.status = 'used';
      receipt.exitCleared = true;
      receipt.exitClearedAt = now;
      receipt.checkOutTime = now;
      if (verifiedBy) receipt.verifiedBy = verifiedBy;
      receipt.verifiedAt = now;
    }
    await receipt.save(queryOpts);
    return receipt;
  }

  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
  const receiptNumber = `REC-${dateStr}-${randomHex}`;
  const verificationToken = crypto.randomBytes(24).toString('hex');

  const { qrPayload, qrImage } = await generateReceiptQrCode({
    receiptNumber,
    verificationToken,
    bookingCode: booking.bookingCode,
    vehicleNumber: booking.vehicleNumber,
    totalPaid: calculation.finalAmount,
    createdAt: now.toISOString()
  });

  receipt = new Receipt({
    receiptNumber,
    bookingId: booking._id,
    bookingCode: booking.bookingCode,
    userId: booking.userId,
    userName: booking.userName,
    userPhone: booking.userPhone || '',
    vehicleNumber: booking.vehicleNumber,
    vehicleType: booking.vehicleType || 'car',
    venueId: booking.venueId?._id || booking.venueId,
    venueName: booking.venueId?.name || 'AI ParkSlot Venue',
    venueAddress: booking.venueId?.address || '',
    slotId: booking.slotId?._id || booking.slotId,
    slotNumber: booking.slotNumber,
    checkInTime: calculation.checkInTime,
    checkOutTime: exitCleared ? now : null,
    reservedHours: calculation.estimatedHours,
    actualHours: calculation.durationHours,
    ratePerHour: calculation.ratePerHour,
    gracePeriodMinutes: calculation.gracePeriodMinutes,
    baseAmount: calculation.baseAmount,
    advancePaid: calculation.baseAmount,
    overtimeFee: calculation.overtimeFee,
    totalPaid: calculation.finalAmount,
    paymentStatus,
    paymentMethod,
    transactionRef: transactionRef || booking.bookingCode,
    verificationToken,
    qrPayload,
    qrImage,
    status: exitCleared ? 'used' : 'valid',
    exitCleared,
    exitClearedAt: exitCleared ? now : null,
    verifiedBy: exitCleared ? verifiedBy : '',
    verifiedAt: exitCleared ? now : null,
    createdAt: now
  });

  await receipt.save(queryOpts);
  return receipt;
};

/**
 * Shared handler: Preview exit charges for a booking without mutating booking or setting checkOutTime
 */
export const handleExitPreviewRequest = async (req, res, bookingId) => {
  if (!bookingId) {
    return res.status(400).json({ success: false, message: 'bookingId is required.' });
  }

  const booking = await Booking.findById(bookingId).populate('venueId').populate('slotId');
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found.' });
  }

  if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Access denied to this booking.' });
  }

  if (booking.status !== 'active' && booking.status !== 'completed') {
    return res.status(400).json({
      success: false,
      message: `Cannot calculate exit for booking with status '${booking.status}'. Vehicle must be checked in.`
    });
  }

  const calculation = calculateExitCharges(booking);
  const existingReceipt = await Receipt.findOne({ bookingId: booking._id });

  if (
    calculation.amountDue <= 0 &&
    (booking.paymentStatus === 'paid' || booking.paymentStatus === 'settled')
  ) {
    if (existingReceipt && (existingReceipt.paymentStatus === 'settled' || existingReceipt.paymentStatus === 'paid')) {
      return res.json({
        success: true,
        alreadySettled: true,
        receipt: existingReceipt,
        booking,
        calculation,
        gatewayConfigured: isGatewayConfigured(),
        razorpayKeyId: getRazorpayKeyId()
      });
    }
    return res.json({
      success: true,
      alreadySettled: true,
      booking,
      calculation,
      gatewayConfigured: isGatewayConfigured(),
      razorpayKeyId: getRazorpayKeyId()
    });
  }

  return res.json({
    success: true,
    alreadySettled: false,
    cashPending: booking.paymentMethod === 'CASH' && booking.paymentStatus === 'pending',
    booking: {
      _id: booking._id,
      bookingCode: booking.bookingCode,
      vehicleNumber: booking.vehicleNumber,
      vehicleType: booking.vehicleType,
      slotNumber: booking.slotNumber,
      venueName: booking.venueId?.name || 'AI ParkSlot Venue',
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      paymentMethod: booking.paymentMethod,
      lastPaymentError: booking.lastPaymentError || ''
    },
    calculation,
    gatewayConfigured: isGatewayConfigured(),
    razorpayKeyId: getRazorpayKeyId()
  });
};

/**
 * Shared handler: Create Razorpay payment order for server-calculated amountDue
 */
export const handleCreatePaymentOrderRequest = async (req, res, bookingId) => {
  if (!bookingId) {
    return res.status(400).json({ success: false, message: 'bookingId is required.' });
  }

  const booking = await Booking.findById(bookingId);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found.' });
  }

  if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Access denied to this booking.' });
  }

  if (booking.status !== 'active') {
    return res.status(400).json({
      success: false,
      message: `Cannot initiate payment for booking with status '${booking.status}'.`
    });
  }

  const calculation = calculateExitCharges(booking);

  if (calculation.amountDue <= 0) {
    return res.json({
      success: true,
      noPaymentNeeded: true,
      message: 'No payment due. You may proceed to exit verification.'
    });
  }

  if (!isGatewayConfigured()) {
    return res.status(503).json({
      success: false,
      gatewayConfigured: false,
      message: `Online payment gateway is not configured. Balance of ₹${calculation.amountDue} can be paid via Cash at Exit.`
    });
  }

  const orderResult = await createPaymentOrder({
    amount: calculation.amountDue,
    bookingCode: booking.bookingCode,
    notes: {
      bookingId: String(booking._id),
      slotNumber: booking.slotNumber,
      vehicleNumber: booking.vehicleNumber
    }
  });

  if (!orderResult.success) {
    return res.status(500).json(orderResult);
  }

  booking.razorpayOrderId = orderResult.orderId;
  booking.pendingOrderAmount = calculation.amountDue;
  await booking.save();

  return res.json({
    success: true,
    gatewayConfigured: true,
    order: orderResult,
    amountDue: calculation.amountDue,
    overtimeFee: calculation.overtimeFee,
    bookingCode: booking.bookingCode
  });
};

/**
 * Shared handler: Verify Razorpay payment signature & settle exit charges without premature checkout
 */
export const handleSettleExitRequest = async (req, res, bookingIdParam = null) => {
  const {
    bookingId: bodyBookingId,
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature
  } = req.body;
  const bookingId = bookingIdParam || bodyBookingId;

  if (!bookingId) {
    return res.status(400).json({ success: false, message: 'bookingId is required.' });
  }

  const booking = await Booking.findById(bookingId).populate('venueId').populate('slotId');
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found.' });
  }

  if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Access denied to this booking.' });
  }

  if (booking.status !== 'active' && booking.status !== 'completed') {
    return res.status(400).json({
      success: false,
      message: `Cannot settle exit for booking with status '${booking.status}'.`
    });
  }

  const now = new Date();
  const calculation = calculateExitCharges(booking, now);

  // Idempotency: if already fully paid/settled and existing receipt covers current dues
  const existingReceipt = await Receipt.findOne({ bookingId: booking._id });
  if (
    calculation.amountDue <= 0 &&
    existingReceipt &&
    (existingReceipt.paymentStatus === 'settled' || existingReceipt.paymentStatus === 'paid')
  ) {
    return res.json({
      success: true,
      message: 'Digital Receipt already issued for this booking.',
      receipt: existingReceipt,
      booking,
      calculation
    });
  }

  let paymentMethod = booking.paymentMethod === 'CASH' ? 'CASH' : 'Prepaid';
  let verifiedTxnRef = booking.paymentReference || booking.bookingCode;

  if (calculation.amountDue > 0) {
    if (!isGatewayConfigured()) {
      booking.overtimeFee = calculation.overtimeFee;
      booking.finalAmount = calculation.finalAmount;
      if (booking.paymentStatus === 'paid') booking.paymentStatus = 'pending';
      await booking.save();

      return res.status(503).json({
        success: false,
        gatewayConfigured: false,
        message: `Payment gateway is not configured. Balance of ₹${calculation.amountDue} must be paid via Cash at Exit and confirmed by staff.`
      });
    }

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      booking.overtimeFee = calculation.overtimeFee;
      booking.finalAmount = calculation.finalAmount;
      if (booking.paymentStatus === 'paid') booking.paymentStatus = 'pending';
      await booking.save();

      return res.status(400).json({
        success: false,
        message: 'Payment verification failed: razorpay_order_id, razorpay_payment_id, and razorpay_signature are required for online settlement.'
      });
    }

    // Prevent cross-booking payment reuse
    const duplicateBookingPayment = await Booking.findOne({
      _id: { $ne: booking._id },
      razorpayPaymentId: razorpay_payment_id
    });
    const duplicateReceiptPayment = await Receipt.findOne({
      bookingId: { $ne: booking._id },
      transactionRef: razorpay_payment_id
    });
    if (duplicateBookingPayment || duplicateReceiptPayment) {
      return res.status(409).json({
        success: false,
        message: 'Security error: This payment ID has already been used for another booking.'
      });
    }

    // Ensure order belongs to this booking if an order was created
    if (booking.razorpayOrderId && booking.razorpayOrderId !== razorpay_order_id) {
      return res.status(400).json({
        success: false,
        message: 'Payment verification failed: Razorpay order ID does not match this booking.'
      });
    }

    const isSignatureValid = verifyPaymentSignature({
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature
    });

    if (!isSignatureValid) {
      booking.overtimeFee = calculation.overtimeFee;
      booking.finalAmount = calculation.finalAmount;
      if (booking.paymentStatus === 'paid') {
        booking.paymentStatus = 'pending';
      } else if (booking.paymentStatus === 'unpaid') {
        booking.paymentStatus = 'failed';
      }
      booking.lastPaymentError = 'Invalid Razorpay gateway signature.';
      await booking.save();

      return res.status(400).json({
        success: false,
        message: 'Payment verification failed: Invalid Razorpay gateway signature. Payment has NOT been verified.'
      });
    }

    if (booking.pendingOrderAmount && booking.pendingOrderAmount < calculation.amountDue) {
      return res.status(400).json({
        success: false,
        message: `Order amount mismatch: current dues are ₹${calculation.amountDue}. Please initiate a fresh payment order.`
      });
    }

    paymentMethod = 'RAZORPAY';
    verifiedTxnRef = razorpay_payment_id;
    booking.razorpayOrderId = razorpay_order_id;
    booking.razorpayPaymentId = razorpay_payment_id;
    booking.paymentReference = razorpay_payment_id;
    booking.paymentConfirmedAt = now;
    booking.lastPaymentError = '';
  }

  booking.actualHours = calculation.durationHours;
  booking.overtimeFee = calculation.overtimeFee;
  booking.finalAmount = calculation.finalAmount;
  booking.paidAmount = calculation.finalAmount;
  booking.paymentStatus = 'settled';
  booking.paymentMethod = paymentMethod;
  await booking.save();

  const receipt = await upsertDigitalReceiptForBooking({
    booking,
    calculation,
    paymentMethod,
    paymentStatus: 'settled',
    transactionRef: verifiedTxnRef,
    now,
    exitCleared: booking.status === 'completed',
    verifiedBy: booking.status === 'completed' ? (booking.checkedOutBy || 'Gate Exit') : ''
  });

  return res.status(201).json({
    success: true,
    message: 'Payment verified and Digital Receipt generated successfully!',
    receipt,
    booking,
    calculation
  });
};

/**
 * Shared handler: Customer selects Offline Cash Payment -> PENDING until Admin/Attendant confirms
 */
export const handleRequestCashPayment = async (req, res, bookingIdParam = null) => {
  const bookingId = bookingIdParam || req.body?.bookingId;
  if (!bookingId) {
    return res.status(400).json({ success: false, message: 'bookingId is required.' });
  }

  const booking = await Booking.findById(bookingId).populate('venueId').populate('slotId');
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found.' });
  }

  if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Access denied to this booking.' });
  }

  if (booking.status !== 'active') {
    return res.status(400).json({
      success: false,
      message: `Cash payment can only be requested for active parked bookings (status: '${booking.status}').`
    });
  }

  const now = new Date();
  const calculation = calculateExitCharges(booking, now);

  if (calculation.amountDue <= 0) {
    return res.status(400).json({
      success: false,
      message: 'This booking is already paid in full.'
    });
  }

  booking.paymentMethod = 'CASH';
  booking.paymentStatus = 'pending';
  booking.actualHours = calculation.durationHours;
  booking.overtimeFee = calculation.overtimeFee;
  booking.finalAmount = calculation.finalAmount;
  booking.cashRequestedAt = now;
  booking.lastPaymentError = '';
  await booking.save();

  return res.json({
    success: true,
    message: `Cash payment of ₹${calculation.amountDue} recorded as PENDING. Please pay at the counter/exit booth for Admin confirmation before exiting.`,
    paymentMethod: 'CASH',
    paymentStatus: 'pending',
    amountDue: calculation.amountDue,
    booking,
    calculation
  });
};

/**
 * Shared handler: Record failed online payment attempt safely without settling or completing exit
 */
export const handleRecordPaymentFailed = async (req, res, bookingIdParam = null) => {
  const bookingId = bookingIdParam || req.body?.bookingId;
  const reason = req.body?.reason || 'Online payment failed or was declined.';
  if (!bookingId) {
    return res.status(400).json({ success: false, message: 'bookingId is required.' });
  }

  const booking = await Booking.findById(bookingId);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found.' });
  }

  if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Access denied to this booking.' });
  }

  const calc = calculateExitCharges(booking);
  if (calc.amountDue <= 0 && (booking.paymentStatus === 'paid' || booking.paymentStatus === 'settled')) {
    return res.json({
      success: true,
      message: 'Booking is already paid.',
      paymentStatus: booking.paymentStatus
    });
  }

  booking.paymentStatus = 'failed';
  booking.lastPaymentError = String(reason).slice(0, 300);
  await booking.save();

  return res.json({
    success: true,
    message: 'Payment failure recorded. Exit remains blocked until payment is confirmed. You may retry payment.',
    paymentStatus: 'failed',
    booking
  });
};

/**
 * 1. Customer: Preview exit charges and duration for active booking
 * POST /api/receipts/preview-exit
 */
router.post('/preview-exit', requireAuth, async (req, res) => {
  try {
    return await handleExitPreviewRequest(req, res, req.body?.bookingId);
  } catch (error) {
    console.error('Exit preview error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 2. Initiate Payment: Create gateway order for unpaid exit balance
 * POST /api/receipts/create-payment-order
 */
router.post('/create-payment-order', requireAuth, async (req, res) => {
  try {
    return await handleCreatePaymentOrderRequest(req, res, req.body?.bookingId);
  } catch (error) {
    console.error('Create payment order error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 3. Verify Payment & Generate Digital Receipt
 * POST /api/receipts/settle-exit
 */
router.post('/settle-exit', requireAuth, async (req, res) => {
  try {
    return await handleSettleExitRequest(req, res, null);
  } catch (error) {
    console.error('Exit settlement error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 3b. Customer selects Cash at Exit (PENDING until Admin confirms)
 * POST /api/receipts/request-cash
 */
router.post('/request-cash', requireAuth, async (req, res) => {
  try {
    return await handleRequestCashPayment(req, res, null);
  } catch (error) {
    console.error('Cash payment request error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 3c. Record failed Razorpay attempt cleanly
 * POST /api/receipts/payment-failed
 */
router.post('/payment-failed', requireAuth, async (req, res) => {
  try {
    return await handleRecordPaymentFailed(req, res, null);
  } catch (error) {
    console.error('Record payment failure error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 4. Fetch receipt by bookingId
 * GET /api/receipts/booking/:bookingId
 */
router.get('/booking/:bookingId', requireAuth, async (req, res) => {
  try {
    const receipt = await Receipt.findOne({ bookingId: req.params.bookingId })
      .populate('venueId')
      .populate('slotId');

    if (!receipt) {
      return res.status(404).json({ success: false, message: 'Digital receipt not found for this booking.' });
    }

    if (String(receipt.userId) !== String(req.user._id) && req.user.role !== 'admin' && req.user.role !== 'attendant') {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    res.json({ success: true, receipt });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 5. Fetch receipt by receiptId or receiptNumber
 * GET /api/receipts/:id
 */
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const isObjectId = mongoose.Types.ObjectId.isValid(req.params.id);
    const query = isObjectId 
      ? { $or: [{ _id: req.params.id }, { receiptNumber: req.params.id.toUpperCase() }] }
      : { receiptNumber: req.params.id.toUpperCase() };

    const receipt = await Receipt.findOne(query).populate('venueId').populate('slotId');
    if (!receipt) {
      return res.status(404).json({ success: false, message: 'Receipt not found.' });
    }

    if (String(receipt.userId) !== String(req.user._id) && req.user.role !== 'admin' && req.user.role !== 'attendant') {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    res.json({ success: true, receipt });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 6. Guard / Staff Verification Screen Endpoint
 * POST /api/receipts/verify
 * Confirms genuine paid receipt; rejects pending, revoked, invalid, and already-used passes
 */
router.post('/verify', requireStaff, async (req, res) => {
  try {
    const { receiptNumber, verificationToken, qrData } = req.body;

    let targetNumber = receiptNumber;
    let targetToken = verificationToken;

    if (qrData) {
      try {
        const parsed = JSON.parse(qrData);
        if (parsed.type === 'APS_RECEIPT_V1') {
          targetNumber = parsed.receiptNumber || targetNumber;
          targetToken = parsed.token || targetToken;
        } else if (parsed.receiptNumber) {
          targetNumber = parsed.receiptNumber;
        }
      } catch {
        targetNumber = qrData.trim();
      }
    }

    if (!targetNumber && !targetToken) {
      return res.status(400).json({
        success: false,
        status: 'invalid',
        badge: 'RED',
        message: 'Please provide a Receipt Number, Verification QR, or Token.'
      });
    }

    const query = {};
    if (targetNumber) query.receiptNumber = targetNumber.trim().toUpperCase();
    if (targetToken) query.verificationToken = targetToken.trim();

    const receipt = await Receipt.findOne(query).populate('venueId').populate('slotId');
    if (!receipt) {
      return res.status(404).json({
        success: false,
        status: 'invalid',
        badge: 'RED',
        message: 'PAYMENT PENDING / INVALID: Receipt not found in system.'
      });
    }

    // Check payment status: reject pending or unpaid
    if (receipt.paymentStatus !== 'settled' && receipt.paymentStatus !== 'paid') {
      return res.status(200).json({
        success: false,
        status: 'pending_payment',
        badge: 'RED',
        message: `PAYMENT PENDING: Outstanding overtime charges of ₹${receipt.overtimeFee} are unpaid.`,
        receipt
      });
    }

    // Check if already used / exited
    if (receipt.status === 'used' || receipt.exitCleared) {
      const exitTimeStr = receipt.exitClearedAt 
        ? new Date(receipt.exitClearedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'earlier';

      return res.status(200).json({
        success: false,
        status: 'already_used',
        badge: 'GREY',
        message: `ALREADY USED: Exit pass was already cleared at ${exitTimeStr} by ${receipt.verifiedBy || 'Gate'}. Cannot be reused.`,
        receipt
      });
    }

    if (receipt.status === 'revoked') {
      return res.status(200).json({
        success: false,
        status: 'invalid',
        badge: 'RED',
        message: 'INVALID: This receipt has been revoked by parking management.',
        receipt
      });
    }

    // GREEN: Verified & Ready for clearance
    return res.status(200).json({
      success: true,
      status: 'verified',
      badge: 'GREEN',
      message: 'PAYMENT VERIFIED: All parking and overtime fees fully paid. Barrier clearance authorized.',
      receipt
    });
  } catch (error) {
    console.error('Receipt verification error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 7. Guard / Staff: Confirm physical exit & release slot
 * POST /api/receipts/confirm-exit
 * CRITICAL FIX:
 * - Independently re-verifies payment status on backend
 * - Atomic conditional transition prevents concurrent double-clearance
 * - checkOutTime and slot release happen ONLY HERE!
 */
router.post('/confirm-exit', requireStaff, async (req, res) => {
  try {
    const { receiptId, receiptNumber } = req.body;
    if (!receiptId && !receiptNumber) {
      return res.status(400).json({ success: false, message: 'receiptId or receiptNumber is required.' });
    }

    const query = receiptId 
      ? { _id: receiptId } 
      : { receiptNumber: receiptNumber.toUpperCase() };

    // Atomic conditional findOneAndUpdate:
    // Only succeeds if receipt is 'valid', not already 'used', exitCleared === false, and payment is settled/paid
    const now = new Date();
    const staffName = req.user?.name ? `${req.user.name} (${req.user.role})` : 'Exit Guard Barrier';

    const receipt = await Receipt.findOneAndUpdate(
      {
        ...query,
        status: 'valid',
        exitCleared: false,
        paymentStatus: { $in: ['paid', 'settled'] }
      },
      {
        $set: {
          status: 'used',
          exitCleared: true,
          exitClearedAt: now,
          checkOutTime: now,
          verifiedBy: staffName,
          verifiedAt: now
        }
      },
      { new: true }
    );

    if (!receipt) {
      // Check why it failed
      const existing = await Receipt.findOne(query);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Receipt not found.' });
      }
      if (existing.paymentStatus !== 'paid' && existing.paymentStatus !== 'settled') {
        return res.status(400).json({
          success: false,
          message: `Cannot confirm exit: Payment is ${existing.paymentStatus.toUpperCase()} (outstanding dues: ₹${existing.overtimeFee}).`
        });
      }
      if (existing.status === 'used' || existing.exitCleared) {
        return res.status(409).json({
          success: false,
          message: 'Exit already confirmed and cleared previously for this receipt. Cannot reuse.'
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Receipt is not in a valid state for exit confirmation.'
      });
    }

    // Complete booking atomically and set checkOutTime
    const booking = await Booking.findById(receipt.bookingId);
    if (booking) {
      booking.status = 'completed';
      booking.checkOutTime = now;
      booking.checkedOutBy = staffName;
      await booking.save();
    }

    // Release slot safely (check for upcoming reservation on this slot)
    const slot = await Slot.findById(receipt.slotId || booking?.slotId);
    let nextSlotStatus = 'vacant';
    let upcomingBooking = null;

    if (slot) {
      upcomingBooking = await Booking.findOne({
        slotId: slot._id,
        status: 'booked',
        startTime: { $gte: new Date(now.getTime() - 30 * 60000) }
      }).sort({ startTime: 1 });

      if (upcomingBooking) {
        slot.status = 'reserved';
        slot.currentBookingId = upcomingBooking._id;
        slot.activeVehicleNumber = upcomingBooking.vehicleNumber;
        slot.lastUpdated = now;
        nextSlotStatus = 'reserved';
        await slot.save();
      } else {
        slot.status = 'vacant';
        slot.currentBookingId = null;
        slot.activeVehicleNumber = '';
        slot.lastUpdated = now;
        nextSlotStatus = 'vacant';
        await slot.save();
      }
    }

    res.json({
      success: true,
      message: `EXIT CONFIRMED: Barrier opened! Vehicle ${receipt.vehicleNumber} departed. Slot ${receipt.slotNumber} marked as ${nextSlotStatus.toUpperCase()}.`,
      receipt,
      slotStatusAfterExit: nextSlotStatus,
      upcomingBooking: upcomingBooking ? {
        bookingCode: upcomingBooking.bookingCode,
        userName: upcomingBooking.userName,
        startTime: upcomingBooking.startTime
      } : null
    });
  } catch (error) {
    console.error('Confirm exit error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 8. Admin / Attendant: Financial Summary & Verification History
 * GET /api/receipts/admin/summary
 */
router.get('/admin/summary', requireStaff, async (req, res) => {
  try {
    const advanceAgg = await Booking.aggregate([
      { $match: { paymentStatus: { $in: ['paid', 'settled'] } } },
      { $group: { _id: null, totalAdvance: { $sum: '$totalAmount' } } }
    ]);
    const totalAdvance = advanceAgg[0]?.totalAdvance || 0;

    const overtimeAgg = await Booking.aggregate([
      { $match: { paymentStatus: { $in: ['paid', 'settled'] }, overtimeFee: { $gt: 0 } } },
      { $group: { _id: null, totalOvertime: { $sum: '$overtimeFee' } } }
    ]);
    const totalOvertime = overtimeAgg[0]?.totalOvertime || 0;

    const now = new Date();
    const activeBookings = await Booking.find({ status: 'active' });
    let totalPendingOvertime = 0;
    let pendingCount = 0;

    for (const b of activeBookings) {
      const calc = calculateExitCharges(b, now);
      if (calc.overtimeFee > 0 && calc.amountDue > 0) {
        totalPendingOvertime += calc.overtimeFee;
        pendingCount += 1;
      }
    }

    const totalReceiptsCount = await Receipt.countDocuments();
    const clearedExitsCount = await Receipt.countDocuments({ exitCleared: true });
    const pendingExitPassesCount = await Receipt.countDocuments({ exitCleared: false, status: 'valid' });

    const recentReceipts = await Receipt.find()
      .populate('venueId', 'name city')
      .populate('slotId', 'slotNumber floor section')
      .sort({ createdAt: -1 })
      .limit(50);

    res.json({
      success: true,
      stats: {
        totalAdvance,
        totalOvertime,
        totalCollected: totalAdvance + totalOvertime,
        totalPendingOvertime,
        pendingVehiclesCount: pendingCount,
        totalReceiptsCount,
        clearedExitsCount,
        pendingExitPassesCount
      },
      recentReceipts
    });
  } catch (error) {
    console.error('Receipts admin summary error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
