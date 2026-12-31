import { Schema, model, type Types, type ClientSession } from 'mongoose';

export interface SessionDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  // The first session is its own root. Only rotated successors need this field.
  familyId?: Types.ObjectId;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const sessionSchema = new Schema<SessionDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    tokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    familyId: Schema.Types.ObjectId,
    revokedAt: Date,
  },
  { collection: 'sessions', timestamps: true },
);
sessionSchema.index({ userId: 1, expiresAt: 1 });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = model<SessionDoc>('Session', sessionSchema);

export async function revokeUserSessions(userId: string, session: ClientSession) {
  await Session.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { session },
  );
}
