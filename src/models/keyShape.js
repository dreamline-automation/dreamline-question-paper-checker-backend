// The questions, correct answers and marks of a test.
export const questionShape = {
  _id: false,
  id: { type: String, required: true }, // q1, q2, ... stays the same when the label is edited
  label: { type: String, required: true },
  text: { type: String, default: '' },
  maxMarks: { type: Number, default: null },
  answer: { type: String, default: '' },
  marking: { type: String, default: '' },
};
export const choiceShape = {
  _id: false,
  choose: { type: Number, required: true },
  options: { type: [[String]], required: true }, // each option is a list of question ids
};
