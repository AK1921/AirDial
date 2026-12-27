import { openDB, IDBPDatabase } from 'idb';
import { InAppNotification, LocalRecordingItem, MessageItem } from '../types/vmn';

const DB_NAME = 'vmn_offline_db';
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('messages')) {
          const msgStore = db.createObjectStore('messages', { keyPath: 'messageId' });
          msgStore.createIndex('by_conversation', 'conversationId');
          msgStore.createIndex('by_status', 'status');
        }
        if (!db.objectStoreNames.contains('recordings')) {
          const recStore = db.createObjectStore('recordings', { keyPath: 'recordingId' });
          recStore.createIndex('by_created', 'createdAt');
        }
        if (!db.objectStoreNames.contains('notifications')) {
          db.createObjectStore('notifications', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meeting_artifacts')) {
          db.createObjectStore('meeting_artifacts', { keyPath: 'callId' });
        }
      },
    });
  }
  return dbPromise;
}

export async function saveLocalMessage(msg: MessageItem): Promise<void> {
  const db = await getDb();
  await db.put('messages', msg);
  await pruneOldOfflineMessages(db);
}

async function pruneOldOfflineMessages(db: IDBPDatabase, maxStored = 2000): Promise<void> {
  try {
    const count = await db.count('messages');
    if (count <= maxStored) return;
    const all = (await db.getAll('messages')) as MessageItem[];
    const prunable = all
      .filter((m) => m.status !== 'pending' && m.status !== 'queued')
      .sort((a, b) => a.clientCreatedAt.localeCompare(b.clientCreatedAt));
    const toDelete = count - maxStored;
    for (let i = 0; i < Math.min(toDelete, prunable.length); i++) {
      await db.delete('messages', prunable[i].messageId);
    }
  } catch {
    // Non-fatal cleanup error
  }
}

export async function getConversationMessages(conversationId: string): Promise<MessageItem[]> {
  const db = await getDb();
  const list = (await db.getAllFromIndex(
    'messages',
    'by_conversation',
    conversationId
  )) as MessageItem[];
  return list.sort((a, b) => a.clientCreatedAt.localeCompare(b.clientCreatedAt));
}

export async function getQueuedMessages(senderVmnId?: string): Promise<MessageItem[]> {
  const db = await getDb();
  const pending = (await db.getAllFromIndex('messages', 'by_status', 'pending')) as MessageItem[];
  const queued = (await db.getAllFromIndex('messages', 'by_status', 'queued')) as MessageItem[];
  return [...pending, ...queued]
    .filter(msg => !senderVmnId || msg.senderVmnId === senderVmnId)
    .sort((a, b) => a.clientCreatedAt.localeCompare(b.clientCreatedAt));
}

export async function updateLocalMessageStatus(
  messageId: string,
  status: MessageItem['status']
): Promise<void> {
  const db = await getDb();
  const existing = (await db.get('messages', messageId)) as MessageItem | undefined;
  if (existing) {
    existing.status = status;
    await db.put('messages', existing);
  }
}

export async function patchLocalMessage(
  messageId: string,
  patch: Partial<MessageItem>
): Promise<void> {
  const db = await getDb();
  const existing = (await db.get('messages', messageId)) as MessageItem | undefined;
  if (existing) {
    await db.put('messages', { ...existing, ...patch });
  }
}

export async function saveRecordingMeta(
  rec: LocalRecordingItem & { blob?: Blob }
): Promise<void> {
  const db = await getDb();
  await db.put('recordings', rec);
}

export async function getLocalRecordings(): Promise<Array<LocalRecordingItem & { blob?: Blob }>> {
  const db = await getDb();
  const all = (await db.getAll('recordings')) as Array<LocalRecordingItem & { blob?: Blob }>;
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteLocalRecording(recordingId: string): Promise<void> {
  const db = await getDb();
  await db.delete('recordings', recordingId);
}

export async function saveNotification(item: InAppNotification): Promise<void> {
  const db = await getDb();
  await db.put('notifications', item);
}

export async function getNotifications(): Promise<InAppNotification[]> {
  const db = await getDb();
  const list = (await db.getAll('notifications')) as InAppNotification[];
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function markAllNotificationsRead(): Promise<void> {
  const db = await getDb();
  const list = (await db.getAll('notifications')) as InAppNotification[];
  for (const n of list) {
    if (!n.read) {
      n.read = true;
      await db.put('notifications', n);
    }
  }
}

export interface LocalMeetingArtifact {
  callId: string;
  notes: string;
  summary?: string;
  transcriptSegments: Array<{
    id: string;
    speakerLabel: string;
    text: string;
    timestampMs: number;
    createdAt: string;
  }>;
  updatedAt: string;
}

export async function saveMeetingArtifactLocal(artifact: LocalMeetingArtifact): Promise<void> {
  const db = await getDb();
  await db.put('meeting_artifacts', artifact);
}

export async function getMeetingArtifactLocal(callId: string): Promise<LocalMeetingArtifact | undefined> {
  const db = await getDb();
  return (await db.get('meeting_artifacts', callId)) as LocalMeetingArtifact | undefined;
}

