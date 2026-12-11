/**
 * Database schema (PostgreSQL). Money is numeric(12,2); timestamps are timestamptz.
 * Sequences, the audit_log write-protection trigger and the receipt counter are created
 * in the hand-written migration drizzle/0001_integrity.sql.
 */
import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  char,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const money = (name: string) => numeric(name, { precision: 12, scale: 2 });
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const roleEnum = pgEnum('role', ['boss', 'staff', 'finance', 'agent']);
export const currencyEnum = pgEnum('currency', ['RM', 'RMB']);
export const productStatusEnum = pgEnum('product_status', ['active', 'compliance_review', 'not_offered']);
export const orderSourceEnum = pgEnum('order_source', ['app', 'import']);
export const paymentKindEnum = pgEnum('payment_kind', ['deposit', 'balance', 'refund', 'reversal']);
export const messageDirectionEnum = pgEnum('message_direction', ['customer', 'staff']);
export const qaStatusEnum = pgEnum('qa_status', ['suggested', 'approved', 'rejected']);
export const escalationKindEnum = pgEnum('escalation_kind', [
  'manual',
  'compliance',
  'not_offered',
  'no_price',
  'below_price',
  'discount_limit',
  'negative_profit',
  'refund',
  'ai_flag',
  'complaint',
]);
export const escalationStatusEnum = pgEnum('escalation_status', [
  'open',
  'approved',
  'rejected',
  'approved_with_change',
  'call_me',
]);
export const partyTypeEnum = pgEnum('party_type', ['agent', 'supplier']);
export const settlementStatusEnum = pgEnum('settlement_status', ['open', 'agreed', 'paid']);
export const tokenPurposeEnum = pgEnum('token_purpose', ['password_reset', 'telegram_link']);

export const files = pgTable('files', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  ownerUserId: integer('owner_user_id'),
  mime: varchar('mime', { length: 100 }).notNull(),
  size: integer('size').notNull(),
  bytes: bytea('bytes').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const users = pgTable(
  'users',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    username: varchar('username', { length: 50 }).notNull(),
    email: varchar('email', { length: 200 }),
    passwordHash: text('password_hash'),
    role: roleEnum('role').notNull(),
    staffName: text('staff_name'),
    agentId: integer('agent_id'),
    telegramChatId: text('telegram_chat_id'),
    toneSignoff: text('tone_signoff'),
    active: boolean('active').notNull().default(true),
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: ts('locked_until'),
    lastLoginAt: ts('last_login_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_username_uq').on(sql`lower(${t.username})`),
    uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
    uniqueIndex('users_staff_name_uq').on(t.staffName),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tokenHash: char('token_hash', { length: 64 }).notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

export const authTokens = pgTable(
  'auth_tokens',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tokenHash: char('token_hash', { length: 64 }).notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: tokenPurposeEnum('purpose').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('auth_tokens_hash_uq').on(t.tokenHash)],
);

export const agents = pgTable(
  'agents',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('agents_name_uq').on(t.name)],
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('suppliers_name_uq').on(t.name)],
);

export const customers = pgTable(
  'customers',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    passportLast4: char('passport_last4', { length: 4 }),
    nationality: text('nationality'),
    contact: text('contact'),
    currentPass: text('current_pass'),
    passExpiry: date('pass_expiry'),
    ownerUserId: integer('owner_user_id').references(() => users.id),
    erasedAt: ts('erased_at'),
    importKey: text('import_key'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('customers_owner_idx').on(t.ownerUserId),
    index('customers_name_idx').on(t.name),
    uniqueIndex('customers_import_key_uq').on(t.importKey),
  ],
);

export const products = pgTable(
  'products',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    code: text('code'),
    category: text('category'),
    currency: currencyEnum('currency').notNull().default('RM'),
    approvedPrice: money('approved_price'),
    referencePrice: money('reference_price'),
    referenceCost: money('reference_cost'),
    status: productStatusEnum('status').notNull().default('active'),
    documentsTemplate: jsonb('documents_template').$type<string[]>().notNull().default([]),
    processingTime: text('processing_time'),
    conditions: text('conditions'),
    notes: text('notes'),
    mergedIntoId: integer('merged_into_id'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    updatedBy: integer('updated_by'),
  },
  (t) => [uniqueIndex('products_name_uq').on(t.name)],
);

