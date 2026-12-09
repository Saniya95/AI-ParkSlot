import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import Venue from '../models/Venue.js';
import Slot from '../models/Slot.js';
import Booking from '../models/Booking.js';
import User from '../models/User.js';
import Gate from '../models/Gate.js';
import GateChallenge from '../models/GateChallenge.js';
import Receipt from '../models/Receipt.js';
import { calculateExitCharges } from '../routes/receiptRoutes.js';
import { generateTestSignature } from '../services/paymentService.js';
import { getJwtSecret } from '../middleware/authMiddleware.js';

const BASE_URL = process.env.GPS_TEST_BASE_URL || 'http://localhost:5001/api';

async function runReceiptExitTests() {
  const testMongoUri = process.env.TEST_MONGO_URI;
  const appMongoUri = process.env.MONGO_URI;

  // 1. Mandatory TEST_MONGO_URI safety check
  if (!testMongoUri || !testMongoUri.trim()) {
    console.log('⚠️  [TEST_DB_SAFETY] TEST_MONGO_URI is not set. Skipping live DB tests to prevent production database mutations.');
    console.log('🔒  Configure TEST_MONGO_URI in test runner or run via "npm run test:gps:local".');
    process.exitCode = 0;
    return;
  }

  if (appMongoUri && testMongoUri.trim() === appMongoUri.trim() && !testMongoUri.includes('aiparkslot_test') && !testMongoUri.includes('aiparkingslot_test')) {
    console.error('❌ [TEST_DB_SAFETY] Refusing to run tests against primary MONGO_URI.');
    process.exitCode = 1;
    return;
  }

  const targetTestDb = (testMongoUri && testMongoUri.includes('aiparkslot_test')) ? 'aiparkslot_test' : 'aiparkingslot_test';

  console.log(`\n=============================================================`);
  console.log(`🧾 AI PARKSLOT HARDENED EXIT, PAYMENT & RECEIPT SECURITY TEST SUITE`);
  console.log(`=============================================================\n`);
  console.log(`🔒 Connecting to dedicated test database "${targetTestDb}"...\n`);

  await mongoose.connect(testMongoUri, { dbName: targetTestDb });

  let totalTests = 0;
  let passedTests = 0;
  let failedTests = 0;

  const assert = (condition, description) => {
    totalTests++;
    if (condition) {
      console.log(`  ✅ PASS [Test ${totalTests}]: ${description}`);
      passedTests++;
    } else {
      console.error(`  ❌ FAIL [Test ${totalTests}]: ${description}`);
      failedTests++;
    }
  };

  const cleanupList = {
    venues: [],
    slots: [],
    users: [],
    gates: [],
    challenges: [],
    bookings: [],
    receipts: []
  };

  try {
    // =========================================================================
    // SECTION 1: DURATION & OVERTIME CALCULATION UNIT TESTS
    // =========================================================================
    console.log('--- SECTION 1: Exit Duration & Overtime Billing Logic ---');

    const baseCheckIn = new Date('2026-11-16T10:00:00.000Z');

    // Test 1: Within prepaid window (1 hr 30 mins with 2 hrs booked)
    const mockBooking1 = {
      checkInTime: baseCheckIn,
      estimatedHours: 2,
      ratePerHour: 40,
      totalAmount: 80,
      gracePeriodMinutes: 30
    };
    const exitTime1 = new Date('2026-11-16T11:30:00.000Z');
    const calc1 = calculateExitCharges(mockBooking1, exitTime1);
    assert(calc1.overtimeFee === 0 && !calc1.isOvertime, 'Zero overtime fee when departure is within prepaid duration');
    assert(calc1.finalAmount === 80, 'Final amount matches prepaid amount when within prepaid duration');

    // Test 2: Within grace period (2 hrs 15 mins with 2 hrs booked and 30m grace)
    const exitTime2 = new Date('2026-11-16T12:15:00.000Z');
    const calc2 = calculateExitCharges(mockBooking1, exitTime2);
    assert(calc2.overtimeFee === 0 && !calc2.isOvertime, 'Zero overtime fee when within 30-minute free grace window');
    assert(calc2.durationMinutes === 135 && calc2.allowedMinutes === 150, 'Grace period accurately computes allowed departure threshold');

    // Test 3: Exceeding grace period (2 hrs 40 mins with 2 hrs booked -> 1 extra hour)
    const exitTime3 = new Date('2026-11-16T12:40:00.000Z');
    const calc3 = calculateExitCharges(mockBooking1, exitTime3);
    assert(calc3.isOvertime && calc3.overtimeHours === 1, 'Accurately calculates 1 extra hour when grace window is exceeded');
    assert(calc3.overtimeFee === 40, 'Calculates correct overtime charge (1 hr * ₹40 = ₹40)');
    assert(calc3.finalAmount === 120, 'Final amount equals prepaid ₹80 + overtime ₹40 = ₹120');

    // Test 4: Multi-hour overtime (4 hrs 15 mins with 2 hrs booked -> 3 extra hours)
    const exitTime4 = new Date('2026-11-16T14:15:00.000Z');
    const calc4 = calculateExitCharges(mockBooking1, exitTime4);
    assert(calc4.overtimeHours === 3 && calc4.overtimeFee === 120, 'Accurately bills multi-hour overtime (3 hrs * ₹40 = ₹120)');
    assert(calc4.finalAmount === 200, 'Total bill correctly sums advance ₹80 + overtime ₹120 = ₹200');

    // =========================================================================
    // SECTION 2: END-TO-END FIXTURES SETUP
    // =========================================================================
    console.log('\n--- SECTION 2: Provisioning Isolated Test Fixtures ---');

    const testPassword = await bcrypt.hash('SecretPass123!', 10);

    const testCustomer = await User.create({
      name: 'Test Customer Exit',
      email: `exit_driver_${Date.now()}@test.local`,
      phone: `987000${Math.floor(1000 + Math.random() * 9000)}`,
      password: testPassword,
      role: 'user',
      vehicleNumber: 'MP-04-EX-1001'
    });
    cleanupList.users.push(testCustomer._id);

    const testAdmin = await User.create({
      name: 'Test Guard Staff',
      email: `exit_guard_${Date.now()}@test.local`,
      phone: `988000${Math.floor(1000 + Math.random() * 9000)}`,
      password: testPassword,
      role: 'admin'
    });
    cleanupList.users.push(testAdmin._id);

    const customerToken = jwt.sign({ id: testCustomer._id }, getJwtSecret(), { expiresIn: '1h' });
    const adminToken = jwt.sign({ id: testAdmin._id }, getJwtSecret(), { expiresIn: '1h' });

    const testVenue = await Venue.create({
      name: 'Test Exit Plaza',
      address: 'Plaza Way',
      city: 'Vidisha',
      ratesPerHour: { car: 50, bike: 25, ev: 60, handicap: 30 }
    });
    cleanupList.venues.push(testVenue._id);

    const testSlot = await Slot.create({
      venueId: testVenue._id,
      slotNumber: 'E-01',
      floor: 'Ground',
      section: 'Zone Exit',
      status: 'occupied',
      currentBookingId: null,
      activeVehicleNumber: testCustomer.vehicleNumber
    });
    cleanupList.slots.push(testSlot._id);

    // Create an active booking for testCustomer that has been parked for 3.5 hours (overtime)
    const checkInTimeAgo = new Date(Date.now() - 3.5 * 3600 * 1000);
    const testBooking = await Booking.create({
      bookingCode: 'APS-TEST-EXIT-01',
      userId: testCustomer._id,
      userName: testCustomer.name,
      userPhone: testCustomer.phone,
      venueId: testVenue._id,
      slotId: testSlot._id,
      slotNumber: testSlot.slotNumber,
      vehicleNumber: testCustomer.vehicleNumber,
      startTime: checkInTimeAgo,
      endTime: new Date(checkInTimeAgo.getTime() + 2 * 3600 * 1000),
      checkInTime: checkInTimeAgo,
      estimatedHours: 2,
      ratePerHour: 50,
      totalAmount: 100, // 2 hrs * 50 = 100
      paymentStatus: 'paid',
      status: 'active',
      entryQrData: 'TEST_ENTRY',
      exitQrData: 'TEST_EXIT'
    });
    cleanupList.bookings.push(testBooking._id);

    testSlot.currentBookingId = testBooking._id;
    await testSlot.save();

    assert(Boolean(testCustomer && testBooking && testSlot), 'Customer, Venue, Slot, and Active Booking fixtures provisioned');

    // =========================================================================
    // SECTION 3: PREVIEW EXIT CHARGES API & INVARIANTS
    // =========================================================================
    console.log('\n--- SECTION 3: Exit Preview API & Invariant Validation ---');

    // Test: Unauthorized request (no token) -> 401
    const unauthPreviewRes = await fetch(`${BASE_URL}/bookings/${testBooking._id}/exit-preview`, {
      method: 'POST'
    });
    assert(unauthPreviewRes.status === 401, 'POST /api/bookings/:id/exit-preview rejects unauthenticated requests with 401');

    // Test: Authorized customer preview
    const previewRes = await fetch(`${BASE_URL}/bookings/${testBooking._id}/exit-preview`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      }
    });
    const previewData = await previewRes.json();
    assert(previewRes.status === 200 && previewData.success, 'POST /api/bookings/:id/exit-preview returns 200 for booking owner');
    assert(previewData.calculation.isOvertime === true, 'Exit preview detects overtime parking for 3.5 hrs occupied on 2 hr booking');
    assert(previewData.calculation.overtimeFee > 0, 'Exit preview returns non-zero overtime charges due');

    // Invariants check: preview must NOT set checkOutTime or modify slot/booking
    const bookingAfterPreview = await Booking.findById(testBooking._id);
    const slotAfterPreview = await Slot.findById(testSlot._id);
    assert(bookingAfterPreview.checkOutTime === null, 'Invariant: checkOutTime remains unset (null) during preview');
    assert(bookingAfterPreview.status === 'active', 'Invariant: booking status remains "active" during preview');
    assert(slotAfterPreview.status === 'occupied', 'Invariant: slot remains "occupied" during preview');

    // =========================================================================
    // SECTION 4: SECURITY - FAKE PAYMENT REJECTION & GATEWAY VERIFICATION
    // =========================================================================
    console.log('\n--- SECTION 4: Security - Fake Payment Rejection & Gateway Verification ---');

    // Test: Fake transactionRef cannot settle payment when overtime is due (HTTP 400)
    const fakeTxnRes = await fetch(`${BASE_URL}/receipts/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        paymentMethod: 'UPI',
        transactionRef: 'FAKE-TXN-REFERENCE-12345'
      })
    });
    const fakeTxnData = await fakeTxnRes.json();
    assert(fakeTxnRes.status === 400 && !fakeTxnData.success, 'Security: Fake transactionRef cannot settle payment (HTTP 400)');

    // Test: Customer-supplied paymentStatus cannot settle payment
    const fakeStatusRes = await fetch(`${BASE_URL}/receipts/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        paymentStatus: 'settled',
        paymentSuccess: true
      })
    });
    const fakeStatusData = await fakeStatusRes.json();
    assert(fakeStatusRes.status === 400 && !fakeStatusData.success, 'Security: Customer-supplied paymentStatus/paymentSuccess claims rejected (HTTP 400)');

    // Test: Failed/unverified gateway payment signature rejected
    const badSigRes = await fetch(`${BASE_URL}/receipts/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        razorpay_order_id: 'order_test_999999',
        razorpay_payment_id: 'pay_test_999999',
        razorpay_signature: 'invalid_forged_signature_00000000000000000000000000000000'
      })
    });
    const badSigData = await badSigRes.json();
    assert(badSigRes.status === 400 && badSigData.message.includes('Invalid Razorpay gateway signature'), 'Security: Invalid gateway signature rejected without settling payment');

    // Test: Dues survive unverified payment attempt in database
    const bookingAfterFailedPay = await Booking.findById(testBooking._id);
    assert(bookingAfterFailedPay.paymentStatus === 'pending', 'Outstanding dues survive: paymentStatus accurately recorded as "pending"');
    assert(bookingAfterFailedPay.overtimeFee > 0, 'Outstanding dues survive: overtimeFee preserved in database');
    assert(bookingAfterFailedPay.checkOutTime === null, 'Invariant: checkOutTime remains null after failed payment attempt');

    // Test: Verify no paid receipt was created for failed payment
    const receiptAfterFail = await Receipt.findOne({ bookingId: testBooking._id, paymentStatus: 'settled' });
    assert(receiptAfterFail === null, 'Security: No PAID receipt generated on failed payment verification');

    // =========================================================================
    // SECTION 5: VERIFIED GATEWAY PAYMENT & DIGITAL RECEIPT ISSUANCE
    // =========================================================================
    console.log('\n--- SECTION 5: Verified Gateway Payment & Digital Receipt Issuance ---');

    // Create authentic Razorpay order
    const orderRes = await fetch(`${BASE_URL}/receipts/create-payment-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({ bookingId: testBooking._id })
    });
    const orderData = await orderRes.json();
    assert(orderRes.status === 200 && orderData.success && orderData.order.orderId, 'Payment order created on gateway for pending overtime balance');

    const genuineOrderId = orderData.order.orderId;
    const genuinePaymentId = `pay_${Date.now()}`;
    const keySecret = process.env.RAZORPAY_KEY_SECRET || 'mock_razorpay_secret_key_456';
    const genuineSignature = generateTestSignature(genuineOrderId, genuinePaymentId, keySecret);

    // Settle with cryptographically verified signature
    const settleRes = await fetch(`${BASE_URL}/receipts/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        razorpay_order_id: genuineOrderId,
        razorpay_payment_id: genuinePaymentId,
        razorpay_signature: genuineSignature
      })
    });
    const settleData = await settleRes.json();

    assert(settleRes.status === 201 && settleData.success, 'POST /api/receipts/settle-exit with verified gateway signature returns 201 Created');
    assert(Boolean(settleData.receipt && settleData.receipt.receiptNumber.startsWith('REC-')), 'Verified payment generates valid unique receiptNumber');
    assert(settleData.receipt.transactionRef === genuinePaymentId, 'Receipt records verified gateway payment ID as transaction reference');
    assert(settleData.receipt.checkOutTime === null, 'Invariant: Receipt checkOutTime is null before physical departure');
    assert(settleData.receipt.exitCleared === false, 'Receipt exitCleared is false awaiting physical clearance');

    if (settleData.receipt?._id) cleanupList.receipts.push(settleData.receipt._id);

    // Verify booking state: status must remain 'active' and checkOutTime null until physical exit!
    const bookingAfterSettled = await Booking.findById(testBooking._id);
    assert(bookingAfterSettled.paymentStatus === 'settled', 'Booking paymentStatus updated to "settled"');
    assert(bookingAfterSettled.status === 'active', 'Invariant: Booking status remains "active" (not completed) before physical exit');
    assert(bookingAfterSettled.checkOutTime === null, 'Invariant: Booking checkOutTime remains null before physical exit');

    // Test: Duplicate settle callback cannot double-settle or create duplicate receipts
    const dupRes = await fetch(`${BASE_URL}/receipts/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        razorpay_order_id: genuineOrderId,
        razorpay_payment_id: genuinePaymentId,
        razorpay_signature: genuineSignature
      })
    });
    const dupData = await dupRes.json();
    assert(dupData.success && dupData.receipt.receiptNumber === settleData.receipt.receiptNumber, 'Idempotency: Duplicate settlement callback returns existing receipt without double-settling');

    // =========================================================================
    // SECTION 6: GPS & SCANNER PAYMENT ENFORCEMENT
    // =========================================================================
    console.log('\n--- SECTION 6: GPS & Scanner Exit Payment Enforcement ---');

    // Create an unpaid overtime booking to test that GPS and Legacy Scanner NEVER bypass payment
    const unpaidCheckIn = new Date(Date.now() - 4 * 3600 * 1000);
    const unpaidSlot = await Slot.create({
      venueId: testVenue._id,
      slotNumber: 'E-02',
      floor: 'Ground',
      section: 'Zone Exit',
      status: 'occupied',
      currentBookingId: null,
      activeVehicleNumber: 'MP-04-UNPAID-01'
    });
    cleanupList.slots.push(unpaidSlot._id);

    const unpaidBooking = await Booking.create({
      bookingCode: 'APS-TEST-UNPAID-01',
      userId: testCustomer._id,
      userName: testCustomer.name,
      userPhone: testCustomer.phone,
      venueId: testVenue._id,
      slotId: unpaidSlot._id,
      slotNumber: unpaidSlot.slotNumber,
      vehicleNumber: 'MP-04-UNPAID-01',
      startTime: unpaidCheckIn,
      endTime: new Date(unpaidCheckIn.getTime() + 2 * 3600 * 1000),
      checkInTime: unpaidCheckIn,
      estimatedHours: 2,
      ratePerHour: 50,
      totalAmount: 100,
      paymentStatus: 'paid', // advance was paid, but 2 extra hours are unpaid!
      status: 'active',
      entryQrData: 'TEST_ENTRY',
      exitQrData: 'TEST_EXIT'
    });
    cleanupList.bookings.push(unpaidBooking._id);
    unpaidSlot.currentBookingId = unpaidBooking._id;
    await unpaidSlot.save();

    // Create exit gate fixture
    const exitGateSecret = await bcrypt.hash('GateExitSecret123!', 10);
    const exitGate = await Gate.create({
      gateId: 'TEST-GATE-EXIT-SEC',
      venueId: testVenue._id,
      name: 'Test Security Exit Gate',
      type: 'exit',
      credentialHash: exitGateSecret,
      latitude: 23.2332,
      longitude: 77.4334,
      radiusMeters: 100,
      isActive: true
    });
    cleanupList.gates.push(exitGate._id);

    const exitGateJwtSecret = process.env.GATE_JWT_SECRET || 'aiparkslot_gate_secret_key_2026';
    const exitGateToken = jwt.sign(
      { gateId: exitGate.gateId, gateDbId: exitGate._id, type: 'exit', tokenType: 'gate_token' },
      exitGateJwtSecret,
      { expiresIn: '1h' }
    );

    // Request GPS challenge at exit gate
    const challengeRes = await fetch(`${BASE_URL}/gate/challenge`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${exitGateToken}` }
    });
    const challengeData = await challengeRes.json();
    const exitChallenge = challengeData.challenge;

    // Test: GPS exit on unpaid booking must be REJECTED with HTTP 402
    const unpaidGpsRes = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: unpaidBooking._id,
        nonce: exitChallenge.nonce,
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 10
      })
    });
    const unpaidGpsData = await unpaidGpsRes.json();
    assert(unpaidGpsRes.status === 402 && !unpaidGpsData.success, 'Security: GPS departure blocked with HTTP 402 when overtime balance is unpaid');

    // Test: Dues survive GPS rejection
    const unpaidBookingAfterGps = await Booking.findById(unpaidBooking._id);
    assert(unpaidBookingAfterGps.paymentStatus === 'pending' && unpaidBookingAfterGps.overtimeFee > 0, 'Dues survive: unpaid overtime recorded as pending on booking');
    assert(unpaidBookingAfterGps.status === 'active', 'Invariant: Unpaid booking status remains "active" (barrier was not lifted)');

    // Test: Legacy scanner exit on unpaid booking must also be REJECTED with HTTP 402
    const unpaidScanRes = await fetch(`${BASE_URL}/scan/exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      },
      body: JSON.stringify({
        bookingCode: unpaidBooking.bookingCode
      })
    });
    const unpaidScanData = await unpaidScanRes.json();
    assert(unpaidScanRes.status === 402 && !unpaidScanData.success, 'Security: Legacy scanner exit blocked with HTTP 402 when overtime balance is unpaid');

    // =========================================================================
    // SECTION 7: STAFF PASS VERIFICATION
    // =========================================================================
    console.log('\n--- SECTION 7: Staff Pass Verification ---');

    // Test: Non-staff/unauthenticated verification -> 401/403
    const unauthVerify = await fetch(`${BASE_URL}/receipts/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${customerToken}` },
      body: JSON.stringify({ receiptNumber: settleData.receipt.receiptNumber })
    });
    assert(unauthVerify.status === 403, 'POST /api/receipts/verify denies non-staff regular users (403 Forbidden)');

    // Test: Valid receipt QR verification by guard -> GREEN (PAYMENT VERIFIED)
    const validVerify = await fetch(`${BASE_URL}/receipts/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        qrData: JSON.stringify({
          type: 'APS_RECEIPT_V1',
          receiptNumber: settleData.receipt.receiptNumber,
          token: settleData.receipt.verificationToken
        })
      })
    });
    const validVerifyData = await validVerify.json();
    assert(validVerifyData.success === true && validVerifyData.badge === 'GREEN', 'Valid paid receipt returns GREEN badge (PAYMENT VERIFIED)');
    assert(validVerifyData.status === 'verified', 'Verification status reports "verified" for fully settled pass');

    // Test: Non-existent / Invalid receipt number -> RED
    const invalidVerify = await fetch(`${BASE_URL}/receipts/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({ receiptNumber: 'REC-99999999-NOTFOUND' })
    });
    const invalidVerifyData = await invalidVerify.json();
    assert(invalidVerifyData.success === false && invalidVerifyData.badge === 'RED', 'Invalid / unknown receipt returns RED badge (PAYMENT PENDING / INVALID)');

    // =========================================================================
    // SECTION 8: PHYSICAL DEPARTURE, ATOMIC TRANSITION & SLOT RELEASE
    // =========================================================================
    console.log('\n--- SECTION 8: Physical Departure, Atomic Transition & Slot Release ---');

    // Test: Staff confirm-exit independently rejects an unpaid receipt even if verify was bypassed
    const unpaidReceipt = await Receipt.create({
      receiptNumber: 'REC-TEST-UNPAID-999',
      bookingId: unpaidBooking._id,
      bookingCode: unpaidBooking.bookingCode,
      userId: testCustomer._id,
      userName: testCustomer.name,
      vehicleNumber: unpaidBooking.vehicleNumber,
      venueId: testVenue._id,
      venueName: testVenue.name,
      slotId: unpaidSlot._id,
      slotNumber: unpaidSlot.slotNumber,
      checkInTime: unpaidBooking.checkInTime,
      reservedHours: 2,
      actualHours: 4,
      ratePerHour: 50,
      advancePaid: 100,
      overtimeFee: 100,
      totalPaid: 100,
      paymentStatus: 'pending', // UNPAID OVERTIME!
      transactionRef: 'NONE',
      verificationToken: 'unpaid_token_123',
      qrPayload: 'UNPAID',
      status: 'valid'
    });
    cleanupList.receipts.push(unpaidReceipt._id);

    const unpaidConfirmRes = await fetch(`${BASE_URL}/receipts/confirm-exit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({ receiptId: unpaidReceipt._id })
    });
    const unpaidConfirmData = await unpaidConfirmRes.json();
    assert(unpaidConfirmRes.status === 400 && !unpaidConfirmData.success, 'Security: Staff confirm-exit independently rejects unpaid receipts (HTTP 400)');

    // Test: Confirm departure for genuine paid receipt
    const confirmExitRes = await fetch(`${BASE_URL}/receipts/confirm-exit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({ receiptId: settleData.receipt._id })
    });
    const confirmExitData = await confirmExitRes.json();
    assert(confirmExitRes.status === 200 && confirmExitData.success, 'POST /api/receipts/confirm-exit confirms departure for verified paid receipt');

    // Verify timestamps and slot release ONLY OCCUR NOW
    const slotAfterExit = await Slot.findById(testSlot._id);
    const bookingAfterExit = await Booking.findById(testBooking._id);
    const receiptAfterExit = await Receipt.findById(settleData.receipt._id);

    assert(bookingAfterExit.checkOutTime !== null, 'Correct checkout: checkOutTime is set ONLY at actual confirmed departure');
    assert(bookingAfterExit.status === 'completed', 'Booking marked as "completed" only upon confirmed departure');
    assert(slotAfterExit.status === 'vacant' && slotAfterExit.currentBookingId === null, 'Slot released to "vacant" only upon confirmed departure');
    assert(receiptAfterExit.status === 'used' && receiptAfterExit.exitCleared === true, 'Receipt marked "used" and exitCleared: true upon confirmed departure');

    // Test: Repeated confirm-exit on the same receipt is rejected (concurrency / race condition protection)
    const repeatConfirmRes = await fetch(`${BASE_URL}/receipts/confirm-exit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({ receiptId: settleData.receipt._id })
    });
    const repeatConfirmData = await repeatConfirmRes.json();
    assert(repeatConfirmRes.status === 409 || repeatConfirmRes.status === 400, 'Security: Repeated confirm-exit on already cleared pass is rejected');

    // =========================================================================
    // SECTION 9: RE-VERIFICATION & ADMIN FINANCIAL AUDIT
    // =========================================================================
    console.log('\n--- SECTION 9: Re-Verification & Admin Financial Audit ---');

    // Test: Re-verification of cleared pass returns GREY (ALREADY USED)
    const reVerify = await fetch(`${BASE_URL}/receipts/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({ receiptNumber: settleData.receipt.receiptNumber })
    });
    const reVerifyData = await reVerify.json();
    assert(reVerifyData.success === false && reVerifyData.badge === 'GREY', 'Re-verifying previously cleared pass returns GREY badge (ALREADY USED)');
    assert(reVerifyData.status === 'already_used', 'Pass status reports "already_used" to prevent pass reuse');

    // Test: Admin financial summary aggregates advance, overtime, and pending dues accurately
    const adminSummaryRes = await fetch(`${BASE_URL}/receipts/admin/summary`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    const adminSummaryData = await adminSummaryRes.json();
    assert(adminSummaryRes.status === 200 && adminSummaryData.success, 'GET /api/receipts/admin/summary returns 200 for staff/admin');
    assert(adminSummaryData.stats.totalAdvance > 0, 'Admin summary aggregates total advance payments');
    assert(adminSummaryData.stats.totalOvertime > 0, 'Admin summary aggregates total overtime collections');
    assert(adminSummaryData.stats.totalPendingOvertime > 0, 'Admin summary tracks outstanding pending overtime balances');
    assert(adminSummaryData.recentReceipts.length >= 1, 'Admin summary includes live recent receipts log');

    // =========================================================================
    // SECTION 10: PAY-AT-EXIT WORKFLOW (BOOK UNPAID -> GPS ENTRY -> RAZORPAY / CASH -> EXIT)
    // =========================================================================
    console.log('\n--- SECTION 10: Pay-at-Exit Workflow (Booking Without Payment, Online Retry, Cash & Admin Confirm) ---');

    // Provision Entry Gate and Slots for Pay-at-Exit E2E tests
    const entryGateSecret = await bcrypt.hash('GateEntrySecret123!', 10);
    const entryGate = await Gate.create({
      gateId: 'TEST-GATE-ENTRY-PAYEXIT',
      venueId: testVenue._id,
      name: 'Test PayAtExit Entry Gate',
      type: 'entry',
      credentialHash: entryGateSecret,
      latitude: 23.2332,
      longitude: 77.4334,
      radiusMeters: 100,
      isActive: true
    });
    cleanupList.gates.push(entryGate._id);

    const payExitSlot1 = await Slot.create({
      venueId: testVenue._id,
      slotNumber: 'P-01',
      floor: 'Ground',
      section: 'Zone PayExit',
      type: 'car',
      status: 'vacant'
    });
    cleanupList.slots.push(payExitSlot1._id);

    const payExitSlot2 = await Slot.create({
      venueId: testVenue._id,
      slotNumber: 'P-02',
      floor: 'Ground',
      section: 'Zone PayExit',
      type: 'car',
      status: 'vacant'
    });
    cleanupList.slots.push(payExitSlot2._id);

    // 1 & 2. Create booking WITHOUT payment via POST /api/bookings (attempting client-supplied totalAmount is ignored)
    const createBookRes = await fetch(`${BASE_URL}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        venueId: testVenue._id,
        slotId: payExitSlot1._id,
        vehicleNumber: 'MP-04-PAY-01',
        vehicleType: 'car',
        startTime: new Date().toISOString(),
        estimatedHours: 2,
        totalAmount: 1 // tampered low amount must be ignored by server
      })
    });
    const createBookData = await createBookRes.json();
    const payExitBooking = createBookData.booking;
    if (payExitBooking?._id) cleanupList.bookings.push(payExitBooking._id);

    assert(createBookRes.status === 201 && createBookData.success, 'New booking created without collecting upfront payment (HTTP 201)');
    assert(payExitBooking.paymentStatus === 'unpaid' && payExitBooking.paidAmount === 0, 'New booking starts with paymentStatus "unpaid" and paidAmount 0');
    assert(payExitBooking.totalAmount === 100, 'Server calculates base amount (2h * ₹50 = ₹100) ignoring tampered client amount');
    assert(Boolean(payExitBooking.bookingCode && payExitBooking.entryQrImage && payExitBooking.exitQrImage), 'Booking QR passes generated correctly without payment');

    // 3. Customer enters using GPS Smart Entry
    const gpsEntryRes = await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: payExitBooking._id,
        latitude: entryGate.latitude,
        longitude: entryGate.longitude,
        accuracy: 10
      })
    });
    const gpsEntryData = await gpsEntryRes.json();
    assert(gpsEntryRes.status === 200 && gpsEntryData.success && gpsEntryData.booking.status === 'active', 'Customer enters using GPS Smart Entry');

    // 4. Customer clicks GPS Smart Exit before paying -> blocked with HTTP 402
    const unpaidDirectGpsExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: payExitBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10
      })
    });
    const unpaidDirectGpsExitData = await unpaidDirectGpsExitRes.json();
    assert(unpaidDirectGpsExitRes.status === 402 && unpaidDirectGpsExitData.paymentRequired === true && unpaidDirectGpsExitData.amountDue === 100, 'GPS Smart Exit blocked with HTTP 402 for unpaid booking (₹100 due)');

    // 5. Final bill preview calculated accurately (no overtime within 2h window)
    const payExitPreviewRes = await fetch(`${BASE_URL}/bookings/${payExitBooking._id}/exit-preview`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${customerToken}` }
    });
    const payExitPreviewData = await payExitPreviewRes.json();
    assert(
      payExitPreviewRes.status === 200 &&
      payExitPreviewData.calculation.baseAmount === 100 &&
      payExitPreviewData.calculation.overtimeFee === 0 &&
      payExitPreviewData.calculation.amountDue === 100,
      'Final bill preview calculates ₹100 base + ₹0 overtime = ₹100 payable'
    );

    // 7 & 8. Online payment failure does NOT complete exit, and customer can retry
    const failPayRes = await fetch(`${BASE_URL}/bookings/${payExitBooking._id}/payment-failed`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({ reason: 'Card declined by issuer' })
    });
    const failPayData = await failPayRes.json();
    assert(failPayRes.status === 200 && failPayData.paymentStatus === 'failed', 'Online payment failure marks status "failed"');

    const bookingAfterFailure = await Booking.findById(payExitBooking._id);
    assert(bookingAfterFailure.status === 'active' && bookingAfterFailure.checkOutTime === null, 'Failed online payment does NOT complete exit');

    // Retry: create order & verify Razorpay signature
    const retryOrderRes = await fetch(`${BASE_URL}/bookings/${payExitBooking._id}/create-payment-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      }
    });
    const retryOrderData = await retryOrderRes.json();
    assert(retryOrderRes.status === 200 && retryOrderData.order?.amount === 100 && retryOrderData.order?.orderId, 'Customer retries after failure: order created for ₹100');

    const pay2Id = `pay_retry_${Date.now()}`;
    const pay2Sig = generateTestSignature(retryOrderData.order.orderId, pay2Id, keySecret);

    const retrySettleRes = await fetch(`${BASE_URL}/bookings/${payExitBooking._id}/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        razorpay_order_id: retryOrderData.order.orderId,
        razorpay_payment_id: pay2Id,
        razorpay_signature: pay2Sig
      })
    });
    const retrySettleData = await retrySettleRes.json();
    if (retrySettleData.receipt?._id) cleanupList.receipts.push(retrySettleData.receipt._id);
    assert(
      retrySettleRes.status === 201 &&
      retrySettleData.success &&
      retrySettleData.booking.paymentStatus === 'settled' &&
      retrySettleData.booking.paymentMethod === 'RAZORPAY',
      'Online Razorpay retry payment verified and settled (status "settled", method "RAZORPAY")'
    );

    // 13. Failed GPS exit AFTER successful payment preserves payment and allows retry without re-charging
    const farGpsAfterPayRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: payExitBooking._id,
        latitude: 12.9716, // outside 100m geofence
        longitude: 77.5946,
        accuracy: 10
      })
    });
    assert(farGpsAfterPayRes.status === 403, 'GPS exit outside geofence rejected cleanly with HTTP 403 even after payment');

    const previewAfterFailedGpsRes = await fetch(`${BASE_URL}/bookings/${payExitBooking._id}/exit-preview`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${customerToken}` }
    });
    const previewAfterFailedGpsData = await previewAfterFailedGpsRes.json();
    assert(
      previewAfterFailedGpsData.alreadySettled === true &&
      previewAfterFailedGpsData.calculation.amountDue === 0,
      'Successful payment preserved after failed GPS exit (amountDue remains ₹0 — no duplicate charge)'
    );

    // Retry GPS exit at valid exit gate -> succeeds!
    const retryGpsExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: payExitBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10
      })
    });
    const retryGpsExitData = await retryGpsExitRes.json();
    assert(retryGpsExitRes.status === 200 && retryGpsExitData.success && retryGpsExitData.booking.status === 'completed', 'Retry GPS exit succeeds after confirmed payment without re-charging');

    // 12. Digital receipt is visible and contains complete payment & exit fields
    const getReceiptRes = await fetch(`${BASE_URL}/bookings/${payExitBooking._id}/receipt`, {
      headers: { 'Authorization': `Bearer ${customerToken}` }
    });
    const getReceiptData = await getReceiptRes.json();
    const rec = getReceiptData.receipt;
    assert(
      getReceiptRes.status === 200 &&
      rec &&
      rec.bookingCode === payExitBooking.bookingCode &&
      rec.paymentMethod === 'RAZORPAY' &&
      rec.transactionRef === pay2Id &&
      rec.baseAmount === 100 &&
      rec.totalPaid === 100 &&
      rec.checkOutTime !== null &&
      rec.exitCleared === true,
      'Digital receipt generated, persisted, and visible with complete Razorpay & exit details'
    );

    // Verify slot released to vacant
    const slot1After = await Slot.findById(payExitSlot1._id);
    assert(slot1After.status === 'vacant', 'Slot 1 released back to vacant after completed exit');

    // --- CASH PAYMENT & ADMIN CONFIRMATION WORKFLOW ---
    const cashBookRes = await fetch(`${BASE_URL}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        venueId: testVenue._id,
        slotId: payExitSlot2._id,
        vehicleNumber: 'MP-04-CASH-02',
        vehicleType: 'car',
        startTime: new Date().toISOString(),
        estimatedHours: 2
      })
    });
    const cashBookData = await cashBookRes.json();
    const cashBooking = cashBookData.booking;
    if (cashBooking?._id) cleanupList.bookings.push(cashBooking._id);

    // Check in cashBooking via GPS entry
    await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: cashBooking._id,
        latitude: entryGate.latitude,
        longitude: entryGate.longitude,
        accuracy: 10
      })
    });

    // Simulate overtime on cashBooking (parked for 3.5 hrs on 2h reservation -> ₹100 base + ₹100 OT = ₹200)
    const oldCheckIn = new Date(Date.now() - 3.5 * 3600 * 1000);
    await Booking.findByIdAndUpdate(cashBooking._id, { checkInTime: oldCheckIn, startTime: oldCheckIn });

    // Cross-booking Razorpay payment reuse test: attempt to reuse pay2Id on cashBooking
    const reuseRes = await fetch(`${BASE_URL}/bookings/${cashBooking._id}/settle-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        razorpay_order_id: retryOrderData.order.orderId,
        razorpay_payment_id: pay2Id,
        razorpay_signature: pay2Sig
      })
    });
    assert(reuseRes.status === 409, 'Security: Reusing a verified Razorpay payment from another booking is rejected (HTTP 409)');

    // 9. Customer selects Cash payment -> PENDING until admin confirms
    const reqCashRes = await fetch(`${BASE_URL}/bookings/${cashBooking._id}/request-cash-payment`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${customerToken}` }
    });
    const reqCashData = await reqCashRes.json();
    assert(
      reqCashRes.status === 200 &&
      reqCashData.paymentMethod === 'CASH' &&
      reqCashData.paymentStatus === 'pending' &&
      reqCashData.amountDue === 200,
      'Cash selection sets method CASH, status "pending", and calculates ₹200 due (₹100 base + ₹100 overtime)'
    );

    // Pending cash cannot exit via GPS
    const cashPendingExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: cashBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10
      })
    });
    assert(cashPendingExitRes.status === 402, 'Pending cash payment cannot complete GPS exit (HTTP 402)');

    // Customer CANNOT independently confirm cash
    const customerConfirmAttempt = await fetch(`${BASE_URL}/admin/bookings/${cashBooking._id}/confirm-cash`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${customerToken}` }
    });
    assert(customerConfirmAttempt.status === 403, 'Security: Regular customer cannot confirm own cash payment (HTTP 403)');

    // Admin views pending cash list
    const pendingListRes = await fetch(`${BASE_URL}/admin/pending-cash`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    const pendingListData = await pendingListRes.json();
    assert(
      pendingListRes.status === 200 &&
      pendingListData.pendingCashBookings.some(b => String(b._id) === String(cashBooking._id) && b.amountDue === 200),
      'Admin dashboard API lists pending cash booking with accurate amountDue (₹200)'
    );

    // 10. Admin confirms cash received
    const adminConfirmCashRes = await fetch(`${BASE_URL}/admin/bookings/${cashBooking._id}/confirm-cash`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    const adminConfirmCashData = await adminConfirmCashRes.json();
    if (adminConfirmCashData.receipt?._id) cleanupList.receipts.push(adminConfirmCashData.receipt._id);

    assert(
      adminConfirmCashRes.status === 200 &&
      adminConfirmCashData.booking.paymentStatus === 'paid' &&
      adminConfirmCashData.booking.paymentMethod === 'CASH' &&
      adminConfirmCashData.booking.paidAmount === 200 &&
      Boolean(adminConfirmCashData.booking.cashConfirmedBy && adminConfirmCashData.booking.paymentConfirmedAt),
      'Admin confirms cash: paymentStatus updated to "paid", confirmation time & admin identity recorded'
    );

    // Repeated cash confirmation prevented
    const repeatConfirmCashRes = await fetch(`${BASE_URL}/admin/bookings/${cashBooking._id}/confirm-cash`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert(repeatConfirmCashRes.status === 409, 'Security: Repeated confirmation of already-paid cash booking rejected (HTTP 409)');

    // 11. Now GPS Smart Exit succeeds after Admin cash confirmation!
    const cashConfirmedExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        bookingId: cashBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10
      })
    });
    const cashConfirmedExitData = await cashConfirmedExitRes.json();
    assert(
      cashConfirmedExitRes.status === 200 &&
      cashConfirmedExitData.booking.status === 'completed' &&
      cashConfirmedExitData.booking.paymentStatus === 'paid' &&
      cashConfirmedExitData.receipt.paymentMethod === 'CASH' &&
      cashConfirmedExitData.receipt.exitCleared === true,
      'GPS exit completes after Admin cash confirmation, issuing cleared CASH Digital Receipt'
    );

    const slot2After = await Slot.findById(payExitSlot2._id);
    assert(slot2After.status === 'vacant', 'Slot 2 released to vacant after cash-confirmed exit');

    // 12. Standard Razorpay Checkout endpoints (/api/create-order & /api/verify-payment)
    const lowAmtOrderRes = await fetch(`${BASE_URL}/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 50, currency: 'INR', receipt: 'rec_low' })
    });
    assert(lowAmtOrderRes.status === 400, 'POST /api/create-order rejects amount < 100 paise (HTTP 400)');

    const stdOrderRes = await fetch(`${BASE_URL}/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 15000, currency: 'INR', receipt: 'rec_std_01' })
    });
    const stdOrderData = await stdOrderRes.json();
    assert(
      stdOrderRes.status === 200 &&
      stdOrderData.success &&
      Boolean(stdOrderData.order_id) &&
      stdOrderData.amount === 15000 &&
      stdOrderData.currency === 'INR',
      'POST /api/create-order returns { order_id, amount, currency } for valid >= 100 paise order'
    );

    const stdMissingVerifyRes = await fetch(`${BASE_URL}/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ razorpay_order_id: stdOrderData.order_id })
    });
    assert(stdMissingVerifyRes.status === 400, 'POST /api/verify-payment rejects missing fields (HTTP 400)');

    const stdBadSigVerifyRes = await fetch(`${BASE_URL}/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: stdOrderData.order_id,
        razorpay_payment_id: 'pay_std_test_01',
        razorpay_signature: 'invalid_signature_hex'
      })
    });
    assert(stdBadSigVerifyRes.status === 400, 'POST /api/verify-payment rejects mismatched signature (HTTP 400)');

    const stdValidSig = generateTestSignature(stdOrderData.order_id, 'pay_std_test_01', keySecret);
    const stdGoodVerifyRes = await fetch(`${BASE_URL}/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: stdOrderData.order_id,
        razorpay_payment_id: 'pay_std_test_01',
        razorpay_signature: stdValidSig
      })
    });
    const stdGoodVerifyData = await stdGoodVerifyRes.json();
    assert(
      stdGoodVerifyRes.status === 200 && stdGoodVerifyData.success && stdGoodVerifyData.verified === true,
      'POST /api/verify-payment verifies genuine HMAC-SHA256 signature (HTTP 200)'
    );

  } catch (error) {
    console.error('❌ Test suite runtime error:', error);
    process.exitCode = 1;
  } finally {
    console.log('\n🧹 Cleaning up test records from isolated database...');
    try {
      if (cleanupList.receipts.length > 0) await Receipt.deleteMany({ _id: { $in: cleanupList.receipts } });
      if (cleanupList.bookings.length > 0) await Booking.deleteMany({ _id: { $in: cleanupList.bookings } });
      if (cleanupList.challenges.length > 0) await GateChallenge.deleteMany({ _id: { $in: cleanupList.challenges } });
      if (cleanupList.gates.length > 0) await Gate.deleteMany({ _id: { $in: cleanupList.gates } });
      if (cleanupList.slots.length > 0) await Slot.deleteMany({ _id: { $in: cleanupList.slots } });
      if (cleanupList.venues.length > 0) await Venue.deleteMany({ _id: { $in: cleanupList.venues } });
      if (cleanupList.users.length > 0) await User.deleteMany({ _id: { $in: cleanupList.users } });
      console.log('✅ Cleanup finished successfully.');
    } catch (cleanupErr) {
      console.warn('⚠️  Cleanup error:', cleanupErr.message);
    }

    await mongoose.disconnect();
    console.log('🔌 Disconnected from test MongoDB.');

    console.log(`\n=============================================================`);
    console.log(`📊 TEST RESULTS: ${passedTests} passed, ${failedTests} failed (Total: ${totalTests})`);
    console.log(`=============================================================\n`);

    if (failedTests > 0) {
      process.exitCode = 1;
    }
  }
}

runReceiptExitTests();
