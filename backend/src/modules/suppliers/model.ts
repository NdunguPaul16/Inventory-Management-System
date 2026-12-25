import { Schema, model, type Types } from 'mongoose';

export interface SupplierDoc {
  _id: Types.ObjectId;
  name: string;
  nameKey: string;
  legalName?: string;
  contactName?: string;
  email?: string;
  emailKey?: string;
  phone?: string;
  phoneKey?: string;
  address?: string;
  kraPin?: string;
  kraPinNormalized?: string;
  supportedCurrencies: string[];
  paymentTermsDays: number;
  notes?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const supplierSchema = new Schema<SupplierDoc>(
  {
    name: { type: String, required: true, trim: true },
    nameKey: { type: String, required: true },
    legalName: { type: String, trim: true },
    contactName: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    emailKey: String,
    phone: { type: String, trim: true },
    phoneKey: String,
    address: { type: String, trim: true },
    kraPin: String,
    kraPinNormalized: String,
    supportedCurrencies: { type: [String], required: true },
    paymentTermsDays: { type: Number, required: true, default: 0 },
    notes: { type: String, trim: true },
    isActive: { type: Boolean, required: true, default: true },
  },
  { collection: 'suppliers', timestamps: true },
);

supplierSchema.index({ nameKey: 1, _id: 1 });
supplierSchema.index({ isActive: 1, nameKey: 1, _id: 1 });
supplierSchema.index(
  { kraPinNormalized: 1 },
  { unique: true, partialFilterExpression: { kraPinNormalized: { $type: 'string' } } },
);
supplierSchema.index({ emailKey: 1, _id: 1 });
supplierSchema.index({ phoneKey: 1, _id: 1 });

export const Supplier = model<SupplierDoc>('Supplier', supplierSchema);