export const priceHistory = pgTable('price_history', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  productId: integer('product_id')
    .notNull()
    .references(() => products.id),
  oldPrice: money('old_price'),
  newPrice: money('new_price'),
  oldStatus: productStatusEnum('old_status'),
  newStatus: productStatusEnum('new_status'),
  changedBy: integer('changed_by'),
  changedAt: ts('changed_at').notNull().defaultNow(),
});

export const orders = pgTable(
  'orders',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    orderNo: varchar('order_no', { length: 20 }).notNull(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    productId: integer('product_id').references(() => products.id),
    staffUserId: integer('staff_user_id').references(() => users.id),
    agentId: integer('agent_id').references(() => agents.id),
    supplierId: integer('supplier_id').references(() => suppliers.id),
    currency: currencyEnum('currency').notNull().default('RM'),
    sellPrice: money('sell_price').notNull().default('0'),
    extraFee: money('extra_fee').notNull().default('0'),
    cost: money('cost').notNull().default('0'),
    profitShare: money('profit_share').notNull().default('0'),
    /** RMB per 1 RM (same convention as the old sheet, e.g. 1.65). Null for RM orders. */
    fxRate: numeric('fx_rate', { precision: 10, scale: 4 }),
    stage: smallint('stage').notNull().default(0),
    orderDate: date('order_date').notNull(),
    followUpDate: date('follow_up_date'),
    notes: text('notes'),
    cancelled: boolean('cancelled').notNull().default(false),
    source: orderSourceEnum('source').notNull().default('app'),
    importKey: text('import_key'),
    importRef: jsonb('import_ref'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    createdBy: integer('created_by'),
    updatedBy: integer('updated_by'),
  },
  (t) => [
    uniqueIndex('orders_order_no_uq').on(t.orderNo),
    uniqueIndex('orders_import_key_uq').on(t.importKey),
    index('orders_staff_idx').on(t.staffUserId),
    index('orders_customer_idx').on(t.customerId),
    index('orders_date_idx').on(t.orderDate),
    index('orders_stage_idx').on(t.stage),
    index('orders_agent_idx').on(t.agentId),
  ],
);

export const orderDocuments = pgTable(
  'order_documents',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    received: boolean('received').notNull().default(false),
    receivedAt: ts('received_at'),
    fileId: integer('file_id'),
  },
  (t) => [index('order_documents_order_idx').on(t.orderId)],
);

