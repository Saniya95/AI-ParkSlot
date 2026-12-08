import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Gate from '../models/Gate.js';
import GateChallenge from '../models/GateChallenge.js';
import Booking from '../models/Booking.js';
import Slot from '../models/Slot.js';
import Venue from '../models/Venue.js';
import Receipt from '../models/Receipt.js';
import { generateReceiptQrCode } from '../services/qrService.js';
import { requireAuth, requireGate, getGateJwtSecret } from '../middleware/authMiddleware.js';

const router = express.Router();

/**
 * Helper: Strictly validates whether the server is operating in a local demo/test environment.
 * NEVER allows simulation if connected to remote Atlas or if simulation flag is false.
 */
export const isLocalDemoEnvironment = (mockEnv = null) => {
  const host = mockEnv?.host !== undefined ? mockEnv.host : (mongoose.connection.host || '');
  const dbName = mockEnv?.dbName !== undefined ? mockEnv.dbName : (mongoose.connection.name || '');
  const mongoUri = mockEnv?.MONGO_URI !== undefined ? mockEnv.MONGO_URI : (process.env.MONGO_URI || '');
  const testMongoUri = mockEnv?.TEST_MONGO_URI !== undefined ? mockEnv.TEST_MONGO_URI : (process.env.TEST_MONGO_URI || '');

  const isAtlas =
    mongoUri.includes('mongodb.net') ||
    mongoUri.startsWith('mongodb+srv://') ||
    host.includes('mongodb.net');

  if (isAtlas) return false;

  const isLocalHost =
    host === '127.0.0.1' ||
    host === 'localhost' ||
    mongoUri.includes('127.0.0.1') ||
    mongoUri.includes('localhost') ||
    testMongoUri.includes('127.0.0.1') ||
    testMongoUri.includes('localhost');

  const demoEnabled = mockEnv?.DEMO_GPS_SIMULATOR_ENABLED !== undefined 
    ? mockEnv.DEMO_GPS_SIMULATOR_ENABLED === 'true' 
    : (process.env.DEMO_GPS_SIMULATOR_ENABLED === 'true');

  const testMode = mockEnv?.GPS_GATE_TEST_MODE !== undefined 
    ? mockEnv.GPS_GATE_TEST_MODE === 'true' 
    : (process.env.GPS_GATE_TEST_MODE === 'true');

  const inMem = mockEnv?.USE_IN_MEMORY_DB !== undefined 
    ? mockEnv.USE_IN_MEMORY_DB === 'true' 
    : (process.env.USE_IN_MEMORY_DB === 'true');

  const isTestOrDemoFlag = demoEnabled || testMode || inMem || dbName.includes('test');

  return Boolean(isLocalHost && isTestOrDemoFlag);
};

/**
 * GET /api/gate/venue-gates/:venueId
 * Returns registered active entry and exit gates for a venue for demo GPS simulation.
 * Strict Security Guard: Only available in local demo environment for authenticated users.
 */
