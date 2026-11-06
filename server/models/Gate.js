import mongoose from 'mongoose';

const gateSchema = new mongoose.Schema({
  gateId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    uppercase: true
  },
  venueId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Venue',
    required: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  type: {
    type: String,
    enum: ['entry', 'exit'],
    required: true
  },
  latitude: {
    type: Number,
    required: true,
    min: -90,
    max: 90
  },
  longitude: {
    type: Number,
    required: true,
    min: -180,
    max: 180
  },
  radiusMeters: {
    type: Number,
    default: 100,
    min: 10,
    max: 1000
  },
  credentialHash: {
    type: String,
    required: true,
    select: false
  },
  isActive: {
    type: Boolean,
    default: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

gateSchema.index({ venueId: 1, type: 1 });

export default mongoose.model('Gate', gateSchema);
