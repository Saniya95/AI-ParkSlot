import express from 'express';
import crypto from 'crypto';
import Booking from '../models/Booking.js';
import Slot from '../models/Slot.js';
import Venue from '../models/Venue.js';
import Receipt from '../models/Receipt.js';
import { generateQrCodes, generateReceiptQrCode } from '../services/qrService.js';
import { calculateExitCharges } from './receiptRoutes.js';
import { 
  isGatewayConfigured, 
  getRazorpayKeyId, 
  createPaymentOrder, 
  verifyPaymentSignature 
} from '../services/paymentService.js';
import { requireAuth, requireAdmin, optionalAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

// Create a new booking (Protected: requires authenticated user)
router.post('/', requireAuth, async (req, res) => {
  try {
    const {
      venueId,
      slotId,
      vehicleNumber,
      vehicleType = 'car',
      startTime,
      estimatedHours = 2,
      paymentMethod = 'UPI'
    } = req.body;

    const userId = req.user._id;
    const userName = req.body.userName || req.user.name;
    const userPhone = req.body.userPhone || req.user.phone;

    if (!venueId || !slotId || !vehicleNumber || !startTime) {
      return res.status(400).json({ success: false, message: 'Missing required booking fields.' });
    }

    const venue = await Venue.findById(venueId);
    if (!venue) return res.status(404).json({ success: false, message: 'Venue not found.' });

    const slot = await Slot.findById(slotId);
    if (!slot) return res.status(404).json({ success: false, message: 'Slot not found.' });

    // Calculate rates
    const rate = venue.ratesPerHour[vehicleType] || venue.ratesPerHour.car || 40;
    const totalAmount = rate * Number(estimatedHours);

    const start = new Date(startTime);
    const end = new Date(start.getTime() + Number(estimatedHours) * 60 * 60 * 1000);

    // Fix: Accurate interval intersection check (S_old < E_new && E_old > S_new)
    const conflict = await Booking.findOne({
      slotId,
      status: { $in: ['booked', 'active'] },
      startTime: { $lt: end },
      endTime: { $gt: start }
    });

    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Slot ${slot.slotNumber} already has an overlapping active or upcoming reservation during that window (${new Date(conflict.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - ${new Date(conflict.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}). Please select another slot or use AI Recommendations.`
      });
    }

    // Generate unique booking code
    const randomCode = 'APS-' + Math.floor(100000 + Math.random() * 900000);

    // Generate Dual QR Codes (Entry and Exit)
    const { entryQrData, exitQrData, entryQrImage, exitQrImage } = await generateQrCodes({
      bookingCode: randomCode,
      slotNumber: slot.slotNumber,
      vehicleNumber: vehicleNumber.toUpperCase().trim(),
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      venueId: venue._id.toString()
    });

    const booking = await Booking.create({
      bookingCode: randomCode,
      userId: userId || '60d0fe4f5311236168a109ca', // fallback if guest
      userName: userName || 'Guest Driver',
      userPhone: userPhone || '',
      venueId,
      slotId,
      slotNumber: slot.slotNumber,
      vehicleNumber: vehicleNumber.toUpperCase().trim(),
      vehicleType,
      startTime: start,
      endTime: end,
      estimatedHours: Number(estimatedHours),
      ratePerHour: rate,
      totalAmount,
      finalAmount: totalAmount,
      paymentStatus: 'paid',
      paymentMethod,
      status: 'booked',
      gracePeriodMinutes: 30,
      entryQrData,
      exitQrData,
      entryQrImage,
      exitQrImage
    });

    // Fix: The slot is IMMEDIATELY marked as 'reserved' while the user is at home/driving!
    // This ensures no one else sees it as vacant or tries to take it before entry QR is scanned.
    const now = new Date();
    if (slot.status === 'vacant') {
      slot.status = 'reserved';
      slot.currentBookingId = booking._id;
      slot.activeVehicleNumber = booking.vehicleNumber;
      slot.lastUpdated = now;
      await slot.save();
    }

    res.status(201).json({
      success: true,
      message: `Reservation confirmed for Slot ${slot.slotNumber}! Slot is now securely RESERVED on hold. Dual QR passes generated.`,
      booking
    });
  } catch (error) {
    console.error('Create booking error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get bookings for a user (Protected: own bookings or admin)
router.get('/user/:userId', requireAuth, async (req, res) => {
  try {
    if (String(req.user._id) !== String(req.params.userId) && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied. You can only view your own bookings.' });
    }

    const bookings = await Booking.find({ userId: req.params.userId })
      .populate('venueId')
      .populate('slotId')
      .sort({ createdAt: -1 });

    res.json({ success: true, count: bookings.length, data: bookings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get bookings (Admins see all; Regular users see only their own)
router.get('/', optionalAuth, async (req, res) => {
  try {
    if (!req.user) {
      // Unauthenticated visitors do not have private bookings
      return res.json({ success: true, count: 0, data: [] });
    }

    const filter = {};
    if (req.user.role !== 'admin') {
      filter.userId = req.user._id;
    } else {
      const { status, venueId } = req.query;
      if (status) filter.status = status;
      if (venueId) filter.venueId = venueId;
    }

    const bookings = await Booking.find(filter)
      .populate('venueId')
      .populate('slotId')
      .sort({ createdAt: -1 })
      .limit(100);

    res.json({ success: true, count: bookings.length, data: bookings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get single booking by bookingCode
router.get('/:code', async (req, res) => {
  try {
    const booking = await Booking.findOne({ bookingCode: req.params.code })
      .populate('venueId')
      .populate('slotId');

    if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });

    res.json({ success: true, data: booking });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Cancel a booking (Protected: owner or admin)
router.post('/:id/cancel', requireAuth, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });

    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied. You cannot cancel someone else\'s reservation.' });
    }

    if (booking.status === 'active' || booking.status === 'completed') {
      return res.status(400).json({ success: false, message: `Cannot cancel a booking that is ${booking.status}.` });
    }

    booking.status = 'cancelled';
    booking.paymentStatus = 'refunded';
    await booking.save();

    // Check if slot was reserved for this booking; if so, restore to vacant unless another upcoming booking exists
    const slot = await Slot.findById(booking.slotId);
    if (slot && slot.status === 'reserved' && String(slot.currentBookingId) === String(booking._id)) {
      const nextBooking = await Booking.findOne({
        slotId: slot._id,
        status: 'booked',
        _id: { $ne: booking._id },
        startTime: { $gte: new Date(Date.now() - 30 * 60000) }
      }).sort({ startTime: 1 });

      if (nextBooking) {
        slot.currentBookingId = nextBooking._id;
        slot.activeVehicleNumber = nextBooking.vehicleNumber;
        slot.status = 'reserved';
      } else {
        slot.status = 'vacant';
        slot.currentBookingId = null;
        slot.activeVehicleNumber = '';
      }
      await slot.save();
    }

    res.json({
      success: true,
      message: `Booking ${booking.bookingCode} has been cancelled and refunded.`,
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: Reassign an upcoming booking to a different vacant slot
router.post('/:id/reassign', requireAdmin, async (req, res) => {
  try {
    const { newSlotId } = req.body;
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });

    if (booking.status !== 'booked') {
      return res.status(400).json({ success: false, message: `Only upcoming 'booked' reservations can be reassigned. Current status is ${booking.status}.` });
    }

    const newSlot = await Slot.findById(newSlotId);
    if (!newSlot) return res.status(404).json({ success: false, message: 'New slot not found.' });

    // Check conflict on new slot
    const conflict = await Booking.findOne({
      _id: { $ne: booking._id },
      slotId: newSlot._id,
      status: { $in: ['booked', 'active'] },
      startTime: { $lt: booking.endTime },
      endTime: { $gt: booking.startTime }
    });

    if (conflict) {
      return res.status(409).json({ success: false, message: `Slot ${newSlot.slotNumber} has a conflicting booking during that time window.` });
    }

    const oldSlotId = booking.slotId;
    booking.slotId = newSlot._id;
    booking.slotNumber = newSlot.slotNumber;

    // Regenerate QR codes with new slot number
    const { entryQrData, exitQrData, entryQrImage, exitQrImage } = await generateQrCodes({
      bookingCode: booking.bookingCode,
      slotNumber: newSlot.slotNumber,
      vehicleNumber: booking.vehicleNumber,
      startTime: booking.startTime.toISOString(),
      endTime: booking.endTime.toISOString(),
      venueId: booking.venueId.toString()
    });

    booking.entryQrData = entryQrData;
    booking.exitQrData = exitQrData;
    booking.entryQrImage = entryQrImage;
    booking.exitQrImage = exitQrImage;
    await booking.save();

    // Mark new slot as reserved if vacant
    if (newSlot.status === 'vacant') {
      newSlot.status = 'reserved';
      newSlot.currentBookingId = booking._id;
      newSlot.activeVehicleNumber = booking.vehicleNumber;
      await newSlot.save();
    }

    // Restore old slot if it was reserved for this booking
    const oldSlot = await Slot.findById(oldSlotId);
    if (oldSlot && oldSlot.status === 'reserved' && String(oldSlot.currentBookingId) === String(booking._id)) {
      const nextBooking = await Booking.findOne({
        slotId: oldSlot._id,
        status: 'booked',
        _id: { $ne: booking._id },
        endTime: { $gt: new Date() }
      }).sort({ startTime: 1 });

      if (nextBooking) {
        oldSlot.currentBookingId = nextBooking._id;
        oldSlot.activeVehicleNumber = nextBooking.vehicleNumber;
        oldSlot.status = 'reserved';
      } else {
        oldSlot.status = 'vacant';
        oldSlot.currentBookingId = null;
        oldSlot.activeVehicleNumber = '';
      }
      await oldSlot.save();
    }

    res.json({
      success: true,
      message: `Booking ${booking.bookingCode} successfully reassigned to Slot ${newSlot.slotNumber}. Dual QR passes re-issued.`,
      booking
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Exit calculation preview for active booking
router.post('/:id/exit-preview', requireAuth, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id).populate('venueId').populate('slotId');
    if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });

    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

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
        message: `Cannot preview exit for booking with status '${booking.status}'.`
      });
    }

    const calculation = calculateExitCharges(booking);
    res.json({ 
      success: true, 
      booking, 
      calculation,
      gatewayConfigured: isGatewayConfigured(),
      razorpayKeyId: getRazorpayKeyId()
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Create payment order for pending overtime
router.post('/:id/create-payment-order', requireAuth, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });

    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (booking.status !== 'active') {
      return res.status(400).json({
        success: false,
        message: `Cannot create payment order for booking with status '${booking.status}'.`
      });
    }

    const calculation = calculateExitCharges(booking);
    if (calculation.overtimeFee === 0) {
      return res.json({
        success: true,
        noPaymentNeeded: true,
        message: 'No overtime fees due.'
      });
    }

    if (!isGatewayConfigured()) {
      return res.status(503).json({
        success: false,
        gatewayConfigured: false,
        message: `Payment gateway is not configured. Overtime balance of ₹${calculation.overtimeFee} must be settled with staff.`
      });
    }

    const orderResult = await createPaymentOrder({
      amount: calculation.overtimeFee,
      bookingCode: booking.bookingCode
    });

    if (!orderResult.success) {
      return res.status(500).json(orderResult);
    }

    res.json({
      success: true,
      gatewayConfigured: true,
      order: orderResult,
      overtimeFee: calculation.overtimeFee
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Exit payment settlement and receipt generation
router.post('/:id/settle-exit', requireAuth, async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const booking = await Booking.findById(req.params.id).populate('venueId').populate('slotId');
    if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });

    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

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

    if (calculation.overtimeFee > 0) {
      if (!isGatewayConfigured()) {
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
        booking.overtimeFee = calculation.overtimeFee;
        booking.finalAmount = calculation.finalAmount;
        booking.paymentStatus = 'pending';
        await booking.save();

        return res.status(400).json({
          success: false,
          message: 'Payment verification failed: Gateway order, payment ID, and signature are required for overtime settlement.'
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
        booking.paymentStatus = 'pending';
        await booking.save();

        return res.status(400).json({
          success: false,
          message: 'Payment verification failed: Invalid Razorpay gateway signature.'
        });
      }

      paymentMethod = 'Razorpay';
      verifiedTxnRef = razorpay_payment_id;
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
      checkOutTime: null, // Keep null until confirmed physical departure!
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

    booking.actualHours = calculation.durationHours;
    booking.overtimeFee = calculation.overtimeFee;
    booking.finalAmount = calculation.finalAmount;
    booking.paymentStatus = 'settled';
    booking.paymentMethod = paymentMethod;
    // checkOutTime stays null
    // status stays active until physical departure!
    await booking.save();

    res.status(201).json({
      success: true,
      message: 'Exit payment settled and Digital Receipt generated successfully!',
      receipt,
      calculation
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get digital receipt for a booking
router.get('/:id/receipt', requireAuth, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });

    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin' && req.user.role !== 'attendant') {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const receipt = await Receipt.findOne({ bookingId: booking._id }).populate('venueId').populate('slotId');
    if (!receipt) return res.status(404).json({ success: false, message: 'Digital receipt not found for this booking.' });

    res.json({ success: true, receipt });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
