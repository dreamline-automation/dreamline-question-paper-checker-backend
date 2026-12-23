import mongoose from 'mongoose';

// The cost of every request to the checking service.
const schema = new mongoose.Schema(
  {
    month: { type: String, required: true, index: true }, // for example 2026-12
    purpose: { type: String, required: true },
    model: { type: String, required: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test' },
    submission: { type: mongoose.Schema.Types.ObjectId, ref: 'Submission' },
    inputTokens: Number,
    cacheWriteTokens: Number,
    cacheReadTokens: Number,
    outputTokens: Number,
    result: String,
    costUsd: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const Usage = mongoose.model('Usage', schema);
