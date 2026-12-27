import mongoose, { Document, Schema } from 'mongoose';

export type MessageDeliveryStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
export type MessageTransport = 'internet' | 'wifi-direct' | 'bluetooth';

export interface IMessageAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface IMessageReplyTo {
  messageId: string;
  senderVmnId: string;
  preview: string;
}

export interface IMessage extends Document {
  messageId: string;
  conversationId: string;
  senderVmnId: string;
  recipientVmnId: string;
  messageType: 'text' | 'e2ee' | 'system' | 'file-meta' | 'attachment' | 'sticker';
  encryptedPayload: string;
  iv?: string;
  attachment?: IMessageAttachment;
  replyTo?: IMessageReplyTo;
  forwardedFrom?: string;
  reactions?: Array<{ emoji: string; byVmnId: string }>;
  payloadSizeBytes: number;
  status: MessageDeliveryStatus;
  transport: MessageTransport;
  retryCount: number;
  clientCreatedAt: Date;
  deliveredAt?: Date;
  readAt?: Date;
  editedAt?: Date;
  deletedForEveryone?: boolean;
  pinned?: boolean;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MessageSchema = new Schema<IMessage>(
  {
    messageId: { type: String, required: true, unique: true, index: true },
    conversationId: { type: String, required: true, index: true },
    senderVmnId: { type: String, required: true, index: true },
    recipientVmnId: { type: String, required: true, index: true },
    messageType: {
      type: String,
      enum: ['text', 'e2ee', 'system', 'file-meta', 'attachment', 'sticker'],
      default: 'text',
    },
    encryptedPayload: { type: String, required: true },
    iv: { type: String },
    attachment: {
      fileName: { type: String },
      mimeType: { type: String },
      sizeBytes: { type: Number },
      dataUrl: { type: String },
    },
    replyTo: {
      messageId: { type: String },
      senderVmnId: { type: String },
      preview: { type: String },
    },
    forwardedFrom: { type: String },
    reactions: [
      {
        emoji: { type: String, maxlength: 8 },
        byVmnId: { type: String },
      },
    ],
    payloadSizeBytes: { type: Number, required: true, default: 0 },
    status: {
      type: String,
      enum: ['queued', 'sent', 'delivered', 'read', 'failed'],
      default: 'queued',
      index: true,
    },
    transport: {
      type: String,
      enum: ['internet', 'wifi-direct', 'bluetooth'],
      default: 'internet',
    },
    retryCount: { type: Number, default: 0 },
    clientCreatedAt: { type: Date, required: true },
    deliveredAt: { type: Date },
    readAt: { type: Date },
    editedAt: { type: Date },
    deletedForEveryone: { type: Boolean, default: false },
    pinned: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

MessageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
MessageSchema.index({ recipientVmnId: 1, status: 1 });
MessageSchema.index({ conversationId: 1, clientCreatedAt: 1 });

export const Message = mongoose.model<IMessage>('Message', MessageSchema);

