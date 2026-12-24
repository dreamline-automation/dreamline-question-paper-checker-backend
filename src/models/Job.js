import mongoose from 'mongoose';

// One piece of checking work. "key" makes sure the same work can never run twice at once.
const schema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    type: { type: String, enum: ['readPaper', 'readSheets' /* old, no longer started */, 'checkStudent'], required: true },
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true, index: true },
    submission: { type: mongoose.Schema.Types.ObjectId, ref: 'Submission' },
    status: { type: String, enum: ['waiting', 'working', 'done', 'failed'], default: 'waiting' },
    availableAt: { type: Date, default: Date.now },
    crashes: { type: Number, default: 0 },
    error: String, // a short code, see services/checkErrors.js
  },
  { timestamps: true },
);
schema.index({ status: 1, availableAt: 1 });

export const Job = mongoose.model('Job', schema);
