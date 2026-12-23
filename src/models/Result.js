import mongoose from 'mongoose';

const plain = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
// Class, subject, test number, name and roll number say which student and test this is.
export const studentKey = (d) => JSON.stringify([d.className, d.subject, d.testNumber, d.name, d.rollNo].map(plain));

// The approved result of one student in one test. It is a full copy, so it stays correct
// after the uploaded pages are deleted.
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'Test', required: true },
    submission: { type: mongoose.Schema.Types.ObjectId, ref: 'Submission', required: true },
    // Class, subject, test number, name and roll number: one result per student per test,
    // even when the test is deleted and made again.
    studentKey: { type: String, required: true },
    name: { type: String, required: true },
    rollNo: { type: String, default: '' },
    className: { type: String, required: true },
    subject: { type: String, required: true },
    testNumber: { type: String, required: true },
    total: { type: Number, required: true },
    maximum: { type: Number, required: true },
    percentage: { type: Number, required: true },
    topics: [{ _id: false, topic: String, marks: Number, maxMarks: Number }],
    rows: [{
      _id: false,
      label: String,
      maxMarks: Number,
      marks: Number,
      status: { type: String, enum: ['counted', 'notAttempted', 'extra', 'notNeeded'] },
      mistake: String,
      correctMethod: String,
      feedback: String,
    }],
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    approvedAt: { type: Date, required: true },
    sheetSaved: { type: Boolean, default: false }, // is this version in the Google Sheet?
  },
  { timestamps: true },
);
schema.index({ owner: 1, studentKey: 1 }, { unique: true });
schema.index({ sheetSaved: 1, approvedAt: 1 });
schema.index({ submission: 1 }, { unique: true });
schema.index({ owner: 1, approvedAt: -1 });

schema.methods.toPublic = function toPublic() {
  const { id, name, rollNo, className, subject, testNumber, total, maximum, percentage, approvedAt } = this;
  return { id, name, rollNo, className, subject, testNumber, total, maximum, percentage, approvedAt };
};

export const Result = mongoose.model('Result', schema);
