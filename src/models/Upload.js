import mongoose from 'mongoose';

export const KINDS = ['paper', 'key', 'answers'];

// One file sent by a teacher. The original is saved first, then turned into pages in the background.
const schema = new mongoose.Schema(
  {
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true, index: true },
    kind: { type: String, enum: KINDS, required: true },
    name: { type: String, required: true },
    fileType: { type: String, enum: ['pdf', 'image'], required: true },
    original: { type: mongoose.Schema.Types.ObjectId, required: true },
    position: { type: Number, required: true },
    startsStudent: { type: Boolean, default: false },
    status: { type: String, enum: ['waiting', 'working', 'done', 'failed'], default: 'waiting' },
    message: String,
    pageCount: Number,
    pagesDone: { type: Number, default: 0 },
    tries: { type: Number, default: 0 },
    availableAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true },
);
schema.index({ status: 1, availableAt: 1 });

schema.methods.toPublic = function toPublic() {
  return {
    id: this.id,
    kind: this.kind,
    name: this.name,
    status: this.status,
    message: this.message,
    pageCount: this.pageCount,
    pagesDone: this.pagesDone,
  };
};

export const Upload = mongoose.model('Upload', schema);
