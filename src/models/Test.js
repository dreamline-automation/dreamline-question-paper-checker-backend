import mongoose from 'mongoose';
import { choiceShape, questionShape } from './keyShape.js';

const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    className: { type: String, required: true },
    subject: { type: String, required: true },
    testNumber: { type: String, required: true },
    uploadCount: { type: Number, default: 0 }, // gives every upload its place in the page order
    studentsConfirmed: { type: Boolean, default: false },
    // What was read from the paper and key, with the teacher's changes. Not used for checking until confirmed.
    paper: {
      type: new mongoose.Schema({
        extract: mongoose.Schema.Types.Mixed, // first half of the reading, kept so it can continue after an error
        ready: Boolean,
        printedTotal: Number,
        questions: [{ ...questionShape, issues: [String] }],
        choices: [choiceShape],
      }, { _id: false }),
    },
    // The confirmed copy. Only this is used for checking.
    key: { type: new mongoose.Schema({ questions: [questionShape], choices: [choiceShape] }, { _id: false }) },
    keyConfirmed: { type: Boolean, default: false },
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
    keyConfirmed: this.keyConfirmed,
    studentsConfirmed: this.studentsConfirmed,
    createdAt: this.createdAt,
  };
};

export const Test = mongoose.model('Test', schema);
