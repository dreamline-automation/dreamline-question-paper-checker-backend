import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['admin', 'teacher'], default: 'teacher' },
    status: { type: String, enum: ['pending', 'approved', 'blocked'], default: 'pending' },
  },
  { timestamps: true },
);

schema.methods.toPublic = function toPublic() {
  return {
    id: this.id,
    name: this.name,
    email: this.email,
    role: this.role,
    status: this.status,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.model('User', schema);
