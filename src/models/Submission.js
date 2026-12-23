import mongoose from 'mongoose';

// One student's answer sheet in one test.
const schema = new mongoose.Schema(
  {
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true },
    number: { type: Number, required: true },
    pages: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Page' }],
  },
  { timestamps: true },
);
schema.index({ test: 1, number: 1 }, { unique: true });

schema.methods.toPublic = function toPublic() {
  return { id: this.id, number: this.number, pages: this.pages.map(String) };
};

export const Submission = mongoose.model('Submission', schema);
