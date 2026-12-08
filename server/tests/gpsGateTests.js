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
import { getJwtSecret } from '../middleware/authMiddleware.js';

const BASE_URL = process.env.GPS_TEST_BASE_URL || 'http://localhost:5001/api';
const DEDICATED_TEST_DB = 'aiparkingslot_test';

async function runTests() {
  const testMongoUri = process.env.TEST_MONGO_URI;
  const appMongoUri = process.env.MONGO_URI;

  // 1. Mandatory TEST_MONGO_URI check - NEVER fall back to MONGO_URI
  if (!testMongoUri || !testMongoUri.trim()) {
    console.log('⚠️  [TEST_DB_SAFETY] TEST_MONGO_URI environment variable is not defined.');
    console.log('🔒  To prevent data mutation or pollution of actual application collections,');
    console.log('    the GPS Smart Gate test suite refuses to run against the application database.');
    console.log('    Backend tests safely skipped. Configure TEST_MONGO_URI to execute in isolated test mode.');
    process.exitCode = 0;
    return;
  }

  // 2. Fail safely if TEST_MONGO_URI resolves directly to application database
  if (appMongoUri && testMongoUri.trim() === appMongoUri.trim() && !testMongoUri.includes('aiparkslot_test') && !testMongoUri.includes('aiparkingslot_test')) {
    console.error('❌ [TEST_DB_SAFETY] TEST_MONGO_URI cannot resolve directly to the primary MONGO_URI.');
    console.error(`    Tests require an isolated replica-set URI dedicated to test mode.`);
    console.error('    Aborting execution to preserve application data integrity.');
    process.exitCode = 1;
    return;
  }

  const targetTestDb = (testMongoUri && testMongoUri.includes('aiparkslot_test')) ? 'aiparkslot_test' : 'aiparkingslot_test';

  console.log(`🚀 Starting GPS Smart Gate Authorization Validation Suite (ISOLATED TEST MODE)...\n`);
  console.log(`🔒 Connecting to dedicated test database "${targetTestDb}"...`);

  await mongoose.connect(testMongoUri, { dbName: targetTestDb });

  const connectedDbName = mongoose.connection.name;
  if (!connectedDbName || (connectedDbName !== 'aiparkingslot_test' && connectedDbName !== 'aiparkslot_test')) {
    console.error(`❌ [TEST_DB_SAFETY] Connected to "${connectedDbName}", but expected isolated test database.`);
    await mongoose.disconnect();
    process.exitCode = 1;
    return;
  }

  // Tracking registry for guaranteed cleanup in finally block
  const cleanupList = {
    venues: [],
    slots: [],
    gates: [],
    users: [],
    bookings: [],
    challenges: []
  };

  let testPassed = 0;
  let testFailed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✅ ${message}`);
      testPassed++;
    } else {
      console.error(`  ❌ FAILED: ${message}`);
      testFailed++;
      process.exitCode = 1;
    }
  }

  try {
    // Generate unique run identifier to guarantee isolation between runs
    const runId = crypto.randomBytes(4).toString('hex');
    const entryGateId = `GATE-TEST-ENTRY-${runId}`;
    const exitGateId = `GATE-TEST-EXIT-${runId}`;
    const inactiveGateId = `GATE-TEST-INACTIVE-${runId}`;
    const rateLimitGateId = `GATE-TEST-RATE-${runId}`;

    // Create unique temporary venue fixture
    const testVenue = await Venue.create({
      name: `Test Facility ${runId}`,
      category: 'mall',
      address: 'Isolated Test Facility Street',
      city: 'Bhopal',
      coordinates: { lat: 23.2332, lng: 77.4334 },
      totalSlots: 10,
      ratesPerHour: { car: 40, bike: 20, ev: 60 },
      isActive: true
    });
    cleanupList.venues.push(testVenue._id);

    // Create unique temporary slots for test venue
    const testSlot = await Slot.create({
      venueId: testVenue._id,
      slotNumber: `T1-${runId}`,
      floor: 'Ground',
      section: 'North',
      type: 'car',
      status: 'reserved'
    });
    cleanupList.slots.push(testSlot._id);

    const txSlot = await Slot.create({
      venueId: testVenue._id,
      slotNumber: `T2-${runId}`,
      floor: 'Ground',
      section: 'North',
      type: 'car',
      status: 'vacant'
    });
    cleanupList.slots.push(txSlot._id);

    const graceSlot = await Slot.create({
      venueId: testVenue._id,
      slotNumber: `T3-${runId}`,
      floor: 'Ground',
      section: 'North',
      type: 'car',
      status: 'vacant'
    });
    cleanupList.slots.push(graceSlot._id);

    // Create unique temporary users
    const hashedPw = await bcrypt.hash('pass123', 10);
    const testAdmin = await User.create({
      name: `Test Admin ${runId}`,
      email: `admin-${runId}@test.local`,
      password: hashedPw,
      role: 'admin',
      phone: '+91 99999 00001'
    });
    cleanupList.users.push(testAdmin._id);

    const testUser = await User.create({
      name: `Test Driver ${runId}`,
      email: `driver-${runId}@test.local`,
      password: hashedPw,
      role: 'user',
      phone: '+91 99999 00002',
      vehicleNumber: `MP 04 TS ${Math.floor(1000 + Math.random() * 9000)}`
    });
    cleanupList.users.push(testUser._id);

    const otherUser = await User.create({
      name: `Test Driver 2 ${runId}`,
      email: `driver2-${runId}@test.local`,
      password: hashedPw,
      role: 'user',
      phone: '+91 99999 00003',
      vehicleNumber: `MP 04 TS ${Math.floor(1000 + Math.random() * 9000)}`
    });
    cleanupList.users.push(otherUser._id);

    const userToken = jwt.sign({ id: testUser._id, role: 'user' }, getJwtSecret(), { expiresIn: '1h' });
    const otherUserToken = jwt.sign({ id: otherUser._id, role: 'user' }, getJwtSecret(), { expiresIn: '1h' });
    const adminToken = jwt.sign({ id: testAdmin._id, role: 'admin' }, getJwtSecret(), { expiresIn: '1h' });

    // Create unique temporary gates
    const gateSecret = 'super_secret_gate_pass_2026';
    const credentialHash = await bcrypt.hash(gateSecret, 10);

    const entryGate = await Gate.create({
      gateId: entryGateId,
      venueId: testVenue._id,
      name: `Test Entrance ${runId}`,
      type: 'entry',
      latitude: 23.2332,
      longitude: 77.4334,
      radiusMeters: 100,
      credentialHash,
      isActive: true
    });
    cleanupList.gates.push(entryGate._id);

    const exitGate = await Gate.create({
      gateId: exitGateId,
      venueId: testVenue._id,
      name: `Test Exit ${runId}`,
      type: 'exit',
      latitude: 23.2332,
      longitude: 77.4334,
      radiusMeters: 100,
      credentialHash,
      isActive: true
    });
    cleanupList.gates.push(exitGate._id);

    const inactiveGate = await Gate.create({
      gateId: inactiveGateId,
      venueId: testVenue._id,
      name: `Test Closed Gate ${runId}`,
      type: 'entry',
      latitude: 23.2332,
      longitude: 77.4334,
      radiusMeters: 100,
      credentialHash,
      isActive: false
    });
    cleanupList.gates.push(inactiveGate._id);

    // ==============================================================================
    // TEST GROUP 1: Gate Authentication
    // ==============================================================================
    console.log('--- TEST GROUP 1: Gate Authentication ---');
    let res = await fetch(`${BASE_URL}/gate/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gateId: entryGateId, secret: gateSecret })
    });
    let data = await res.json();
    assert(res.status === 200 && data.success && data.token, '1. Valid gate credentials authenticate and issue token');
    const entryGateToken = data.token;

    res = await fetch(`${BASE_URL}/gate/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gateId: entryGateId, secret: 'wrong_secret' })
    });
    data = await res.json();
    assert(res.status === 401 && !data.success, '2. Invalid gate secret is rejected (HTTP 401)');

    res = await fetch(`${BASE_URL}/gate/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gateId: inactiveGateId, secret: gateSecret })
    });
    data = await res.json();
    assert(res.status === 403 && !data.success, '3. Inactive gate terminal login is rejected (HTTP 403)');

    res = await fetch(`${BASE_URL}/gate/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gateId: exitGateId, secret: gateSecret })
    });
    data = await res.json();
    const exitGateToken = data.token;

    // ==============================================================================
    // TEST GROUP 2: Single-Use Challenge Generation
    // ==============================================================================
    console.log('\n--- TEST GROUP 2: Single-Use Challenge Generation ---');
    res = await fetch(`${BASE_URL}/gate/challenge`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${entryGateToken}` }
    });
    data = await res.json();
    assert(res.status === 201 && data.success && data.challenge.nonce, '4. Authenticated gate generates single-use challenge');
    const challenge1 = data.challenge;

    const storedChallenge = await GateChallenge.findById(challenge1.id);
    assert(storedChallenge && !storedChallenge.nonce && storedChallenge.nonceHash, '5. Only nonceHash stored in MongoDB (plain nonce never stored)');

    // Create test booking
    const now = new Date();
    const bookingCode = 'APS-' + Math.floor(100000 + Math.random() * 900000);
    const testBooking = await Booking.create({
      bookingCode,
      userId: testUser._id,
      userName: testUser.name,
      userPhone: testUser.phone,
      venueId: testVenue._id,
      slotId: testSlot._id,
      slotNumber: testSlot.slotNumber,
      vehicleNumber: 'MP 04 TEST 1234',
      vehicleType: 'car',
      startTime: new Date(now.getTime() - 10 * 60000),
      endTime: new Date(now.getTime() + 110 * 60000),
      estimatedHours: 2,
      ratePerHour: 40,
      totalAmount: 80,
      finalAmount: 80,
      paymentStatus: 'paid',
      entryQrData: 'APS_TEST_ENTRY_DATA',
      exitQrData: 'APS_TEST_EXIT_DATA',
      status: 'booked'
    });
    cleanupList.bookings.push(testBooking._id);

    // ==============================================================================
    // TEST GROUP 3: GPS Geofence & Accuracy Validation
    // ==============================================================================
    console.log('\n--- TEST GROUP 3: GPS Geofence & Accuracy Validation ---');

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: challenge1.nonce,
        latitude: 23.2700,
        longitude: 77.4334,
        accuracy: 15
      })
    });
    data = await res.json();
    assert(res.status === 403 && data.message.includes('Geofence authorization failed'), '6. GPS outside allowed radius is rejected (HTTP 403)');

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: challenge1.nonce,
        latitude: 195.0,
        longitude: 77.4334,
        accuracy: 15
      })
    });
    data = await res.json();
    assert(res.status === 400, '7. Invalid GPS coordinates rejected (HTTP 400)');

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: challenge1.nonce,
        latitude: 23.2332,
        longitude: 77.4334,
        accuracy: 250
      })
    });
    data = await res.json();
    assert(res.status === 400 && data.message.includes('accuracy too low'), '8. Poor GPS accuracy (>150m) rejected (HTTP 400)');

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${otherUserToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: challenge1.nonce,
        latitude: 23.2332,
        longitude: 77.4334,
        accuracy: 15
      })
    });
    data = await res.json();
    assert(res.status === 403 && data.message.includes('Access denied'), '9. Wrong booking owner rejected (HTTP 403)');

    res = await fetch(`${BASE_URL}/gate/authorize-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: challenge1.nonce,
        latitude: 23.2332,
        longitude: 77.4334,
        accuracy: 15
      })
    });
    data = await res.json();
    assert(res.status === 400 && data.message.includes('Gate type mismatch'), '10. Exit authorization rejected at entry gate (HTTP 400)');

    // ==============================================================================
    // TEST GROUP 4: Successful Entry & Atomic State Transition
    // ==============================================================================
    console.log('\n--- TEST GROUP 4: Successful Entry & Atomic State Transition ---');

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: challenge1.nonce,
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 10
      })
    });
    data = await res.json();
    assert(res.status === 200 && data.success && data.action === 'entry', '11. Valid GPS within geofence successfully authorizes entry');

    const updatedBooking = await Booking.findById(testBooking._id);
    const updatedSlot = await Slot.findById(testSlot._id);
    assert(updatedBooking.status === 'active' && updatedBooking.checkInTime, '12. Booking status updated to active with checkInTime recorded');
    assert(updatedSlot.status === 'occupied' && String(updatedSlot.currentBookingId) === String(testBooking._id), '13. Parking slot updated to occupied with vehicle plate');

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: challenge1.nonce,
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 10
      })
    });
    data = await res.json();
    assert(res.status === 400 && data.message.includes('already been consumed'), '14. Reused challenge nonce is rejected (single-use enforced)');

    res = await fetch(`${BASE_URL}/gate/challenge/${challenge1.id}/status`, {
      headers: { 'Authorization': `Bearer ${entryGateToken}` }
    });
    data = await res.json();
    assert(data.success && data.isConsumed && data.booking?.bookingCode === bookingCode, '15. Kiosk status poll correctly reports consumed challenge and driver details');

    // ==============================================================================
    // TEST GROUP 5: Expiration & Exit Flow
    // ==============================================================================
    console.log('\n--- TEST GROUP 5: Expiration & Exit Flow ---');
    const expiredChallenge = await GateChallenge.create({
      gateId: entryGate._id,
      venueId: testVenue._id,
      type: 'entry',
      nonceHash: crypto.createHash('sha256').update('expired_nonce_123').digest('hex'),
      expiresAt: new Date(Date.now() - 10000),
      isConsumed: false
    });
    cleanupList.challenges.push(expiredChallenge._id);

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: 'expired_nonce_123',
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 10
      })
    });
    data = await res.json();
    assert(res.status === 400 && data.message.includes('expired'), '16. Expired challenge nonce beyond 5s grace is rejected (HTTP 400)');

    res = await fetch(`${BASE_URL}/gate/challenge`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${exitGateToken}` }
    });
    data = await res.json();
    const exitChallenge = data.challenge;

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: testBooking._id,
        nonce: exitChallenge.nonce,
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 12
      })
    });
    data = await res.json();
    assert(res.status === 200 && data.success && data.action === 'exit', '17. Valid GPS within geofence successfully authorizes exit');

    const completedBooking = await Booking.findById(testBooking._id);
    const releasedSlot = await Slot.findById(testSlot._id);
    assert(completedBooking.status === 'completed' && completedBooking.checkOutTime && completedBooking.paymentStatus === 'settled', '18. Booking marked completed and payment settled');
    assert(releasedSlot.status === 'vacant' && !releasedSlot.currentBookingId, '19. Parking slot released back to vacant');

    // ==============================================================================
    // TEST GROUP 6: In-Flight Expiry Grace Window (5s)
    // ==============================================================================
    console.log('\n--- TEST GROUP 6: In-Flight Expiry Grace Window (5s) ---');

    const graceBookingCode = 'APS-' + Math.floor(100000 + Math.random() * 900000);
    const graceBooking = await Booking.create({
      bookingCode: graceBookingCode,
      userId: testUser._id,
      userName: testUser.name,
      userPhone: testUser.phone,
      venueId: testVenue._id,
      slotId: graceSlot._id,
      slotNumber: graceSlot.slotNumber,
      vehicleNumber: 'MP 04 GRACE 01',
      vehicleType: 'car',
      startTime: new Date(Date.now() - 10 * 60000),
      endTime: new Date(Date.now() + 110 * 60000),
      estimatedHours: 2,
      ratePerHour: 40,
      totalAmount: 80,
      finalAmount: 80,
      paymentStatus: 'paid',
      entryQrData: 'APS_TEST_ENTRY_GRACE',
      exitQrData: 'APS_TEST_EXIT_GRACE',
      status: 'booked'
    });
    cleanupList.bookings.push(graceBooking._id);

    const graceNonce = 'grace_window_nonce_xyz';
    const graceChallengeDoc = await GateChallenge.create({
      gateId: entryGate._id,
      venueId: testVenue._id,
      type: 'entry',
      nonceHash: crypto.createHash('sha256').update(graceNonce).digest('hex'),
      expiresAt: new Date(Date.now() - 2000),
      isConsumed: false
    });
    cleanupList.challenges.push(graceChallengeDoc._id);

    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: graceBooking._id,
        nonce: graceNonce,
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 10
      })
    });
    data = await res.json();
    assert(res.status === 200 && data.success, '20. In-flight authorization arriving within 5s grace window is successfully accepted (HTTP 200)');

    // ==============================================================================
    // TEST GROUP 7: Gate Login Brute-Force Rate Limiting
    // ==============================================================================
    console.log('\n--- TEST GROUP 7: Gate Login Brute-Force Rate Limiting ---');

    const rateGate = await Gate.create({
      gateId: rateLimitGateId,
      venueId: testVenue._id,
      name: 'Rate Limit Test Gate',
      type: 'entry',
      latitude: 23.2332,
      longitude: 77.4334,
      radiusMeters: 100,
      credentialHash: await bcrypt.hash('valid_secret_123', 10),
      isActive: true
    });
    cleanupList.gates.push(rateGate._id);

    for (let i = 1; i <= 5; i++) {
      await fetch(`${BASE_URL}/gate/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gateId: rateLimitGateId, secret: 'wrong_secret_' + i })
      });
    }

    res = await fetch(`${BASE_URL}/gate/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gateId: rateLimitGateId, secret: 'wrong_secret_6' })
    });
    data = await res.json();
    const retryAfterHeader = res.headers.get('retry-after');
    assert(res.status === 429 && data.message.includes('locked') && retryAfterHeader, '21. Gate login rate limiter enforces 5-attempt limit and returns HTTP 429 with Retry-After header');
    assert(!data.message.includes(rateLimitGateId) && !data.message.includes('wrong_secret'), '22. Rate limit error response does not leak credentials or internal secrets');

    // ==============================================================================
    // TEST GROUP 8: Mongoose Transaction Rollback & State Isolation
    // ==============================================================================
    console.log('\n--- TEST GROUP 8: Mongoose Transaction Rollback & State Isolation ---');

    txSlot.status = 'reserved';
    await txSlot.save();

    const txBooking = await Booking.create({
      bookingCode: 'APS-TX-' + Math.floor(100000 + Math.random() * 900000),
      userId: testUser._id,
      userName: testUser.name,
      userPhone: testUser.phone,
      venueId: testVenue._id,
      slotId: txSlot._id,
      slotNumber: txSlot.slotNumber,
      vehicleNumber: 'MP 04 TX 9999',
      vehicleType: 'car',
      startTime: new Date(Date.now() - 10 * 60000),
      endTime: new Date(Date.now() + 110 * 60000),
      estimatedHours: 2,
      ratePerHour: 40,
      totalAmount: 80,
      finalAmount: 80,
      paymentStatus: 'paid',
      entryQrData: 'APS_TX_ENTRY',
      exitQrData: 'APS_TX_EXIT',
      status: 'booked'
    });
    cleanupList.bookings.push(txBooking._id);

    res = await fetch(`${BASE_URL}/gate/challenge`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${entryGateToken}` }
    });
    data = await res.json();
    const txChallenge = data.challenge;

    // Fail distance to force transaction abort
    res = await fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: txBooking._id,
        nonce: txChallenge.nonce,
        latitude: 23.35,
        longitude: 77.4334,
        accuracy: 10
      })
    });
    data = await res.json();
    assert(res.status === 403, '23. Geofence violation triggers transaction abort');

    const rollbackBooking = await Booking.findById(txBooking._id);
    assert(rollbackBooking.status === 'booked' && !rollbackBooking.checkInTime, '24. Transaction rollback: Booking status remains booked and checkInTime remains empty');

    const rollbackSlot = await Slot.findById(txSlot._id);
    assert(rollbackSlot.status === 'reserved' && !rollbackSlot.currentBookingId, '25. Transaction rollback: Parking slot remains reserved and was NOT marked occupied');

    const unconsumedChallenge = await GateChallenge.findById(txChallenge.id);
    assert(unconsumedChallenge && !unconsumedChallenge.isConsumed, '26. Transaction rollback: Challenge nonce remains unconsumed after aborted transaction');

    // ==============================================================================
    // TEST GROUP 9: Concurrent Requests & Race Condition Prevention
    // ==============================================================================
    console.log('\n--- TEST GROUP 9: Concurrent Requests & Race Condition Prevention ---');

    const concurrentReq1 = fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: txBooking._id,
        nonce: txChallenge.nonce,
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 10
      })
    }).then(r => r.json().then(d => ({ status: r.status, data: d })));

    const concurrentReq2 = fetch(`${BASE_URL}/gate/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: txBooking._id,
        nonce: txChallenge.nonce,
        latitude: 23.23321,
        longitude: 77.43341,
        accuracy: 10
      })
    }).then(r => r.json().then(d => ({ status: r.status, data: d })));

    const [res1, res2] = await Promise.all([concurrentReq1, concurrentReq2]);
    const statuses = [res1.status, res2.status];
    const hasSuccess = statuses.includes(200);
    const hasAtomicRejection = statuses.some(s => s === 400 || s === 409);
    assert(hasSuccess && hasAtomicRejection, '27. Concurrent race condition: exactly ONE request succeeds (HTTP 200) and the other is atomically rejected (HTTP 400/409 Conflict)');

    // ==============================================================================
    // TEST GROUP 10: Primary Customer Direct GPS Smart Entry (No Kiosk Challenge/Nonce)
    // ==============================================================================
    console.log('\n--- TEST GROUP 10: Direct Customer GPS Smart Entry (No Kiosk Challenge Nonce) ---');

    // Provision a new booked reservation for direct GPS entry test
    const directSlot = await Slot.create({
      slotNumber: `DG-${runId.slice(-3)}`,
      venueId: testVenue._id,
      floor: 'Ground',
      section: 'Direct GPS Area',
      type: 'car',
      distanceFromEntrance: 12,
      status: 'reserved'
    });
    cleanupList.slots.push(directSlot._id);

    const directBooking = await Booking.create({
      bookingCode: `APS-DG-${runId}`,
      userId: testUser._id,
      userName: 'Direct GPS Driver',
      userPhone: '+91 99999 88888',
      venueId: testVenue._id,
      slotId: directSlot._id,
      slotNumber: directSlot.slotNumber,
      vehicleNumber: `MP 04 DG ${runId.slice(-4)}`,
      vehicleType: 'car',
      startTime: new Date(),
      endTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      estimatedHours: 2,
      ratePerHour: 40,
      totalAmount: 80,
      paymentStatus: 'paid',
      entryQrData: `APS_DG_ENTRY_${runId}`,
      exitQrData: `APS_DG_EXIT_${runId}`,
      status: 'booked'
    });
    cleanupList.bookings.push(directBooking._id);

    // 28. Direct GPS entry fails when outside geofence (HTTP 403)
    const farDirectRes = await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: directBooking._id,
        latitude: 23.5000, // miles away
        longitude: 77.5000,
        accuracy: 10
      })
    });
    assert(farDirectRes.status === 403, '28. Direct Customer GPS Smart Entry rejected outside geofence (HTTP 403)');

    // 29. Direct GPS entry fails with inaccurate GPS (>150m)
    const inaccurateDirectRes = await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: directBooking._id,
        latitude: entryGate.latitude,
        longitude: entryGate.longitude,
        accuracy: 250
      })
    });
    assert(inaccurateDirectRes.status === 400, '29. Direct Customer GPS Smart Entry rejected with poor accuracy (HTTP 400)');

    // 30. Direct GPS entry succeeds without requiring gate challenge nonce
    const directEntryRes = await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: directBooking._id,
        latitude: entryGate.latitude + 0.0001,
        longitude: entryGate.longitude + 0.0001,
        accuracy: 12
      })
    });
    const directEntryData = await directEntryRes.json();
    assert(directEntryRes.status === 200 && directEntryData.success === true, '30. Direct Customer GPS Smart Entry authorized without gate kiosk challenge or nonce (HTTP 200)');

    // 31. Direct GPS entry updates booking to active with checkInTime and marks slot occupied
    const refreshedDirectBooking = await Booking.findById(directBooking._id);
    const refreshedDirectSlot = await Slot.findById(directSlot._id);
    assert(
      refreshedDirectBooking.status === 'active' &&
      refreshedDirectBooking.checkInTime !== null &&
      refreshedDirectSlot.status === 'occupied' &&
      refreshedDirectSlot.currentBookingId.toString() === directBooking._id.toString(),
      '31. Direct Customer GPS Smart Entry atomic state transition: booking is active with checkInTime, slot is occupied'
    );

    // ==============================================================================
    // TEST GROUP 11: Primary Customer Direct GPS Smart Exit (No Kiosk Challenge/Nonce)
    // ==============================================================================
    console.log('\n--- TEST GROUP 11: Direct Customer GPS Smart Exit (No Kiosk Challenge Nonce) ---');

    // 32. Direct GPS exit fails when outside exit geofence (HTTP 403)
    const farExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: directBooking._id,
        latitude: 23.5000,
        longitude: 77.5000,
        accuracy: 10
      })
    });
    assert(farExitRes.status === 403, '32. Direct Customer GPS Smart Exit rejected outside exit geofence (HTTP 403)');

    // 33. Direct GPS exit fails with inaccurate GPS (>150m)
    const inaccurateExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: directBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 200
      })
    });
    assert(inaccurateExitRes.status === 400, '33. Direct Customer GPS Smart Exit rejected with poor accuracy (HTTP 400)');

    // 34. Direct GPS exit succeeds without requiring gate challenge nonce
    const directExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: directBooking._id,
        latitude: exitGate.latitude + 0.0001,
        longitude: exitGate.longitude + 0.0001,
        accuracy: 12
      })
    });
    const directExitData = await directExitRes.json();
    assert(directExitRes.status === 200 && directExitData.success === true && directExitData.action === 'exit', '34. Direct Customer GPS Smart Exit authorized without gate kiosk challenge or nonce (HTTP 200)');

    // 35. Direct GPS exit completes booking, sets checkOutTime, and releases slot
    const refreshedExitBooking = await Booking.findById(directBooking._id);
    const refreshedExitSlot = await Slot.findById(directSlot._id);
    assert(
      refreshedExitBooking.status === 'completed' &&
      refreshedExitBooking.checkOutTime !== null &&
      refreshedExitSlot.status === 'vacant' &&
      !refreshedExitSlot.currentBookingId,
      '35. Direct Customer GPS Smart Exit atomic state transition: booking completed with checkOutTime, slot released to vacant'
    );

    // 36. Repeated GPS Exit attempt on completed booking is rejected cleanly with HTTP 400
    const repeatedExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: directBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10
      })
    });
    const repeatedExitData = await repeatedExitRes.json();
    assert(
      repeatedExitRes.status === 400 &&
      repeatedExitData.success === false &&
      repeatedExitData.message.includes('already been completed'),
      '36. Repeated GPS Smart Exit attempt on completed booking rejected cleanly with HTTP 400'
    );

    console.log(`\n--- TEST GROUP 12: Secure Demo GPS Simulator ---`);

    // 37. Unauthorized customer cannot query venue gates for simulation
    const unauthGatesRes = await fetch(`${BASE_URL}/gate/venue-gates/${testVenue._id}`);
    assert(unauthGatesRes.status === 401, '37. Unauthorized user cannot access venue gates for GPS simulator (HTTP 401)');

    // 38. Authenticated customer can query venue gates in demo environment
    const authGatesRes = await fetch(`${BASE_URL}/gate/venue-gates/${testVenue._id}`, {
      headers: { 'Authorization': `Bearer ${userToken}` }
    });
    const authGatesData = await authGatesRes.json();
    assert(
      authGatesRes.status === 200 &&
      authGatesData.success === true &&
      authGatesData.demoMode === true &&
      Array.isArray(authGatesData.gates) &&
      authGatesData.gates.length >= 2,
      '38. Authenticated customer can query registered venue gates in demo environment (HTTP 200)'
    );

    // Create a new bike booking to verify simulator supports both car and bike bookings
    const bikeSlot = await Slot.create({
      slotNumber: `S-BIKE-${runId}`,
      venueId: testVenue._id,
      floor: 'Ground',
      section: 'B',
      type: 'bike',
      distanceFromEntrance: 15,
      status: 'vacant'
    });
    cleanupList.slots.push(bikeSlot._id);

    const demoBikeBooking = await Booking.create({
      bookingCode: `APS-BIKE-${runId}`,
      userId: testUser._id,
      userName: testUser.name,
      userPhone: testUser.phone,
      venueId: testVenue._id,
      slotId: bikeSlot._id,
      slotNumber: bikeSlot.slotNumber,
      vehicleNumber: 'MP 04 BK 9999',
      vehicleType: 'bike',
      startTime: new Date(),
      endTime: new Date(Date.now() + 2 * 3600000),
      estimatedHours: 2,
      ratePerHour: 15,
      totalAmount: 30,
      finalAmount: 30,
      paymentStatus: 'paid',
      status: 'booked',
      entryQrData: `ENTRY_QR_${runId}`,
      exitQrData: `EXIT_QR_${runId}`
    });
    cleanupList.bookings.push(demoBikeBooking._id);

    // 39. Simulator rejects arbitrary spoofed coordinates that do not match the selected gate
    const spoofedSimRes = await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: demoBikeBooking._id,
        latitude: 12.9716, // Bangalore coordinates
        longitude: 77.5946,
        accuracy: 10,
        isSimulated: true,
        simulatedGateId: entryGate.gateId
      })
    });
    const spoofedSimData = await spoofedSimRes.json();
    assert(
      spoofedSimRes.status === 400 &&
      spoofedSimData.success === false &&
      spoofedSimData.message.includes('do not match the registered coordinates'),
      '39. Simulator rejects arbitrary coordinates not matching the selected gate (HTTP 400)'
    );

    // 40. Simulator rejects mismatched gate (e.g. exit gate passed for entry)
    const wrongTypeGateRes = await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: demoBikeBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10,
        isSimulated: true,
        simulatedGateId: exitGate.gateId
      })
    });
    assert(
      wrongTypeGateRes.status === 400,
      '40. Simulator rejects exit gate when attempting entry authorization (HTTP 400)'
    );

    // 41. Valid Demo GPS simulation authorizes entry for bike booking
    const validSimEntryRes = await fetch(`${BASE_URL}/gate/customer-gps-entry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: demoBikeBooking._id,
        latitude: entryGate.latitude,
        longitude: entryGate.longitude,
        accuracy: 10,
        isSimulated: true,
        simulatedGateId: entryGate.gateId
      })
    });
    const validSimEntryData = await validSimEntryRes.json();
    assert(
      validSimEntryRes.status === 200 &&
      validSimEntryData.success === true &&
      validSimEntryData.action === 'entry',
      '41. Valid Demo GPS simulation successfully authorizes entry (HTTP 200)'
    );

    // Verify bike booking state transitioned to active and slot is occupied
    const activeBikeBooking = await Booking.findById(demoBikeBooking._id);
    const occupiedBikeSlot = await Slot.findById(bikeSlot._id);
    assert(
      activeBikeBooking.status === 'active' &&
      activeBikeBooking.checkInTime !== null &&
      occupiedBikeSlot.status === 'occupied',
      '42. Simulated entry atomic transition: bike booking is active, slot occupied'
    );

    // 43. Valid Demo GPS simulation authorizes exit
    const validSimExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: demoBikeBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10,
        isSimulated: true,
        simulatedGateId: exitGate.gateId
      })
    });
    const validSimExitData = await validSimExitRes.json();
    assert(
      validSimExitRes.status === 200 &&
      validSimExitData.success === true &&
      validSimExitData.action === 'exit',
      '43. Valid Demo GPS simulation successfully authorizes exit (HTTP 200)'
    );

    // Verify completed status, slot released to vacant, and digital receipt issued
    const completedBikeBooking = await Booking.findById(demoBikeBooking._id);
    const vacantBikeSlot = await Slot.findById(bikeSlot._id);
    assert(
      completedBikeBooking.status === 'completed' &&
      completedBikeBooking.checkOutTime !== null &&
      vacantBikeSlot.status === 'vacant',
      '44. Simulated exit atomic transition: bike booking completed, slot released to vacant'
    );

    // 45. Repeated simulated exit on completed booking is rejected cleanly with HTTP 400
    const repeatedSimExitRes = await fetch(`${BASE_URL}/gate/customer-gps-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        bookingId: demoBikeBooking._id,
        latitude: exitGate.latitude,
        longitude: exitGate.longitude,
        accuracy: 10,
        isSimulated: true,
        simulatedGateId: exitGate.gateId
      })
    });
    assert(
      repeatedSimExitRes.status === 400,
      '45. Repeated simulated exit on completed booking is rejected (HTTP 400)'
    );

    // 46. Production rejection test: verify isLocalDemoEnvironment() rejects simulated GPS requests
    // when configured with production/Atlas database or when demo simulator is disabled
    const { isLocalDemoEnvironment } = await import('../routes/gateRoutes.js');

    // Case A: Production Atlas cluster URI -> MUST return false
    const atlasRejected = isLocalDemoEnvironment({
      host: 'cluster0.mongodb.net',
      dbName: 'aiparkingslot',
      MONGO_URI: 'mongodb+srv://admin:pass@cluster0.mongodb.net/aiparkingslot',
      DEMO_GPS_SIMULATOR_ENABLED: 'true'
    });
    assert(
      atlasRejected === false,
      '46. Production Atlas database rejects simulated GPS requests (always false against Atlas)'
    );

    // Case B: Production environment with demo flag disabled/unset -> MUST return false
    const prodFlagRejected = isLocalDemoEnvironment({
      host: '192.168.1.100',
      dbName: 'aiparkingslot',
      MONGO_URI: 'mongodb://192.168.1.100:27017/aiparkingslot',
      TEST_MONGO_URI: '',
      DEMO_GPS_SIMULATOR_ENABLED: 'false',
      GPS_GATE_TEST_MODE: 'false',
      USE_IN_MEMORY_DB: 'false'
    });
    assert(
      prodFlagRejected === false,
      '47. Production host with demo flag disabled rejects simulated GPS requests'
    );

    console.log(`\n======================================================`);
    console.log(`RESULTS: ${testPassed} Passed, ${testFailed} Failed`);
    console.log(`======================================================\n`);

    if (testFailed > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('\n❌ Unhandled error during test execution:', err);
    process.exitCode = 1;
  } finally {
    console.log('\n🧹 Running robust cleanup of temporary test fixtures...');
    try {
      if (cleanupList.challenges.length > 0) {
        await GateChallenge.deleteMany({ _id: { $in: cleanupList.challenges } });
      }
      if (cleanupList.gates.length > 0) {
        await GateChallenge.deleteMany({ gateId: { $in: cleanupList.gates } });
      }
      if (cleanupList.bookings.length > 0) {
        await Booking.deleteMany({ _id: { $in: cleanupList.bookings } });
      }
      if (cleanupList.gates.length > 0) {
        await Gate.deleteMany({ _id: { $in: cleanupList.gates } });
      }
      if (cleanupList.slots.length > 0) {
        await Slot.deleteMany({ _id: { $in: cleanupList.slots } });
      }
      if (cleanupList.venues.length > 0) {
        await Venue.deleteMany({ _id: { $in: cleanupList.venues } });
      }
      if (cleanupList.users.length > 0) {
        await User.deleteMany({ _id: { $in: cleanupList.users } });
      }
      console.log('✅ Temporary test fixtures cleaned up without altering pre-existing data.');
    } catch (cleanupErr) {
      console.error('⚠️  Error during fixture cleanup:', cleanupErr);
      process.exitCode = 1;
    } finally {
      if (mongoose.connection.readyState !== 0) {
        try {
          await mongoose.disconnect();
          console.log('🔌 Disconnected cleanly from isolated test database.');
        } catch (discErr) {
          console.error('⚠️  Error disconnecting from MongoDB:', discErr);
          process.exitCode = 1;
        }
      }
    }
  }
}

runTests().catch(err => {
  console.error('Fatal unhandled error outside test runner:', err);
  process.exitCode = 1;
});
