import mongoose from 'mongoose';

// Only a hash of the cookie is stored, so a leaked database cannot be used to log in.
const schema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

export const Session = mongoose.model('Session', schema);
