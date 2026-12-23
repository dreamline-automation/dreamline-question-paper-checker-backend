import mongoose from 'mongoose';

// Values from users can never be treated as database commands.
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', 'throw');

export async function connectDb(uri, dbName = 'dreamline_paper_checker') {
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10_000 });
  // Build unique indexes before accepting requests.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}