export const payments = pgTable(
  'payments',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    kind: paymentKindEnum('kind').notNull(),
    amount: money('amount').notNull(),
    method: text('method'),
    reference: text('reference'),
    paidOn: date('paid_on').notNull(),
    receiptNo: varchar('receipt_no', { length: 40 }).notNull(),
    slipFileId: integer('slip_file_id'),
    reversesPaymentId: integer('reverses_payment_id'),
    reversedByPaymentId: integer('reversed_by_payment_id'),
    reversalReason: text('reversal_reason'),
    source: orderSourceEnum('source').notNull().default('app'),
    createdBy: integer('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('payments_receipt_no_uq').on(t.receiptNo), index('payments_order_idx').on(t.orderId)],
);

export const messages = pgTable(
  'messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orderId: integer('order_id').references(() => orders.id),
    customerId: integer('customer_id').references(() => customers.id),
    direction: messageDirectionEnum('direction').notNull(),
    text: text('text'),
    imageFileId: integer('image_file_id'),
    aiDraft: text('ai_draft'),
    sentText: text('sent_text'),
    createdBy: integer('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('messages_order_idx').on(t.orderId), index('messages_customer_idx').on(t.customerId)],
);

export const qa = pgTable('qa', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  code: text('code'),
  category: text('category'),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  productId: integer('product_id').references(() => products.id),
  status: qaStatusEnum('status').notNull().default('suggested'),
  timesSeen: integer('times_seen').notNull().default(1),
  proven: boolean('proven').notNull().default(false),
  embedding: real('embedding').array(),
  createdFromMessageId: integer('created_from_message_id'),
  createdBy: integer('created_by'),
  decidedBy: integer('decided_by'),
  decidedAt: ts('decided_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const escalations = pgTable(
  'escalations',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer('order_id').references(() => orders.id),
    kind: escalationKindEnum('kind').notNull(),
    reason: text('reason').notNull(),
    ask: text('ask'),
    note: text('note'),
    amount: money('amount'),
    status: escalationStatusEnum('status').notNull().default('open'),
    decisionText: text('decision_text'),
    decidedValue: money('decided_value'),
    createdBy: integer('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
    decidedBy: integer('decided_by'),
    decidedAt: ts('decided_at'),
    remindedAt: ts('reminded_at'),
  },
  (t) => [
    index('escalations_status_idx').on(t.status),
    // never two open escalations of the same kind for the same order
    uniqueIndex('escalations_open_uq')
      .on(t.orderId, t.kind)
      .where(sql`${t.status} = 'open' and ${t.orderId} is not null`),
  ],
);

export const settings = pgTable('settings', {
  id: smallint('id').primaryKey().default(1),
  rmbRateDefault: numeric('rmb_rate_default', { precision: 10, scale: 4 }).notNull().default('1.65'),
  staffDiscountLimitRm: money('staff_discount_limit_rm').notNull().default('200'),
  decisionSlaHours: integer('decision_sla_hours').notNull().default(2),
  officeHours: jsonb('office_hours')
    .$type<{ days: number[]; start: string; end: string }>()
    .notNull()
    .default({ days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00' }),
  dailySummaryTime: varchar('daily_summary_time', { length: 5 }).notNull().default('20:00'),
  aiDailyCapPerUser: integer('ai_daily_cap_per_user').notNull().default(200),
  aiRules: jsonb('ai_rules').$type<{ id: string; rule: string; standard: string }[]>().notNull().default([]),
  receiptHeader: text('receipt_header').notNull().default('CX Solutions'),
});

export const fxRates = pgTable('fx_rates', {
  month: char('month', { length: 7 }).primaryKey(),
  /** RMB per 1 RM */
  rate: numeric('rate', { precision: 10, scale: 4 }).notNull(),
  updatedBy: integer('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const settlements = pgTable(
  'settlements',
  {
    period: char('period', { length: 7 }).notNull(),
    partyType: partyTypeEnum('party_type').notNull(),
    partyId: integer('party_id').notNull(),
    status: settlementStatusEnum('status').notNull().default('open'),
    agreedAt: ts('agreed_at'),
    agreedBy: integer('agreed_by'),
    paidAmount: money('paid_amount'),
    paidOn: date('paid_on'),
  },
  (t) => [primaryKey({ columns: [t.period, t.partyType, t.partyId] })],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: ts('at').notNull().defaultNow(),
    userId: integer('user_id'),
    entity: varchar('entity', { length: 40 }).notNull(),
    entityId: text('entity_id'),
    action: varchar('action', { length: 40 }).notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    requestId: text('request_id'),
  },
  (t) => [index('audit_entity_idx').on(t.entity, t.entityId), index('audit_at_idx').on(t.at)],
);

export const aiUsage = pgTable(
  'ai_usage',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id').notNull(),
    at: ts('at').notNull().defaultNow(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    purpose: varchar('purpose', { length: 30 }).notNull(),
  },
  (t) => [index('ai_usage_user_at_idx').on(t.userId, t.at)],
);

export const importRuns = pgTable('import_runs', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  kind: varchar('kind', { length: 30 }).notNull(),
  startedAt: ts('started_at').notNull().defaultNow(),
  finishedAt: ts('finished_at'),
  stats: jsonb('stats'),
  reconciliation: jsonb('reconciliation'),
  runBy: text('run_by'),
});

export const receiptCounter = pgTable('receipt_counter', {
  id: smallint('id').primaryKey().default(1),
  lastNo: integer('last_no').notNull().default(0),
});