router.get('/venue-gates/:venueId', requireAuth, async (req, res) => {
  try {
    if (!isLocalDemoEnvironment()) {
      return res.status(403).json({
        success: false,
        message: 'GPS Simulator is disabled in production environments.'
      });
    }

    const { venueId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(venueId)) {
      return res.status(400).json({ success: false, message: 'Invalid venue identifier.' });
    }

    const gates = await Gate.find({ venueId, isActive: true })
      .select('gateId name type latitude longitude radiusMeters')
      .sort({ type: 1, name: 1 });

    return res.json({
      success: true,
      demoMode: true,
      gates
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});
// 5 failed attempts per 15-minute rolling window per IP / Gate ID
// ==============================================================================
const loginFailureMap = new Map();
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILED_ATTEMPTS = 5;

export const resetGateLoginRateLimiter = () => {
  loginFailureMap.clear();
};

// Periodic garbage collection of expired lockout records
setInterval(() => {
  const now = Date.now();
  for (const [key, record] of loginFailureMap.entries()) {
    if (now > record.resetAt) {
      loginFailureMap.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

const gateLoginRateLimiter = (req, res, next) => {
  const ip = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  const gateId = (req.body?.gateId || '').trim().toUpperCase();
  const key = `${ip}:${gateId || 'anonymous'}`;
  const now = Date.now();

  const record = loginFailureMap.get(key);
  if (record && record.failedAttempts >= MAX_FAILED_ATTEMPTS) {
    if (now < record.resetAt) {
      const retryAfterSeconds = Math.ceil((record.resetAt - now) / 1000);
      res.setHeader('Retry-After', retryAfterSeconds);
      return res.status(429).json({
        success: false,
        message: 'Too many failed login attempts. Terminal access is temporarily locked for 15 minutes.',
        retryAfterSeconds
      });
    } else {
      loginFailureMap.delete(key);
    }
  }

  req.rateLimitKey = key;
  next();
};

const recordLoginFailure = (key) => {
  if (!key) return;
  const now = Date.now();
  const record = loginFailureMap.get(key);
  if (record) {
    record.failedAttempts += 1;
    if (record.failedAttempts >= MAX_FAILED_ATTEMPTS) {
      record.resetAt = now + RATE_LIMIT_WINDOW_MS;
    }
  } else {
    loginFailureMap.set(key, {
      failedAttempts: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS
    });
  }
};

const recordLoginSuccess = (key) => {
  if (key) loginFailureMap.delete(key);
};

/**
 * Haversine formula to compute great-circle distance between two GPS coordinates in meters.
 */
export const calculateHaversineDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

// ==============================================================================
// 1. GATE KIOSK AUTHENTICATION
// ==============================================================================

/**
 * POST /api/gate/login
 * Authenticates physical gate terminal using unique Gate ID & secret.
 * Issues short-lived Gate JWT (kept in kiosk frontend memory).
 * Protected by 5-attempt / 15-minute rate limiter.
 */
router.post('/login', gateLoginRateLimiter, async (req, res) => {
  try {
    const { gateId, secret, gateSecret } = req.body;
    const submittedSecret = secret || gateSecret;

    if (!gateId || !submittedSecret) {
      return res.status(400).json({
        success: false,
        message: 'Gate ID and secret are required for terminal authentication.'
      });
    }

    const gate = await Gate.findOne({ gateId: gateId.trim().toUpperCase() }).select('+credentialHash');

    if (!gate) {
      recordLoginFailure(req.rateLimitKey);
      return res.status(401).json({
        success: false,
        message: 'Invalid Gate ID or gate terminal credentials.'
      });
    }

    if (!gate.isActive) {
      recordLoginFailure(req.rateLimitKey);
      return res.status(403).json({
        success: false,
        message: 'This gate terminal is marked inactive by the facility administrator.'
      });
    }

    const isMatch = await bcrypt.compare(submittedSecret, gate.credentialHash);
    if (!isMatch) {
      recordLoginFailure(req.rateLimitKey);
      return res.status(401).json({
        success: false,
        message: 'Invalid Gate ID or gate terminal credentials.'
      });
    }

    // Success - clear any failed attempts for this terminal
    recordLoginSuccess(req.rateLimitKey);

    // Generate dedicated short-lived Gate JWT
    const token = jwt.sign(
      {
        gateDbId: gate._id,
        gateId: gate.gateId,
        venueId: gate.venueId,
        type: gate.type,
        tokenType: 'gate_token'
      },
      getGateJwtSecret(),
      { expiresIn: '1h' }
    );

    res.json({
      success: true,
      message: `Gate Terminal ${gate.gateId} (${gate.name}) authenticated successfully.`,
      token,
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
    console.error('Gate login error:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error during gate authentication.' });
  }
});

/**
 * GET /api/gate/me
 * Returns profile of currently authenticated gate.
 */
router.get('/me', requireGate, async (req, res) => {
  res.json({
    success: true,
    gate: {
      id: req.gate._id,
      gateId: req.gate.gateId,
      venueId: req.gate.venueId,
      name: req.gate.name,
      type: req.gate.type,
      latitude: req.gate.latitude,
      longitude: req.gate.longitude,
      radiusMeters: req.gate.radiusMeters,
      isActive: req.gate.isActive
    }
  });
});

// ==============================================================================
// 2. TEMPORARY SINGLE-USE GATE CHALLENGE NONCES
// ==============================================================================

/**
 * POST /api/gate/challenge
 * Generates a short-lived (~90s), single-use challenge for this gate.
 * Only the SHA-256 hash is saved in MongoDB. The plain nonce is returned ONLY to the kiosk.
 */
router.post('/challenge', requireGate, async (req, res) => {
  try {
    const expirySeconds = Number(process.env.CHALLENGE_EXPIRY_SECONDS) || 90;
    const nonce = crypto.randomBytes(24).toString('base64url');
    const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex');
    const expiresAt = new Date(Date.now() + expirySeconds * 1000);

    const challenge = await GateChallenge.create({
      gateId: req.gate._id,
      venueId: req.gate.venueId,
      type: req.gate.type,
      nonceHash,
      expiresAt
    });

    res.status(201).json({
      success: true,
      challenge: {
        id: challenge._id,
        nonce, // Plain nonce sent only to authenticated kiosk
        gateId: req.gate.gateId,
        gateName: req.gate.name,
        type: req.gate.type,
        venueId: req.gate.venueId,
        expiresAt,
        expiresInSeconds: expirySeconds
      }
    });
  } catch (error) {
    console.error('Challenge generation error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * GET /api/gate/challenge/:id/status
 * Polled by the kiosk while displaying the dynamic QR to detect customer authorization.
 */
router.get('/challenge/:id/status', requireGate, async (req, res) => {
  try {
    const challenge = await GateChallenge.findOne({
      _id: req.params.id,
      gateId: req.gate._id
    }).populate({
      path: 'consumedByBookingId',
      select: 'bookingCode vehicleNumber userName slotNumber status checkInTime checkOutTime'
    });

    if (!challenge) {
      return res.status(404).json({ success: false, message: 'Challenge record not found.' });
    }

    const now = new Date();
    const isExpired = now > new Date(challenge.expiresAt);

    res.json({
      success: true,
      id: challenge._id,
      isConsumed: challenge.isConsumed,
      consumedAt: challenge.consumedAt,
      isExpired,
      booking: challenge.consumedByBookingId || null
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==============================================================================
// 3. CUSTOMER GPS-BASED ENTRY & EXIT AUTHORIZATION
// ==============================================================================

/**
 * Common authorization handler for customer GPS validation and check-in / check-out.
 * Fully encapsulated within an atomic Mongoose database transaction.
 */
const handleCustomerAuthorization = async (req, res, expectedAction = null) => {
  const { bookingId, bookingCode, nonce, latitude, longitude, accuracy } = req.body;

  // Direct Customer GPS Smart Entry (without requiring Kiosk Nonce)
  if (!nonce && (expectedAction === 'entry' || req.path === '/customer-gps-entry')) {
    return handleDirectCustomerGpsEntry(req, res);
  }

  // Direct Customer GPS Smart Exit (without requiring Kiosk Nonce)
  if (!nonce && (expectedAction === 'exit' || req.path === '/customer-gps-exit')) {
    return handleDirectCustomerGpsExit(req, res);
  }

  if (!nonce || (!bookingId && !bookingCode)) {
    return res.status(400).json({
      success: false,
      message: 'Gate challenge nonce and booking identifier are required.'
    });
  }

  // 1. Validate coordinates
  const lat = Number(latitude);
  const lng = Number(longitude);
  const acc = Number(accuracy);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return res.status(400).json({
      success: false,
      message: 'Invalid GPS coordinates provided. Please enable device location.'
    });
  }

  // 2. Validate GPS accuracy threshold
  const maxAccuracy = Number(process.env.MAX_GPS_ACCURACY_METERS) || 150;
  if (!Number.isFinite(acc) || acc <= 0 || acc > maxAccuracy) {
    return res.status(400).json({
      success: false,
      message: `GPS signal accuracy too low (±${Math.round(acc || 0)}m). Allowed accuracy threshold is ±${maxAccuracy}m. Please ensure GPS/high-accuracy is enabled and retry.`,
      details: {
        accuracyMeters: Math.round(acc || 0),
        requiredAccuracyMeters: maxAccuracy
      }
    });
  }

  const nonceHash = crypto.createHash('sha256').update(String(nonce).trim()).digest('hex');

  // 3. Start atomic Mongoose multi-document session & transaction
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const now = new Date();
    const IN_FLIGHT_GRACE_MS = 5000; // 5-second in-flight network transit grace window

    // Lookup challenge within transaction
    const challenge = await GateChallenge.findOne({ nonceHash }).session(session);

    if (!challenge) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(404).json({
        success: false,
        message: 'Invalid or unknown gate challenge. Please scan the current dynamic QR code on the kiosk.'
      });
    }

    if (challenge.isConsumed) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: 'This gate challenge has already been consumed. Please scan the refreshed QR code.'
      });
    }

    // Expiry check with 5-second in-flight grace window
    const challengeExpiryTime = new Date(challenge.expiresAt).getTime();
    if (now.getTime() > challengeExpiryTime + IN_FLIGHT_GRACE_MS) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: 'Gate challenge has expired. Kiosk refreshes challenges automatically every 90 seconds. Please scan the new code.'
      });
    }

    // Verify gate exists and is active within transaction
    const gate = await Gate.findById(challenge.gateId).session(session);
    if (!gate) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(404).json({
        success: false,
        message: 'The gate terminal associated with this challenge could not be found.'
      });
    }

    if (!gate.isActive) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(403).json({
        success: false,
        message: 'This gate barrier is currently disabled by facility operations.'
      });
    }

    // Verify gate type matches expected action if specified
    if (expectedAction && gate.type !== expectedAction) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: `Gate type mismatch: This terminal is configured for '${gate.type.toUpperCase()}', not '${expectedAction.toUpperCase()}'.`
      });
    }

    // Verify Haversine Geofence Distance
    const distanceMeters = calculateHaversineDistance(lat, lng, gate.latitude, gate.longitude);
    const allowedRadius = gate.radiusMeters || 100;

    if (distanceMeters > allowedRadius) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(403).json({
        success: false,
        message: `Geofence authorization failed: You are approximately ${Math.round(distanceMeters)}m away from gate barrier '${gate.name}'. Allowed proximity is within ${allowedRadius}m.`,
        details: {
          distanceMeters: Math.round(distanceMeters),
          allowedRadiusMeters: allowedRadius,
          accuracyMeters: Math.round(acc),
          requiredAccuracyMeters: maxAccuracy,
          gateName: gate.name
        }
      });
    }

    // Find and validate booking within transaction
    const bookingQuery = {};
    if (bookingId) bookingQuery._id = bookingId;
    else if (bookingCode) bookingQuery.bookingCode = bookingCode.trim();

    const booking = await Booking.findOne(bookingQuery).populate('venueId').session(session);
    if (!booking) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(404).json({
        success: false,
        message: 'Parking reservation record not found.'
      });
    }

    // Verify ownership (Admin can override for testing, regular users can only authorize their own bookings)
    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      await session.abortTransaction();
      await session.endSession();
      return res.status(403).json({
        success: false,
        message: 'Access denied: You do not own this parking reservation.'
      });
    }

    // Verify venue matching
    const bookingVenueId = booking.venueId?._id || booking.venueId;
    if (String(bookingVenueId) !== String(gate.venueId)) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: 'Venue mismatch: This booking is reserved for another facility.'
      });
    }

    // Gate type-specific status checks
    if (gate.type === 'entry') {
      if (booking.status === 'active') {
        await session.abortTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: `Vehicle ${booking.vehicleNumber} is already checked in to Slot ${booking.slotNumber}.`
        });
      }

      const graceMs = (booking.gracePeriodMinutes || 30) * 60000;
      if (booking.status === 'booked' && now.getTime() > new Date(booking.endTime).getTime() + graceMs) {
        booking.status = 'expired';
        await booking.save({ session });
        await session.commitTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: `Reservation Expired: Your booked slot window ended at ${new Date(booking.endTime).toLocaleTimeString()}. Please create a new reservation.`
        });
      }

      if (booking.status !== 'booked') {
        await session.abortTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: `Cannot check in reservation with status '${booking.status}'.`
        });
      }
    } else if (gate.type === 'exit') {
      if (booking.status !== 'active') {
        await session.abortTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: `No active check-in found for this booking (current status: '${booking.status}'). Cannot authorize exit.`
        });
      }

      const checkIn = new Date(booking.checkInTime || booking.startTime);
      const durationMs = Math.max(0, now.getTime() - checkIn.getTime());
      const durationMinutes = Math.max(1, Math.round(durationMs / 60000));
      const estimatedMinutes = (Number(booking.estimatedHours) || 2) * 60;
      const graceMinutes = booking.gracePeriodMinutes !== undefined ? Number(booking.gracePeriodMinutes) : 30;
      const allowedMinutes = estimatedMinutes + graceMinutes;

      let preCalculatedOvertime = 0;
      if (durationMinutes > allowedMinutes) {
        const extraMinutes = durationMinutes - estimatedMinutes;
        const extraHours = Math.ceil(extraMinutes / 60);
        preCalculatedOvertime = extraHours * (Number(booking.ratePerHour) || 40);
      }

      // CRITICAL SECURITY FIX: GPS exit must never bypass payment verification!
      if (preCalculatedOvertime > 0 && booking.paymentStatus !== 'settled') {
        await session.abortTransaction();
        await session.endSession();

        // Persist outstanding dues on the booking outside the aborted transaction
        const updatedDues = await Booking.findByIdAndUpdate(
          booking._id,
          {
            $set: {
              overtimeFee: preCalculatedOvertime,
              finalAmount: (Number(booking.totalAmount) || 0) + preCalculatedOvertime,
              paymentStatus: 'pending'
            }
          },
          { new: true }
        );

        return res.status(402).json({
          success: false,
          message: `GPS EXIT BLOCKED: Outstanding overtime balance of ₹${preCalculatedOvertime} must be settled before exit barrier clearance.`,
          overtimeFee: preCalculatedOvertime,
          finalAmount: updatedDues ? updatedDues.finalAmount : (Number(booking.totalAmount) || 0) + preCalculatedOvertime,
          paymentStatus: 'pending'
        });
      }
    }

    // Atomically consume the challenge within the transaction
    const consumedChallenge = await GateChallenge.findOneAndUpdate(
      {
        _id: challenge._id,
        isConsumed: false,
        expiresAt: { $gte: new Date(now.getTime() - IN_FLIGHT_GRACE_MS) }
      },
      {
        $set: {
          isConsumed: true,
          consumedAt: now,
          consumedByBookingId: booking._id
        }
      },
      { new: true, session }
    );

    if (!consumedChallenge) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: 'Challenge could not be consumed: it was already used or expired concurrently.'
      });
    }

    // Execute State Transitions atomically within transaction
    let slot = null;

    if (gate.type === 'entry') {
      booking.status = 'active';
      booking.checkInTime = now;
      booking.checkedInBy = `GPS Gate: ${gate.name} (${gate.gateId})`;
      await booking.save({ session });

      slot = await Slot.findById(booking.slotId?._id || booking.slotId).session(session);
      if (slot) {
        slot.status = 'occupied';
        slot.currentBookingId = booking._id;
        slot.activeVehicleNumber = booking.vehicleNumber;
        slot.lastUpdated = now;
        await slot.save({ session });
      }

      await session.commitTransaction();
      await session.endSession();

      return res.status(200).json({
        success: true,
        action: 'entry',
        message: `GPS ENTRY AUTHORIZED: Barrier Open! Welcome ${booking.userName}. Proceed to Slot ${booking.slotNumber}.`,
        gate: {
          gateId: gate.gateId,
          name: gate.name,
          type: gate.type
        },
        verification: {
          distanceMeters: Math.round(distanceMeters),
          allowedRadiusMeters: allowedRadius,
          accuracyMeters: Math.round(acc),
          requiredAccuracyMeters: maxAccuracy,
          gateName: gate.name
        },
        booking,
        slot
      });
    } else {
      // Exit state transition
      booking.status = 'completed';
      booking.checkOutTime = now;
      booking.checkedOutBy = `GPS Gate: ${gate.name} (${gate.gateId})`;

      const checkIn = new Date(booking.checkInTime || booking.startTime);
      const durationMs = Math.max(0, now.getTime() - checkIn.getTime());
      const durationHours = Math.max(0.5, Math.ceil(durationMs / (1000 * 60 * 60) * 10) / 10);
      booking.actualHours = durationHours;

      const durationMinutes = Math.max(1, Math.round(durationMs / 60000));
      const estimatedMinutes = (Number(booking.estimatedHours) || 2) * 60;
      const graceMinutes = booking.gracePeriodMinutes !== undefined ? Number(booking.gracePeriodMinutes) : 30;
      const allowedMinutes = estimatedMinutes + graceMinutes;

      let overtimeFee = 0;
      if (durationMinutes > allowedMinutes) {
        const extraMinutes = durationMinutes - estimatedMinutes;
        const extraHours = Math.ceil(extraMinutes / 60);
        overtimeFee = extraHours * (Number(booking.ratePerHour) || 40);
      }
      booking.overtimeFee = overtimeFee;
      booking.finalAmount = (Number(booking.totalAmount) || 0) + overtimeFee;

      // CRITICAL SECURITY FIX: Never mark paymentStatus = 'settled' if overtime was unpaid
      if (overtimeFee === 0) {
        booking.paymentStatus = 'settled';
      }
      await booking.save({ session });

      // Mark any existing PAID digital receipt as used
      await Receipt.updateMany(
        { bookingId: booking._id, status: 'valid', paymentStatus: { $in: ['paid', 'settled'] } },
        {
          $set: {
            status: 'used',
            exitCleared: true,
            exitClearedAt: now,
            checkOutTime: now,
            verifiedBy: `GPS Gate: ${gate.name} (${gate.gateId})`,
            verifiedAt: now
          }
        },
        { session }
      );

      slot = await Slot.findById(booking.slotId?._id || booking.slotId).session(session);
      if (slot) {
        const upcomingBooking = await Booking.findOne({
          slotId: slot._id,
          status: 'booked',
          startTime: { $gte: new Date(now.getTime() - 30 * 60000) }
        }).sort({ startTime: 1 }).session(session);

        if (upcomingBooking) {
          slot.status = 'reserved';
          slot.currentBookingId = upcomingBooking._id;
          slot.activeVehicleNumber = upcomingBooking.vehicleNumber;
          slot.lastUpdated = now;
          await slot.save({ session });
        } else {
          slot.status = 'vacant';
          slot.currentBookingId = null;
          slot.activeVehicleNumber = '';
          slot.lastUpdated = now;
          await slot.save({ session });
        }
      }

      await session.commitTransaction();
      await session.endSession();

      return res.status(200).json({
        success: true,
        action: 'exit',
        message: `GPS EXIT AUTHORIZED: Barrier Open! Thank you for parking with us, ${booking.userName}. Have a safe journey!`,
        gate: {
          gateId: gate.gateId,
          name: gate.name,
          type: gate.type
        },
        verification: {
          distanceMeters: Math.round(distanceMeters),
          allowedRadiusMeters: allowedRadius,
          accuracyMeters: Math.round(acc),
          requiredAccuracyMeters: maxAccuracy,
          gateName: gate.name
        },
        settlement: {
          actualHours: booking.actualHours,
          overtimeFee: booking.overtimeFee,
          finalAmount: booking.finalAmount,
          paymentStatus: booking.paymentStatus
        },
        booking,
        slot
      });
    }
  } catch (error) {
    if (session && session.inTransaction()) {
      await session.abortTransaction();
    }
    if (session) {
      await session.endSession();
    }
    console.error('Customer gate authorization error:', error.message);

    // Handle MongoDB transaction write conflicts caused by concurrent requests attempting to consume the same document
    if (error.message?.includes('Write conflict') || (error.hasErrorLabel && error.hasErrorLabel('TransientTransactionError')) || error.code === 112) {
      return res.status(409).json({
        success: false,
        message: 'Concurrent authorization conflict: this gate challenge is already being processed.'
      });
    }

    res.status(500).json({ success: false, message: 'Internal server error during gate authorization.' });
  }
};

