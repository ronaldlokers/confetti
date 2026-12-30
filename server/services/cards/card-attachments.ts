import { randomUUID } from 'node:crypto'
import { and, desc, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardAttachment, cardAttachmentContent } from '#server/database/schema/card-attachment'
import { domainEvent } from '#server/database/schema/domain-event'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import type { Attachment } from '#shared/contracts/attachment'
import { cardKeySchema } from '#shared/contracts/card'

export class AttachmentError extends Error {
  constructor(public status: 404 | 409, message: string) {
    super(message)
    this.name = 'AttachmentError'
  }
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

async function findCard(database: Pick<Database, 'select'>, userId: string, key: string, minimum: 'viewer' | 'member') {
  if (!cardKeySchema.safeParse(key).success) throw new AttachmentError(404, 'Card not found')
  const separator = key.lastIndexOf('-')
  const project = await requireProjectRole(database, userId, { prefix: key.slice(0, separator) }, minimum)
  if (!project) throw new AttachmentError(404, 'Card not found')
  const [found] = await database.select({ id: card.id, projectId: card.projectId, archivedAt: card.archivedAt }).from(card)
    .where(and(eq(card.projectId, project.id), eq(card.number, Number(key.slice(separator + 1)))))
  if (!found) throw new AttachmentError(404, 'Card not found')
  return found
}

const columns = {
  id: cardAttachment.id,
  name: cardAttachment.name,
  size: cardAttachment.size,
  createdAt: cardAttachment.createdAt,
  uploadedBy: { id: user.id, name: user.name }
}

const respond = <T extends { createdAt: Date }>(row: T) => ({ ...row, createdAt: row.createdAt.toISOString() })

/** For the upload route: refuses someone who may not attach before it reads 10 MB. */
export async function assertCanAttach(database: Pick<Database, 'select'>, userId: string, key: string) {
  await findCard(database, userId, key, 'member')
}

/** Newest first. */
export async function listAttachments(database: Pick<Database, 'select'>, userId: string, key: string): Promise<Attachment[]> {
  const found = await findCard(database, userId, key, 'viewer')
  const rows = await database.select(columns).from(cardAttachment)
    .innerJoin(user, eq(cardAttachment.uploadedBy, user.id))
    .where(eq(cardAttachment.cardId, found.id))
    .orderBy(desc(cardAttachment.createdAt), desc(cardAttachment.id))
  return rows.map(respond)
}

/** A writable card under the project lock, then `change`, then one event with the name it returns. */
function write<T extends { name: string }>(database: Pick<Database, 'transaction'>, userId: string, key: string, action: 'added' | 'deleted', change: (transaction: Transaction, cardId: string) => Promise<T>) {
  return database.transaction(async (transaction) => {
    const { projectId } = await findCard(transaction, userId, key, 'member')
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)
    await assertProjectNotArchived(transaction, projectId)
    // Read again under the lock: the card may have been archived or deleted meanwhile.
    const found = await findCard(transaction, userId, key, 'member')
    if (found.archivedAt) throw new AttachmentError(409, 'Card is archived')
    const result = await change(transaction, found.id)
    await transaction.insert(domainEvent).values({
      id: randomUUID(),
      actorId: userId,
      projectId,
      aggregateId: found.id,
      aggregateType: 'card',
      version: 1,
      type: 'card.attachment.changed',
      payload: { key, action, name: result.name },
      occurredAt: new Date()
    })
    return result
  })
}

export async function addAttachment(database: Pick<Database, 'transaction'>, userId: string, key: string, name: string, content: Buffer): Promise<Attachment> {
  return write(database, userId, key, 'added', async (transaction, cardId) => {
    const [added] = await transaction.insert(cardAttachment).values({ cardId, name, size: content.length, uploadedBy: userId }).returning({ id: cardAttachment.id })
    await transaction.insert(cardAttachmentContent).values({ attachmentId: added!.id, content })
    const [row] = await transaction.select(columns).from(cardAttachment)
      .innerJoin(user, eq(cardAttachment.uploadedBy, user.id))
      .where(eq(cardAttachment.id, added!.id))
    return respond(row!)
  })
}

export async function readAttachment(database: Pick<Database, 'select'>, userId: string, key: string, id: string) {
  const found = await findCard(database, userId, key, 'viewer')
  const [file] = await database.select({ name: cardAttachment.name, content: cardAttachmentContent.content }).from(cardAttachment)
    .innerJoin(cardAttachmentContent, eq(cardAttachmentContent.attachmentId, cardAttachment.id))
    .where(and(eq(cardAttachment.id, id), eq(cardAttachment.cardId, found.id)))
  if (!file) throw new AttachmentError(404, 'Attachment not found')
  return file
}

export async function deleteAttachment(database: Pick<Database, 'transaction'>, userId: string, key: string, id: string) {
  await write(database, userId, key, 'deleted', async (transaction, cardId) => {
    const [deleted] = await transaction.delete(cardAttachment)
      .where(and(eq(cardAttachment.id, id), eq(cardAttachment.cardId, cardId)))
      .returning({ name: cardAttachment.name })
    if (!deleted) throw new AttachmentError(404, 'Attachment not found')
    return deleted
  })
}
