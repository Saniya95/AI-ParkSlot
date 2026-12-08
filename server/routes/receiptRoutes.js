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
 * Pure calculation helper: computes live duration, grace period, and overtime fee without mutating DB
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

  const prepaidAmount = Number(booking.totalAmount) || 0;
  const finalAmount = prepaidAmount + overtimeFee;
  const pendingAmount = overtimeFee;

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
    prepaidAmount,
    finalAmount,
    pendingAmount
  };
};

/**
 * 1. Customer: Preview exit charges and duration for active booking
 * POST /api/receipts/preview-exit
 * CRITICAL FIX: Does NOT mutate booking and does NOT set checkOutTime
 */
router.post('/preview-exit', requireAuth, async (req, res) => {
  try {
    const { bookingId } = req.body;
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

    // If an existing receipt is already paid/settled, return it
    const existingReceipt = await Receipt.findOne({ bookingId: booking._id });
    if (existingReceipt && (existingReceipt.paymentStatus === 'settled' || existingReceipt.paymentStatus === 'paid')) {
      return res.json({
        success: true,
        alreadySettled: true,
        receipt: existingReceipt,
        booking
      });
    }

    if (booking.status !== 'active' && booking.status !== 'completed') {
      return res.status(400).json({
        success: false,
        message: `Cannot calculate exit for booking with status '${booking.status}'. Vehicle must be checked in.`
      });
    }

    const calculation = calculateExitCharges(booking);

    res.json({
      success: true,
      booking: {
        _id: booking._id,
        bookingCode: booking.bookingCode,
        vehicleNumber: booking.vehicleNumber,
        slotNumber: booking.slotNumber,
        venueName: booking.venueId?.name || 'AI ParkSlot Venue',
        status: booking.status
      },
      calculation,
      gatewayConfigured: isGatewayConfigured(),
      razorpayKeyId: getRazorpayKeyId()
    });
  } catch (error) {
    console.error('Exit preview error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 2. Initiate Payment: Create gateway order for pending overtime
 * POST /api/receipts/create-payment-order
 */
router.post('/create-payment-order', requireAuth, async (req, res) => {
  try {
    const { bookingId } = req.body;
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

    // Recalculate overtime fee server-side
    const calculation = calculateExitCharges(booking);

    if (calculation.overtimeFee === 0) {
      return res.json({
        success: true,
        noPaymentNeeded: true,
        message: 'No overtime fees due. You may directly generate your digital exit pass.'
      });
    }

    if (!isGatewayConfigured()) {
      return res.status(503).json({
        success: false,
        gatewayConfigured: false,
        message: `Online payment gateway is not configured. Overtime balance of ₹${calculation.overtimeFee} must be settled through parking staff/manager.`
      });
    }

    const orderResult = await createPaymentOrder({
      amount: calculation.overtimeFee,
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

    res.json({
      success: true,
      gatewayConfigured: true,
      order: orderResult,
      overtimeFee: calculation.overtimeFee,
      bookingCode: booking.bookingCode
    });
  } catch (error) {
    console.error('Create payment order error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 3. Verify Payment & Generate Digital Receipt
 * POST /api/receipts/settle-exit
 * CRITICAL FIX:
 * - Never accepts client-supplied transactionRef or paymentStatus as proof
 * - If overtimeFee > 0, requires cryptographically verified Razorpay signature
 * - Does NOT set checkOutTime during payment (stays null until physical departure)
 * - Booking status remains 'active' until physical departure confirmation
 */
router.post('/settle-exit', requireAuth, async (req, res) => {
  try {
    const { 
      bookingId, 
      razorpay_order_id, 
      razorpay_payment_id, 
      razorpay_signature 
    } = req.body;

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

    // Idempotency: return existing paid receipt if already settled
    const existingReceipt = await Receipt.findOne({ bookingId: booking._id });
    if (existingReceipt && (existingReceipt.paymentStatus === 'settled' || existingReceipt.paymentStatus === 'paid')) {
      return res.json({
        success: true,
        message: 'Digital Receipt already issued for this booking.',
        receipt: existingReceipt
      });
    }

    if (booking.status !== 'active' && booking.status !== 'completed') {
      return res.status(400).json({
        success: false,
        message: `Cannot settle exit for booking with status '${booking.status}'.`
      });
    }

    const now = new Date();
    const calculation = calculateExitCharges(booking, now);

    let paymentMethod = 'Prepaid';
    let verifiedTxnRef = booking.bookingCode;

    // OVERTIME PAYMENT VERIFICATION
    if (calculation.overtimeFee > 0) {
      // Require real gateway payment verification - NEVER accept unverified claims
      if (!isGatewayConfigured()) {
        // Retain dues accurately without faking settlement
        booking.overtimeFee = calculation.overtimeFee;
        booking.finalAmount = calculation.finalAmount;
        booking.paymentStatus = 'pending';
        await booking.save();

        return res.status(503).json({
          success: false,
          gatewayConfigured: false,
          message: `Payment gateway is not configured. Overtime balance of ₹${calculation.overtimeFee} is pending and must be settled with staff.`
        });
      }

      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        // Retain dues
        booking.overtimeFee = calculation.overtimeFee;
        booking.finalAmount = calculation.finalAmount;
        booking.paymentStatus = 'pending';
        await booking.save();

        return res.status(400).json({
          success: false,
          message: 'Payment verification failed: razorpay_order_id, razorpay_payment_id, and razorpay_signature are required for overtime settlement.'
        });
      }

      const isSignatureValid = verifyPaymentSignature({
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature
      });

      if (!isSignatureValid) {
        // Retain dues
        booking.overtimeFee = calculation.overtimeFee;
        booking.finalAmount = calculation.finalAmount;
        booking.paymentStatus = 'pending';
        await booking.save();

        return res.status(400).json({
          success: false,
          message: 'Payment verification failed: Invalid Razorpay gateway signature. Payment has NOT been verified.'
        });
      }

      paymentMethod = 'Razorpay';
      verifiedTxnRef = razorpay_payment_id;
    }

    // Generate unique receipt number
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

    // Create Receipt
    // CRITICAL FIX: checkOutTime remains null until confirmed physical departure!
    const receipt = new Receipt({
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
      checkOutTime: null, // Keep unset until physical departure
      reservedHours: calculation.estimatedHours,
      actualHours: calculation.durationHours,
      ratePerHour: calculation.ratePerHour,
      gracePeriodMinutes: calculation.gracePeriodMinutes,
      advancePaid: calculation.prepaidAmount,
      overtimeFee: calculation.overtimeFee,
      totalPaid: calculation.finalAmount,
      paymentStatus: 'settled',
      paymentMethod,
      transactionRef: verifiedTxnRef,
      verificationToken,
      qrPayload,
      qrImage,
      status: 'valid',
      exitCleared: false,
      createdAt: now
    });

    await receipt.save();

    // Update Booking
    // CRITICAL FIX: keep booking.checkOutTime null and status 'active' until physical departure!
    booking.actualHours = calculation.durationHours;
    booking.overtimeFee = calculation.overtimeFee;
    booking.finalAmount = calculation.finalAmount;
    booking.paymentStatus = 'settled';
    booking.paymentMethod = paymentMethod;
    // checkOutTime stays null
    // status stays active (unless booking was already completed)
    await booking.save();

    res.status(201).json({
      success: true,
      message: 'Payment verified and Digital Receipt generated successfully!',
      receipt,
      calculation
    });
  } catch (error) {
    console.error('Exit settlement error:', error);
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
      { $match: { paymentStatus: 'settled', overtimeFee: { $gt: 0 } } },
      { $group: { _id: null, totalOvertime: { $sum: '$overtimeFee' } } }
    ]);
    const totalOvertime = overtimeAgg[0]?.totalOvertime || 0;

    const now = new Date();
    const activeBookings = await Booking.find({ status: 'active' });
    let totalPendingOvertime = 0;
    let pendingCount = 0;

    for (const b of activeBookings) {
      const calc = calculateExitCharges(b, now);
      if (calc.overtimeFee > 0) {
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
