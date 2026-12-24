import mongoose from 'mongoose';
import { KINDS } from './Upload.js';

const schema = new mongoose.Schema({
  test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true },
  kind: { type: String, enum: KINDS, required: true },
  upload: { type: mongoose.Schema.Types.ObjectId, ref: 'Upload', required: true },
  uploadPage: { type: Number, required: true },
  image: { type: mongoose.Schema.Types.ObjectId, required: true },
  thumb: { type: mongoose.Schema.Types.ObjectId, required: true },
  order: { type: Number, required: true },
  rotation: { type: Number, enum: [0, 90, 180, 270], default: 0 },
  startsStudent: { type: Boolean, default: false },
  // The last three are found only on older pages; nothing sets them any more.
  warnings: [{ type: String, enum: ['blurred', 'dark', 'small', 'blank', 'unclear', 'cut', 'sideways'] }],
  expiresAt: { type: Date, required: true, index: true },
});
schema.index({ test: 1, kind: 1, order: 1 });
schema.index({ upload: 1, uploadPage: 1 }, { unique: true }); // the same page can never be added twice

schema.methods.toPublic = function toPublic() {
  return {
    id: this.id,
    kind: this.kind,
    rotation: this.rotation,
    startsStudent: this.startsStudent,
    warnings: this.warnings,
  };
};

export const Page = mongoose.model('Page', schema);
