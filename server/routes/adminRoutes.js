import express from 'express';
import Venue from '../models/Venue.js';
import Slot from '../models/Slot.js';
import Booking from '../models/Booking.js';
import User from '../models/User.js';
import Gate from '../models/Gate.js';
import Receipt from '../models/Receipt.js';
import { calculateExitCharges, upsertDigitalReceiptForBooking } from './receiptRoutes.js';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { requireAdmin, requireStaff } from '../middleware/authMiddleware.js';

const router = express.Router();

// ==============================================================================
// STAFF / ADMIN CASH PAYMENT CONFIRMATION ENDPOINTS
// Accessible by authorized admin or attendant accounts
// ==============================================================================

// View active bookings awaiting cash payment confirmation
router.get('/pending-cash', requireStaff, async (req, res) => {
  try {
    const pendingCashBookings = await Booking.find({
      status: 'active',
      paymentMethod: 'CASH',
      paymentStatus: 'pending'
    })
      .populate('venueId', 'name address city')
      .populate('slotId', 'slotNumber floor section')
      .sort({ cashRequestedAt: -1, createdAt: -1 });

    const now = new Date();
    const enriched = pendingCashBookings.map((b) => {
      const calc = calculateExitCharges(b, now);
      return {
        _id: b._id,
        bookingCode: b.bookingCode,
        userName: b.userName,
        userPhone: b.userPhone,
        vehicleNumber: b.vehicleNumber,
        vehicleType: b.vehicleType,
        slotNumber: b.slotNumber,
        venueName: b.venueId?.name || 'AI ParkSlot Venue',
        venueId: b.venueId,
        checkInTime: b.checkInTime || b.startTime,
        cashRequestedAt: b.cashRequestedAt,
        durationHours: calc.durationHours,
        durationMinutes: calc.durationMinutes,
        baseAmount: calc.baseAmount,
        overtimeFee: calc.overtimeFee,
        amountDue: calc.amountDue,
        finalAmount: calc.finalAmount,
        paymentMethod: b.paymentMethod,
        paymentStatus: b.paymentStatus
      };
    });

    res.json({
      success: true,
      count: enriched.length,
      pendingCashBookings: enriched
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Confirm cash received for a pending cash booking (prevents duplicate confirmation)
router.post('/bookings/:id/confirm-cash', requireStaff, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id).populate('venueId').populate('slotId');
    if (!booking) {
      return res.status(404).json({ success: false, message: 'Booking not found.' });
    }

    const now = new Date();
    const calculation = calculateExitCharges(booking, now);

    if ((booking.paymentStatus === 'paid' || booking.paymentStatus === 'settled') && calculation.amountDue <= 0) {
      return res.status(409).json({
        success: false,
        message: 'Cash payment has already been confirmed for this booking. Repeated confirmation is not allowed.'
      });
    }

    if (booking.status !== 'active') {
      return res.status(400).json({
        success: false,
        message: `Cash payment can only be confirmed for active parked bookings (current status: '${booking.status}').`
      });
    }

    if (booking.paymentMethod !== 'CASH' || booking.paymentStatus !== 'pending') {
      return res.status(400).json({
        success: false,
        message: 'This booking is not awaiting offline cash confirmation.'
      });
    }

    const cashRef = `CASH-${booking.bookingCode.replace('APS-', '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
    const staffIdentity = `${req.user.name} (${req.user.role})`;

    const updatedBooking = await Booking.findOneAndUpdate(
      {
        _id: booking._id,
        status: 'active',
        paymentMethod: 'CASH',
        paymentStatus: 'pending'
      },
      {
        $set: {
          paymentStatus: 'paid',
          paidAmount: calculation.finalAmount,
          actualHours: calculation.durationHours,
          overtimeFee: calculation.overtimeFee,
          finalAmount: calculation.finalAmount,
          paymentReference: cashRef,
          paymentConfirmedAt: now,
          cashConfirmedBy: staffIdentity,
          cashConfirmedById: req.user._id
        }
      },
      { new: true }
    ).populate('venueId').populate('slotId');

    if (!updatedBooking) {
      return res.status(409).json({
        success: false,
        message: 'Cash payment was already confirmed concurrently or booking state changed.'
      });
    }

    const receipt = await upsertDigitalReceiptForBooking({
      booking: updatedBooking,
      calculation,
      paymentMethod: 'CASH',
      paymentStatus: 'paid',
      transactionRef: cashRef,
      now,
      exitCleared: false
    });

    res.json({
      success: true,
      message: `Cash payment of ₹${calculation.amountDue} confirmed by ${staffIdentity}. Exit is now eligible.`,
      booking: updatedBooking,
      receipt,
      calculation
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Enforce administrator role authorization for all remaining admin endpoints
router.use(requireAdmin);

// Admin Dashboard Summary Statistics
router.get('/stats', async (req, res) => {
  try {
    const totalVenues = await Venue.countDocuments();
    const totalSlots = await Slot.countDocuments();
    const vacantSlots = await Slot.countDocuments({ status: 'vacant' });
    const occupiedSlots = await Slot.countDocuments({ status: 'occupied' });
    const reservedSlots = await Slot.countDocuments({ status: 'reserved' });
    const maintenanceSlots = await Slot.countDocuments({ status: 'maintenance' });

    const totalUsers = await User.countDocuments();
    const activeBookings = await Booking.countDocuments({ status: 'active' });
    const upcomingBookings = await Booking.countDocuments({ status: 'booked' });
    const completedBookings = await Booking.countDocuments({ status: 'completed' });

    // Calculate total revenue, advance payments, and overtime collections
    const revenueAggregation = await Booking.aggregate([
      { $match: { paymentStatus: { $in: ['paid', 'settled'] } } },
      { $group: { _id: null, totalRevenue: { $sum: '$finalAmount' } } }
    ]);
    const totalRevenue = revenueAggregation[0]?.totalRevenue || 0;

    const advanceAggregation = await Booking.aggregate([
      { $match: { paymentStatus: { $in: ['paid', 'settled'] } } },
      { $group: { _id: null, totalAdvance: { $sum: '$totalAmount' } } }
    ]);
    const totalAdvance = advanceAggregation[0]?.totalAdvance || 0;

    const overtimeAggregation = await Booking.aggregate([
      { $match: { paymentStatus: { $in: ['paid', 'settled'] }, overtimeFee: { $gt: 0 } } },
      { $group: { _id: null, totalOvertime: { $sum: '$overtimeFee' } } }
    ]);
    const totalOvertime = overtimeAggregation[0]?.totalOvertime || 0;

    const totalCompletedReceipts = await Receipt.countDocuments();
    const pendingCashCount = await Booking.countDocuments({
      status: 'active',
      paymentMethod: 'CASH',
      paymentStatus: 'pending'
    });

    // Active vehicles currently inside parking with live calculated timer & bill
    const activeVehicles = await Booking.find({ status: 'active' })
      .populate('venueId', 'name category')
      .populate('slotId', 'slotNumber floor section');

    const now = new Date();
    let totalPendingOvertime = 0;
    let pendingCount = 0;

    const enrichedActive = activeVehicles.map(b => {
      const checkIn = new Date(b.checkInTime || b.startTime);
      const minutesParked = Math.max(1, Math.round((now.getTime() - checkIn.getTime()) / 60000));
      const hoursDecimal = Math.max(0.5, Math.ceil(minutesParked / 6) / 10);
      const liveEstimatedCost = Math.round(hoursDecimal * (b.ratePerHour || 40));

      const calc = calculateExitCharges(b, now);
      if (calc.amountDue > 0) {
        totalPendingOvertime += calc.amountDue;
        pendingCount += 1;
      }

      return {
        ...b.toObject(),
        minutesParked,
        liveEstimatedCost,
        pendingOvertimeFee: calc.overtimeFee,
        amountDue: calc.amountDue,
        isOvertime: calc.isOvertime
      };
    });

    res.json({
      success: true,
      stats: {
        totalVenues,
        totalSlots,
        vacantSlots,
        occupiedSlots,
        reservedSlots,
        maintenanceSlots,
        occupancyRate: totalSlots > 0 ? Math.round(((occupiedSlots + reservedSlots) / totalSlots) * 100) : 0,
        totalUsers,
        activeBookings,
        upcomingBookings,
        completedBookings,
        totalRevenue,
        totalAdvancePayments: totalAdvance,
        totalOvertimeCollections: totalOvertime,
        totalPendingPayments: totalPendingOvertime,
        pendingVehiclesCount: pendingCount,
        pendingCashCount,
        totalCompletedReceipts
      },
      activeVehicles: enrichedActive
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Update venue pricing rates dynamically
router.patch('/venues/:id/rates', async (req, res) => {
  try {
    const { car, bike, ev, handicap } = req.body;
    const venue = await Venue.findById(req.params.id);
    if (!venue) return res.status(404).json({ success: false, message: 'Venue not found' });

    if (car !== undefined) venue.ratesPerHour.car = Number(car);
    if (bike !== undefined) venue.ratesPerHour.bike = Number(bike);
    if (ev !== undefined) venue.ratesPerHour.ev = Number(ev);
    if (handicap !== undefined) venue.ratesPerHour.handicap = Number(handicap);

    await venue.save();
    res.json({ success: true, message: 'Parking tariffs updated successfully', venue });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get registered users (Excludes passwords, hashes, and secrets)
router.get('/users', async (req, res) => {
  try {
    const users = await User.find({})
      .select('-password -__v')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      count: users.length,
      users
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});


// Create a new GPS-authorized gate
router.post('/gates', async (req, res) => {
  try {
    const {
      venueId,
      name,
      type,
      latitude,
      longitude,
      radiusMeters
    } = req.body;

    if (!venueId || !name || !type ||
        latitude === undefined || longitude === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Venue, gate name, gate type, latitude and longitude are required'
      });
    }

    if (!['entry', 'exit'].includes(type)) {
      return res.status(400).json({
        success: false,
        message: 'Gate type must be entry or exit'
      });
    }

    const lat = Number(latitude);
    const lng = Number(longitude);
    const radius = radiusMeters === undefined ? 100 : Number(radiusMeters);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
        !Number.isFinite(lng) || lng < -180 || lng > 180 ||
        !Number.isFinite(radius) || radius < 10 || radius > 1000) {
      return res.status(400).json({
        success: false,
        message: 'Invalid GPS coordinates or radius'
      });
    }

    const venue = await Venue.findById(venueId);

    if (!venue) {
      return res.status(404).json({
        success: false,
        message: 'Venue not found'
      });
    }

    let gateId;
    let existingGate;

    do {
      gateId = `GATE-${randomBytes(4).toString('hex').toUpperCase()}`;
      existingGate = await Gate.findOne({ gateId });
    } while (existingGate);

    const gateSecret = randomBytes(32).toString('base64url');
    const credentialHash = await bcrypt.hash(gateSecret, 12);

    const gate = await Gate.create({
      gateId,
      venueId,
      name: name.trim(),
      type,
      latitude: lat,
      longitude: lng,
      radiusMeters: radius,
      credentialHash
    });

    res.status(201).json({
      success: true,
      message: 'Gate created successfully. Save the secret now; it will not be shown again.',
      gate: {
        id: gate._id,
        gateId: gate.gateId,
        venueId: gate.venueId,
        name: gate.name,
        type: gate.type,
        latitude: gate.latitude,
        longitude: gate.longitude,
        radiusMeters: gate.radiusMeters,
        isActive: gate.isActive
      },
      gateSecret
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// List registered gates (never expose gate credentials)
router.get('/gates', async (req, res) => {
  try {
    const gates = await Gate.find({})
      .select('-credentialHash -__v')
      .populate('venueId', 'name address city')
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      count: gates.length,
      gates
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// Update gate details (credentials and venue association remain unchanged)
router.put('/gates/:id', async (req, res) => {
  try {
    const { name, type, latitude, longitude, radiusMeters } = req.body;

    const gate = await Gate.findById(req.params.id);

    if (!gate) {
      return res.status(404).json({
        success: false,
        message: 'Gate not found'
      });
    }

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Gate name cannot be empty'
        });
      }
      gate.name = name.trim();
    }

    if (type !== undefined) {
      if (!['entry', 'exit'].includes(type)) {
        return res.status(400).json({
          success: false,
          message: 'Gate type must be entry or exit'
        });
      }
      gate.type = type;
    }

    const lat = latitude === undefined ? gate.latitude : Number(latitude);
    const lng = longitude === undefined ? gate.longitude : Number(longitude);
    const radius = radiusMeters === undefined
      ? gate.radiusMeters
      : Number(radiusMeters);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
        !Number.isFinite(lng) || lng < -180 || lng > 180 ||
        !Number.isFinite(radius) || radius < 10 || radius > 1000) {
      return res.status(400).json({
        success: false,
        message: 'Invalid GPS coordinates or radius'
      });
    }

    gate.latitude = lat;
    gate.longitude = lng;
    gate.radiusMeters = radius;

    await gate.save();

    res.json({
      success: true,
      message: 'Gate updated successfully',
      gate: {
        id: gate._id,
        gateId: gate.gateId,
        venueId: gate.venueId,
        name: gate.name,
        type: gate.type,
        latitude: gate.latitude,
        longitude: gate.longitude,
        radiusMeters: gate.radiusMeters,
        isActive: gate.isActive
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// Enable or disable a gate
router.patch('/gates/:id/status', async (req, res) => {
  try {
    const { isActive } = req.body;

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'isActive must be true or false'
      });
    }

    const gate = await Gate.findById(req.params.id);

    if (!gate) {
      return res.status(404).json({
        success: false,
        message: 'Gate not found'
      });
    }

    gate.isActive = isActive;
    await gate.save();

    res.json({
      success: true,
      message: `Gate ${isActive ? 'enabled' : 'disabled'} successfully`,
      gate: {
        id: gate._id,
        gateId: gate.gateId,
        name: gate.name,
        isActive: gate.isActive
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// Reset a gate's permanent credential
router.post('/gates/:id/reset-credential', async (req, res) => {
  try {
    const gate = await Gate.findById(req.params.id);

    if (!gate) {
      return res.status(404).json({
        success: false,
        message: 'Gate not found'
      });
    }

    const gateSecret = randomBytes(32).toString('base64url');
    gate.credentialHash = await bcrypt.hash(gateSecret, 12);

    await gate.save();

    res.json({
      success: true,
      message: 'Gate credential reset successfully. Save the new secret now; it will not be shown again.',
      gateId: gate.gateId,
      gateSecret
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});
export default router;
