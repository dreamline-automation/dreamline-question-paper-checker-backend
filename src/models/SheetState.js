import mongoose from 'mongoose';

// One record only: who is updating the Google Sheet now, and when to try again after a problem.
const schema = new mongoose.Schema({
  _id: { type: String, default: 'sheet' },
  busyUntil: { type: Date, default: new Date(0) },
  nextAt: { type: Date, default: new Date(0) },
  tries: { type: Number, default: 0 },
  error: String,
});

export const SheetState = mongoose.model('SheetState', schema);
