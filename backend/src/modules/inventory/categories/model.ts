import { Schema, model, type InferSchemaType } from 'mongoose';

// Provisioned explicitly. Importing the API must never migrate an existing database.
const categorySchema = new Schema(
  {
    name: { type: String, required: true },
    nameKey: { type: String, required: true },
    description: { type: String, default: '' },
    isActive: { type: Boolean, default: true, required: true },
    version: { type: Number, default: 0, required: true },
    // Touch this document for assignment without invalidating an editor's version.
    assignmentRevision: { type: Number, default: 0, required: true },
  },
  {
    collection: 'categories',
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
    versionKey: false,
  },
);
categorySchema.index({ nameKey: 1 }, { unique: true, name: 'category_name_key' });
export type CategoryDoc = InferSchemaType<typeof categorySchema>;
export const Category = model('Category', categorySchema);
