import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    className: { type: String, required: true },
    subject: { type: String, required: true },
    testNumber: { type: String, required: true },
    uploadCount: { type: Number, default: 0 }, // gives every upload its place in the page order
    studentsConfirmed: { type: Boolean, default: false },
  },
  { timestamps: true },
);
schema.index({ owner: 1, className: 1, subject: 1, testNumber: 1 }, { unique: true });

schema.methods.toPublic = function toPublic() {
  return {
    id: this.id,
    className: this.className,
    subject: this.subject,
    testNumber: this.testNumber,
    studentsConfirmed: this.studentsConfirmed,
    createdAt: this.createdAt,
  };
};

export const Test = mongoose.model('Test', schema);
