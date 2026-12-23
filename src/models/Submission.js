import mongoose from 'mongoose';

const attempt = {
  _id: false,
  page: Number,
  position: Number,
  crossedOut: Boolean,
  readable: { type: String, enum: ['yes', 'partly', 'no'] },
  work: String,
  steps: [{ _id: false, step: String, outOf: Number, marks: Number, reason: String }],
  mistake: String,
  correctMethod: String,
  feedback: String,
  reviewReason: String,
};

// One student's answer sheet in one test.
const schema = new mongoose.Schema(
  {
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true },
    number: { type: Number, required: true },
    pages: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Page' }],
    pagesKey: String, // page ids with rotation: tells whether this student's pages changed
    details: { name: String, className: String, subject: String, testNumber: String },
    answers: [{ _id: false, questionId: { type: String, required: true }, topic: String, attempts: [attempt] }],
    unmatched: [{ _id: false, page: Number, note: String }],
    // The teacher's changes. The first checking above is never overwritten.
    reviews: [{
      _id: false,
      questionId: { type: String, required: true },
      picked: Number, // which answer counts when there are several
      preferred: Boolean, // count this choice question instead of another one
      marks: Number,
      mistake: String,
      correctMethod: String,
      feedback: String,
      reviewed: Boolean,
    }],
    confirmedDetails: {
      type: new mongoose.Schema({ name: String, rollNo: String, className: String, subject: String, testNumber: String }, { _id: false }),
    },
    approvedAt: Date,
  },
  { timestamps: true, optimisticConcurrency: true },
);
schema.index({ test: 1, number: 1 }, { unique: true });

schema.methods.toPublic = function toPublic() {
  const { name, className, subject, testNumber } = this.details ?? {};
  return { id: this.id, number: this.number, pages: this.pages.map(String), details: { name, className, subject, testNumber } };
};

export const Submission = mongoose.model('Submission', schema);