/**
 * Direct Customer GPS Smart Entry Handler
 * Primary customer workflow: Authenticated customer at venue uses device GPS
 * to authorize entry and open barrier without scanning a Gate Kiosk dynamic QR challenge or entering a nonce.
 */
const handleDirectCustomerGpsEntry = async (req, res) => {
  const { bookingId, bookingCode, latitude, longitude, accuracy } = req.body;

  if (!bookingId && !bookingCode) {
    return res.status(400).json({
      success: false,
      message: 'Booking identifier is required for GPS Smart Entry.'
    });
  }

  // 1. Validate coordinates
  const lat = Number(latitude);
  const lng = Number(longitude);
  const acc = Number(accuracy);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return res.status(400).json({
      success: false,
      message: 'Invalid GPS coordinates provided. Please enable device location.'
    });
  }

  // 2. Validate GPS accuracy threshold
  const maxAccuracy = Number(process.env.MAX_GPS_ACCURACY_METERS) || 150;
  if (!Number.isFinite(acc) || acc <= 0 || acc > maxAccuracy) {
    return res.status(400).json({
      success: false,
      message: `GPS signal accuracy too low (±${Math.round(acc || 0)}m). Allowed accuracy threshold is ±${maxAccuracy}m. Please ensure GPS/high-accuracy is enabled and retry.`,
      details: {
        accuracyMeters: Math.round(acc || 0),
        requiredAccuracyMeters: maxAccuracy
      }
    });
  }

  // 3. Start atomic Mongoose multi-document session & transaction
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const now = new Date();

    // Find and validate booking within transaction
    const bookingQuery = {};
    if (bookingId) bookingQuery._id = bookingId;
    else if (bookingCode) bookingQuery.bookingCode = bookingCode.trim();

    const booking = await Booking.findOne(bookingQuery).populate('venueId').session(session);
    if (!booking) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(404).json({
        success: false,
        message: 'Parking reservation record not found.'
      });
    }

    // Verify ownership (Admin can override, regular users can only authorize their own bookings)
    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      await session.abortTransaction();
      await session.endSession();
      return res.status(403).json({
        success: false,
        message: 'Access denied: You do not own this parking reservation.'
      });
    }

    // Check status
    if (booking.status === 'active') {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: `Vehicle ${booking.vehicleNumber} is already checked in to Slot ${booking.slotNumber}.`
      });
    }

    const graceMs = (booking.gracePeriodMinutes || 30) * 60000;
    if (booking.status === 'booked' && now.getTime() > new Date(booking.endTime).getTime() + graceMs) {
      booking.status = 'expired';
      await booking.save({ session });
      await session.commitTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: `Reservation Expired: Your booked slot window ended at ${new Date(booking.endTime).toLocaleTimeString()}. Please create a new reservation.`
      });
    }

    if (booking.status !== 'booked') {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: `Cannot check in reservation with status '${booking.status}'.`
      });
    }

    // 5. Geofence Check: Verify proximity to venue entry gate(s) or venue coordinates
    const isSimulated = Boolean(req.body.isSimulated);
    const simulatedGateId = req.body.simulatedGateId;

    if (isSimulated) {
      if (!isLocalDemoEnvironment()) {
        await session.abortTransaction();
        await session.endSession();
        return res.status(403).json({
          success: false,
          message: 'GPS Simulator is strictly forbidden in production / non-demo environments.'
        });
      }
    }

    const venueId = booking.venueId?._id || booking.venueId;
    const entryGates = await Gate.find({
      venueId: venueId,
      type: 'entry',
      isActive: true
    }).session(session);

    let verifiedGate = null;
    let closestDistance = Infinity;
    let allowedRadius = 100;

    if (isSimulated && simulatedGateId) {
      // Must match an actual registered active entry gate of this venue
      const matchedGate = entryGates.find(g => g.gateId === simulatedGateId.trim().toUpperCase());
      if (!matchedGate) {
        await session.abortTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: `Simulated gate '${simulatedGateId}' is not an active entry gate for this venue.`
        });
      }

      // Check simulated coordinates against the actual registered gate
      const distToGate = calculateHaversineDistance(lat, lng, matchedGate.latitude, matchedGate.longitude);
      if (distToGate > 15) {
        await session.abortTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: 'Simulated coordinates do not match the registered coordinates of the selected gate.'
        });
      }

      verifiedGate = matchedGate;
      closestDistance = distToGate;
      allowedRadius = matchedGate.radiusMeters || 100;
    } else if (entryGates && entryGates.length > 0) {
      // Find closest active entry gate
      for (const gate of entryGates) {
        const dist = calculateHaversineDistance(lat, lng, gate.latitude, gate.longitude);
        if (dist < closestDistance) {
          closestDistance = dist;
          verifiedGate = gate;
          allowedRadius = gate.radiusMeters || 100;
        }
      }
    } else {
      // Fallback to venue coordinates if configured, or all active gates for this venue
      const anyGates = await Gate.find({ venueId: venueId, isActive: true }).session(session);
      if (anyGates && anyGates.length > 0) {
        for (const gate of anyGates) {
          const dist = calculateHaversineDistance(lat, lng, gate.latitude, gate.longitude);
          if (dist < closestDistance) {
            closestDistance = dist;
            verifiedGate = gate;
            allowedRadius = gate.radiusMeters || 100;
          }
        }
      } else if (booking.venueId?.coordinates && Number.isFinite(booking.venueId.coordinates.lat)) {
        closestDistance = calculateHaversineDistance(
          lat,
          lng,
          booking.venueId.coordinates.lat,
          booking.venueId.coordinates.lng
        );
        allowedRadius = 100;
        verifiedGate = {
          gateId: 'MAIN-ENTRY',
          name: `${booking.venueId.name} Main Entrance`,
          type: 'entry'
        };
      }
    }

    if (closestDistance === Infinity) {
      // No gate or venue coordinates configured for geofence validation
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: 'No active entry gates configured for this parking facility. Please contact parking staff.'
      });
    }

    if (closestDistance > allowedRadius) {
      await session.abortTransaction();
      await session.endSession();
      const gateName = verifiedGate?.name || 'facility entry';
      return res.status(403).json({
        success: false,
        message: `Geofence authorization failed: You are approximately ${Math.round(closestDistance)}m away from ${gateName}. Allowed proximity is within ${allowedRadius}m.`,
        details: {
          distanceMeters: Math.round(closestDistance),
          allowedRadiusMeters: allowedRadius,
          accuracyMeters: Math.round(acc),
          requiredAccuracyMeters: maxAccuracy,
          gateName: verifiedGate?.name || 'facility entry'
        }
      });
    }

    // 5. Atomic state transitions: check in booking & mark slot occupied
    booking.status = 'active';
    booking.checkInTime = now;
    booking.checkedInBy = verifiedGate?.name 
      ? `GPS Smart Entry: ${verifiedGate.name} (${verifiedGate.gateId || 'ENTRY'})` 
      : 'Customer GPS Smart Entry';
    await booking.save({ session });

    let slot = await Slot.findById(booking.slotId?._id || booking.slotId).session(session);
    if (slot) {
      slot.status = 'occupied';
      slot.currentBookingId = booking._id;
      slot.activeVehicleNumber = booking.vehicleNumber;
      slot.lastUpdated = now;
      await slot.save({ session });
    }

    await session.commitTransaction();
    await session.endSession();

    return res.status(200).json({
      success: true,
      action: 'entry',
      message: `GPS ENTRY AUTHORIZED: Barrier Open! Welcome ${booking.userName}. Proceed to Slot ${booking.slotNumber}.`,
      gate: verifiedGate ? {
        gateId: verifiedGate.gateId || 'ENTRY',
        name: verifiedGate.name,
        type: 'entry'
      } : {
        gateId: 'ENTRY',
        name: 'Main Entrance',
        type: 'entry'
      },
      verification: {
        distanceMeters: Math.round(closestDistance),
        allowedRadiusMeters: allowedRadius,
        accuracyMeters: Math.round(acc),
        requiredAccuracyMeters: maxAccuracy,
        gateName: verifiedGate?.name || 'facility entry'
      },
      booking,
      slot
    });
  } catch (error) {
    if (session && session.inTransaction()) {
      await session.abortTransaction();
    }
    if (session) {
      await session.endSession();
    }
    console.error('Customer GPS Smart Entry error:', error.message);

    if (error.message?.includes('Write conflict') || (error.hasErrorLabel && error.hasErrorLabel('TransientTransactionError')) || error.code === 112) {
      return res.status(409).json({
        success: false,
        message: 'Concurrent authorization conflict: please retry your GPS entry authorization.'
      });
    }

    res.status(500).json({ success: false, message: 'Internal server error during GPS Smart Entry.' });
  }
};

