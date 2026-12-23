import mongoose from 'mongoose';

// Counts signup/login attempts. Kept in the database so a restart does not reset the limits.
const schema = new mongoose.Schema({
  _id: String,
  count: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

export const Attempt = mongoose.model('Attempt', schema);
