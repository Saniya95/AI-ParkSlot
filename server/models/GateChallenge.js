import mongoose from 'mongoose';

const gateChallengeSchema = new mongoose.Schema({
  gateId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Gate',
    required: true
  },
  venueId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Venue',
    required: true
  },
  type: {
    type: String,
    enum: ['entry', 'exit'],
    required: true
  },
  nonceHash: {
    type: String,
    required: true,
    index: true
  },
  expiresAt: {
    type: Date,
    required: true
  },
  isConsumed: {
    type: Boolean,
    default: false,
    index: true
  },
  consumedAt: {
    type: Date
  },
  consumedByBookingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Booking'
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// TTL index for automatic cleanup of expired challenges by MongoDB (60s grace buffer to protect in-flight requests)
gateChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 });
gateChallengeSchema.index({ nonceHash: 1, isConsumed: 1 });

export default mongoose.model('GateChallenge', gateChallengeSchema);