/**
 * Direct Customer GPS Smart Exit Handler
 * Primary customer workflow: Authenticated customer at venue uses device GPS
 * to authorize exit without scanning a Gate Kiosk dynamic QR challenge or entering a nonce.
 * Preserves all security invariants:
 * - Ownership & active booking status
 * - GPS accuracy <= 150m
 * - Distance from active EXIT gate <= 100m
 * - Overtime calculation & unpaid fee blocking (HTTP 402)
 * - Atomic Mongoose multi-document transaction
 * - Updates booking, completes parking session, releases slot (or reserves for upcoming)
 * - Marks paid digital receipt as used & exit cleared
 */
const handleDirectCustomerGpsExit = async (req, res) => {
  const { bookingId, bookingCode, latitude, longitude, accuracy } = req.body;

  if (!bookingId && !bookingCode) {
    return res.status(400).json({
      success: false,
      message: 'Booking identifier is required for GPS Smart Exit.'
    });
  }

  // 1. Validate coordinates
  const lat = Number(latitude);
  const lng = Number(longitude);
  const acc = Number(accuracy);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return res.status(400).json({
      success: false,
      message: 'Invalid GPS coordinates provided. Please enable device location.'
    });
  }

  // 2. Validate GPS accuracy threshold
  const maxAccuracy = Number(process.env.MAX_GPS_ACCURACY_METERS) || 150;
  if (!Number.isFinite(acc) || acc <= 0 || acc > maxAccuracy) {
    return res.status(400).json({
      success: false,
      message: `GPS signal accuracy too low (±${Math.round(acc || 0)}m). Allowed accuracy threshold is ±${maxAccuracy}m. Please ensure GPS/high-accuracy is enabled and retry.`,
      details: {
        accuracyMeters: Math.round(acc || 0),
        requiredAccuracyMeters: maxAccuracy
      }
    });
  }

  // 3. Start atomic Mongoose multi-document session & transaction
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const now = new Date();

    // Find and validate booking within transaction
    const bookingQuery = {};
    if (bookingId) bookingQuery._id = bookingId;
    else if (bookingCode) bookingQuery.bookingCode = bookingCode.trim();

    const booking = await Booking.findOne(bookingQuery).populate('venueId').session(session);
    if (!booking) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(404).json({
        success: false,
        message: 'Parking reservation record not found.'
      });
    }

    // Verify ownership (Admin can override, regular users can only authorize their own bookings)
    if (String(booking.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      await session.abortTransaction();
      await session.endSession();
      return res.status(403).json({
        success: false,
        message: 'Access denied: You do not own this parking reservation.'
      });
    }

    // Check if reservation is already completed
    if (booking.status === 'completed') {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: 'This parking reservation has already been completed. Exit has already been authorized.'
      });
    }

    // Verify booking is active (vehicle must be checked in)
    if (booking.status !== 'active') {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: `No active check-in found for this booking (current status: '${booking.status}'). Cannot authorize exit.`
      });
    }

    // 4. Overtime Calculation & Payment Settlement Verification
    const checkIn = new Date(booking.checkInTime || booking.startTime);
    const durationMs = Math.max(0, now.getTime() - checkIn.getTime());
    const durationMinutes = Math.max(1, Math.round(durationMs / 60000));
    const estimatedMinutes = (Number(booking.estimatedHours) || 2) * 60;
    const graceMinutes = booking.gracePeriodMinutes !== undefined ? Number(booking.gracePeriodMinutes) : 30;
    const allowedMinutes = estimatedMinutes + graceMinutes;

    let preCalculatedOvertime = 0;
    if (durationMinutes > allowedMinutes) {
      const extraMinutes = durationMinutes - estimatedMinutes;
      const extraHours = Math.ceil(extraMinutes / 60);
      preCalculatedOvertime = extraHours * (Number(booking.ratePerHour) || 40);
    }

    // CRITICAL SECURITY FIX: Direct GPS exit must never bypass payment verification!
    if (preCalculatedOvertime > 0 && booking.paymentStatus !== 'settled') {
      await session.abortTransaction();
      await session.endSession();

      // Persist outstanding dues on the booking outside the aborted transaction
      const updatedDues = await Booking.findByIdAndUpdate(
        booking._id,
        {
          $set: {
            overtimeFee: preCalculatedOvertime,
            finalAmount: (Number(booking.totalAmount) || 0) + preCalculatedOvertime,
            paymentStatus: 'pending'
          }
        },
        { new: true }
      );

      return res.status(402).json({
        success: false,
        message: `GPS EXIT BLOCKED: Outstanding overtime balance of ₹${preCalculatedOvertime} must be settled before exit barrier clearance.`,
        overtimeFee: preCalculatedOvertime,
        finalAmount: updatedDues ? updatedDues.finalAmount : (Number(booking.totalAmount) || 0) + preCalculatedOvertime,
        paymentStatus: 'pending'
      });
    }

    // 5. Geofence Check: Verify proximity to venue EXIT gate(s) or venue coordinates
    const isSimulated = Boolean(req.body.isSimulated);
    const simulatedGateId = req.body.simulatedGateId;

    if (isSimulated) {
      if (!isLocalDemoEnvironment()) {
        await session.abortTransaction();
        await session.endSession();
        return res.status(403).json({
          success: false,
          message: 'GPS Simulator is strictly forbidden in production / non-demo environments.'
        });
      }
    }

    const venueId = booking.venueId?._id || booking.venueId;
    const exitGates = await Gate.find({
      venueId: venueId,
      type: 'exit',
      isActive: true
    }).session(session);

    let verifiedGate = null;
    let closestDistance = Infinity;
    let allowedRadius = 100;

    if (isSimulated && simulatedGateId) {
      // Must match an actual registered active exit gate of this venue
      const matchedGate = exitGates.find(g => g.gateId === simulatedGateId.trim().toUpperCase());
      if (!matchedGate) {
        await session.abortTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: `Simulated gate '${simulatedGateId}' is not an active exit gate for this venue.`
        });
      }

      // Check simulated coordinates against the actual registered gate
      const distToGate = calculateHaversineDistance(lat, lng, matchedGate.latitude, matchedGate.longitude);
      if (distToGate > 15) {
        await session.abortTransaction();
        await session.endSession();
        return res.status(400).json({
          success: false,
          message: 'Simulated coordinates do not match the registered coordinates of the selected gate.'
        });
      }

      verifiedGate = matchedGate;
      closestDistance = distToGate;
      allowedRadius = matchedGate.radiusMeters || 100;
    } else if (exitGates && exitGates.length > 0) {
      // Find closest active exit gate
      for (const gate of exitGates) {
        const dist = calculateHaversineDistance(lat, lng, gate.latitude, gate.longitude);
        if (dist < closestDistance) {
          closestDistance = dist;
          verifiedGate = gate;
          allowedRadius = gate.radiusMeters || 100;
        }
      }
    } else {
      // Fallback to any active gate for this venue or venue coordinates
      const anyGates = await Gate.find({ venueId: venueId, isActive: true }).session(session);
      if (anyGates && anyGates.length > 0) {
        for (const gate of anyGates) {
          const dist = calculateHaversineDistance(lat, lng, gate.latitude, gate.longitude);
          if (dist < closestDistance) {
            closestDistance = dist;
            verifiedGate = gate;
            allowedRadius = gate.radiusMeters || 100;
          }
        }
      } else if (booking.venueId?.coordinates && Number.isFinite(booking.venueId.coordinates.lat)) {
        closestDistance = calculateHaversineDistance(
          lat,
          lng,
          booking.venueId.coordinates.lat,
          booking.venueId.coordinates.lng
        );
        allowedRadius = 100;
        verifiedGate = {
          gateId: 'MAIN-EXIT',
          name: `${booking.venueId.name} Main Exit`,
          type: 'exit'
        };
      }
    }

    if (closestDistance === Infinity) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: 'No active exit gates configured for this parking facility. Please contact parking staff.'
      });
    }

    if (closestDistance > allowedRadius) {
      await session.abortTransaction();
      await session.endSession();
      const gateName = verifiedGate?.name || 'facility exit';
      return res.status(403).json({
        success: false,
        message: `Geofence authorization failed: You are approximately ${Math.round(closestDistance)}m away from ${gateName}. Allowed proximity is within ${allowedRadius}m.`,
        details: {
          distanceMeters: Math.round(closestDistance),
          allowedRadiusMeters: allowedRadius,
          accuracyMeters: Math.round(acc),
          requiredAccuracyMeters: maxAccuracy,
          gateName: verifiedGate?.name || 'facility exit'
        }
      });
    }

    // 6. Atomic state transitions: complete booking, update checkout time, release slot
    booking.status = 'completed';
    booking.checkOutTime = now;
    booking.checkedOutBy = verifiedGate?.name 
      ? `GPS Smart Exit: ${verifiedGate.name} (${verifiedGate.gateId || 'EXIT'})` 
      : 'Customer GPS Smart Exit';

    const durationHours = Math.max(0.5, Math.ceil(durationMs / (1000 * 60 * 60) * 10) / 10);
    booking.actualHours = durationHours;
    booking.overtimeFee = preCalculatedOvertime;
    booking.finalAmount = (Number(booking.totalAmount) || 0) + preCalculatedOvertime;

    if (preCalculatedOvertime === 0) {
      booking.paymentStatus = 'settled';
    }
    await booking.save({ session });

    // Ensure digital receipt exists and is marked used and exitCleared
    let existingReceipt = await Receipt.findOne({
      bookingId: booking._id,
      paymentStatus: { $in: ['paid', 'settled'] }
    }).session(session);

    const verifiedByStr = verifiedGate?.name ? `GPS Smart Exit: ${verifiedGate.name}` : 'Customer GPS Smart Exit';

    if (existingReceipt) {
      existingReceipt.status = 'used';
      existingReceipt.exitCleared = true;
      existingReceipt.exitClearedAt = now;
      existingReceipt.checkOutTime = now;
      existingReceipt.actualHours = booking.actualHours;
      existingReceipt.overtimeFee = booking.overtimeFee;
      existingReceipt.totalPaid = booking.finalAmount;
      existingReceipt.verifiedBy = verifiedByStr;
      existingReceipt.verifiedAt = now;
      await existingReceipt.save({ session });
    } else {
      // Auto-issue final completed receipt for direct GPS exit
      const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
      const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
      const receiptNumber = `REC-${dateStr}-${randomHex}`;
      const verificationToken = crypto.randomBytes(24).toString('hex');

      const { qrPayload, qrImage } = await generateReceiptQrCode({
        receiptNumber,
        verificationToken,
        bookingCode: booking.bookingCode,
        vehicleNumber: booking.vehicleNumber,
        totalPaid: booking.finalAmount,
        createdAt: now.toISOString()
      });

      existingReceipt = new Receipt({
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
        checkInTime: booking.checkInTime || checkIn,
        checkOutTime: now,
        reservedHours: Number(booking.estimatedHours) || 2,
        actualHours: booking.actualHours,
        ratePerHour: Number(booking.ratePerHour) || 40,
        gracePeriodMinutes: graceMinutes,
        advancePaid: Number(booking.totalAmount) || 0,
        overtimeFee: booking.overtimeFee,
        totalPaid: booking.finalAmount,
        paymentStatus: 'settled',
        paymentMethod: booking.paymentMethod || 'Prepaid',
        transactionRef: booking.bookingCode,
        verificationToken,
        qrPayload,
        qrImage,
        status: 'used',
        exitCleared: true,
        exitClearedAt: now,
        verifiedBy: verifiedByStr,
        verifiedAt: now,
        createdAt: now
      });

      await existingReceipt.save({ session });
    }

    // Release parking slot atomically (or mark reserved if an upcoming booking is scheduled within 30 min)
    let slot = await Slot.findById(booking.slotId?._id || booking.slotId).session(session);
    if (slot) {
      const upcomingBooking = await Booking.findOne({
        slotId: slot._id,
        status: 'booked',
        startTime: { $gte: new Date(now.getTime() - 30 * 60000) }
      }).sort({ startTime: 1 }).session(session);

      if (upcomingBooking) {
        slot.status = 'reserved';
        slot.currentBookingId = upcomingBooking._id;
        slot.activeVehicleNumber = upcomingBooking.vehicleNumber;
        slot.lastUpdated = now;
        await slot.save({ session });
      } else {
        slot.status = 'vacant';
        slot.currentBookingId = null;
        slot.activeVehicleNumber = '';
        slot.lastUpdated = now;
        await slot.save({ session });
      }
    }

    await session.commitTransaction();
    await session.endSession();

    return res.status(200).json({
      success: true,
      action: 'exit',
      message: `GPS EXIT AUTHORIZED: Barrier Open! Thank you for parking with us, ${booking.userName}. Have a safe journey!`,
      gate: verifiedGate ? {
        gateId: verifiedGate.gateId || 'EXIT',
        name: verifiedGate.name,
        type: 'exit'
      } : {
        gateId: 'EXIT',
        name: 'Main Exit',
        type: 'exit'
      },
      verification: {
        distanceMeters: Math.round(closestDistance),
        allowedRadiusMeters: allowedRadius,
        accuracyMeters: Math.round(acc),
        requiredAccuracyMeters: maxAccuracy,
        gateName: verifiedGate?.name || 'facility exit'
      },
      settlement: {
        actualHours: booking.actualHours,
        overtimeFee: booking.overtimeFee,
        finalAmount: booking.finalAmount,
        paymentStatus: booking.paymentStatus
      },
      receipt: existingReceipt,
      booking,
      slot
    });
  } catch (error) {
    if (session && session.inTransaction()) {
      await session.abortTransaction();
    }
    if (session) {
      await session.endSession();
    }
    console.error('Customer GPS Smart Exit error:', error.message);

    if (error.message?.includes('Write conflict') || (error.hasErrorLabel && error.hasErrorLabel('TransientTransactionError')) || error.code === 112) {
      return res.status(409).json({
        success: false,
        message: 'Concurrent authorization conflict: please retry your GPS exit authorization.'
      });
    }

    res.status(500).json({ success: false, message: 'Internal server error during GPS Smart Exit.' });
  }
};

/**
 * Customer endpoints
 */
router.post('/customer-gps-entry', requireAuth, handleDirectCustomerGpsEntry);
router.post('/customer-gps-exit', requireAuth, handleDirectCustomerGpsExit);
router.post('/authorize', requireAuth, (req, res) => handleCustomerAuthorization(req, res, null));
router.post('/authorize-entry', requireAuth, (req, res) => handleCustomerAuthorization(req, res, 'entry'));
router.post('/authorize-exit', requireAuth, (req, res) => handleCustomerAuthorization(req, res, 'exit'));

export default router;

