import mongoose from 'mongoose';

const receiptSchema = new mongoose.Schema({
  receiptNumber: { 
    type: String, 
    required: true, 
    unique: true, 
    uppercase: true, 
    trim: true, 
    index: true 
  },
  bookingId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Booking', 
    required: true, 
    index: true 
  },
  bookingCode: { 
    type: String, 
    required: true, 
    trim: true, 
    index: true 
  },
  userId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true, 
    index: true 
  },
  userName: { type: String, required: true },
  userPhone: { type: String, default: '' },
  vehicleNumber: { type: String, required: true, uppercase: true, trim: true },
  vehicleType: { type: String, default: 'car' },
  venueId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Venue', 
    required: true 
  },
  venueName: { type: String, required: true },
  venueAddress: { type: String, default: '' },
  slotId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Slot' 
  },
  slotNumber: { type: String, required: true },
  checkInTime: { type: Date, required: true },
  checkOutTime: { type: Date, default: null },
  reservedHours: { type: Number, required: true },
  actualHours: { type: Number, required: true },
  ratePerHour: { type: Number, required: true },
  gracePeriodMinutes: { type: Number, default: 30 },
  baseAmount: { type: Number, default: 0 },
  advancePaid: { type: Number, required: true },
  overtimeFee: { type: Number, default: 0 },
  totalPaid: { type: Number, required: true },
  paymentStatus: { 
    type: String, 
    enum: ['paid', 'settled', 'pending', 'failed', 'refunded'], 
    default: 'settled' 
  },
  paymentMethod: { type: String, default: 'RAZORPAY' },
  transactionRef: { type: String, required: true },
  verificationToken: { 
    type: String, 
    required: true, 
    unique: true, 
    index: true 
  },
  qrPayload: { type: String, required: true },
  qrImage: { type: String, default: '' },
  status: { 
    type: String, 
    enum: ['valid', 'used', 'revoked', 'expired'], 
    default: 'valid', 
    index: true 
  },
  exitCleared: { type: Boolean, default: false },
  exitClearedAt: { type: Date, default: null },
  verifiedBy: { type: String, default: '' },
  verifiedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true }
});

receiptSchema.index({ venueId: 1, createdAt: -1 });
receiptSchema.index({ vehicleNumber: 1, status: 1 });

export default mongoose.model('Receipt', receiptSchema);
