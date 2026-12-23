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
  'sensitive',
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
export const accountKindEnum = pgEnum('account_kind', ['bank', 'ewallet', 'cash', 'other']);
export const reminderKindEnum = pgEnum('reminder_kind', ['collection', 'follow_up', 'pass_expiry', 'supplier_payment', 'agent_payout', 'custom']);
export const payoutKindEnum = pgEnum('payout_kind', ['supplier', 'agent_share', 'expense', 'bonus', 'transfer', 'owner_drawing']);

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
    /** live alerts: which kinds to send and quiet hours (KL time) */
    alertPrefs: jsonb('alert_prefs')
      .$type<{ submit: boolean; collect: boolean; follow: boolean; paid: boolean; quietStart: string; quietEnd: string }>()
      .notNull()
      .default({ submit: true, collect: true, follow: true, paid: true, quietStart: '22:00', quietEnd: '08:00' }),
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
    /** age as told on age_noted_on (so an old answer is not mistaken for today's age) */
    age: smallint('age'),
    ageNotedOn: date('age_noted_on'),
    /** where the customer is now */
    location: text('location'),
    contact: text('contact'),
    currentPass: text('current_pass'),
    passExpiry: date('pass_expiry'),
    /** passport validity: a reminder when less than 6 months are left */
    passportExpiry: date('passport_expiry'),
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
    stage: smallint('stage').notNull().default(0),
    orderDate: date('order_date').notNull(),
    followUpDate: date('follow_up_date'),
    /** when the remaining balance should be collected (drives collection reminders) */
    balanceDueDate: date('balance_due_date'),
    /** 递交时间: when the application must be submitted (reminders 7 days ahead and when overdue) */
    submitBy: ts('submit_by'),
    /** 申请号: the authority's application number */
    applicationNo: text('application_no'),
    /** 预计交付: when the finished visa/document is expected to be ready (drives a delivery reminder) */
    expectedDeliveryDate: date('expected_delivery_date'),
    /** when the finished product was handed to the customer */
    deliveredAt: ts('delivered_at'),
    deliveredBy: integer('delivered_by'),
    /** when the final (balance) payment was confirmed received */
    paymentConfirmedAt: ts('payment_confirmed_at'),
    /** bank-transfer slip number / reference for the confirmed payment */
    paymentRef: text('payment_ref'),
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
    index('orders_balance_due_idx').on(t.balanceDueDate),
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
    receivedBy: integer('received_by'),
    fileId: integer('file_id'),
  },
  (t) => [index('order_documents_order_idx').on(t.orderId), uniqueIndex('order_documents_name_uq').on(t.orderId, t.name)],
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
    /** money account the customer paid into (bank / Alipay / WeChat / cash) */
    accountId: integer('account_id'),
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
    /** approved Q&A the AI used for this reply (marked "proven" when the order is paid) */
    qaIds: integer('qa_ids').array(),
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
  /** mentions a price, fee or discount: only the Boss can make it live (decision 15) */
  hasPrice: boolean('has_price').notNull().default(false),
  /** the approved entry this one replaces once approved */
  replacesQaId: integer('replaces_qa_id'),
  createdFromMessageId: integer('created_from_message_id'),
  createdBy: integer('created_by'),
  decidedBy: integer('decided_by'),
  decidedAt: ts('decided_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

/** Reference sheets of the knowledge base file (05 资料清单, 06 历史通告, 09 版本更新), kept as written. */
export const kbSheets = pgTable('kb_sheets', {
  sheet: text('sheet').primaryKey(),
  header: jsonb('header').$type<string[]>().notNull(),
  rows: jsonb('rows').$type<string[][]>().notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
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
  /** RM and RMB are never converted or added together; each currency has its own limit */
  staffDiscountLimitRm: money('staff_discount_limit_rm').notNull().default('200'),
  staffDiscountLimitRmb: money('staff_discount_limit_rmb').notNull().default('400'),
  decisionSlaHours: integer('decision_sla_hours').notNull().default(2),
  officeHours: jsonb('office_hours')
    .$type<{ days: number[]; start: string; end: string }>()
    .notNull()
    .default({ days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00' }),
  dailySummaryTime: varchar('daily_summary_time', { length: 5 }).notNull().default('20:00'),
  aiDailyCapPerUser: integer('ai_daily_cap_per_user').notNull().default(200),
  aiRules: jsonb('ai_rules').$type<{ id: string; rule: string; standard: string }[]>().notNull().default([]),
  receiptHeader: text('receipt_header').notNull().default('CX Solutions'),
  bonusPoolPercent: numeric('bonus_pool_percent', { precision: 5, scale: 2 }).notNull().default('10'),
  expenseCategories: jsonb('expense_categories')
    .$type<string[]>()
    .notNull()
    .default(['工资 Salaries', '租金 Rent', '交通 Transport', '广告 Ads', '手续费 Bank fees', '罚款代付 Fines paid', '其他 Other']),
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

/** Live alerts already sent (each alert key once per person); snoozed ones are sent again at resend_at. */
export const alertLog = pgTable(
  'alert_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    key: varchar('key', { length: 120 }).notNull(),
    userId: integer('user_id').notNull(),
    text: text('text').notNull(),
    url: text('url'),
    sentAt: ts('sent_at').notNull().defaultNow(),
    resendAt: ts('resend_at'),
  },
  (t) => [uniqueIndex('alert_log_key_user_uq').on(t.key, t.userId), index('alert_log_resend_idx').on(t.resendAt)],
);

/** Scheduled jobs: when each last ran (daily summary, staff digest), so a job runs once a day. */
export const jobRuns = pgTable('job_runs', {
  name: varchar('name', { length: 50 }).primaryKey(),
  lastRunOn: date('last_run_on'),
  lastRunAt: ts('last_run_at'),
});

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

/** Where money sits: company bank accounts, Alipay/WeChat wallets (including personal ones used for the business), cash. */
export const moneyAccounts = pgTable(
  'money_accounts',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    kind: accountKindEnum('kind').notNull().default('bank'),
    currency: currencyEnum('currency').notNull().default('RM'),
    holder: text('holder'),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    openingBalance: money('opening_balance').notNull().default('0'),
    openingDate: date('opening_date'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('money_accounts_name_uq').on(t.name)],
);

/**
 * Money out: supplier payments, agent profit-share payouts, running costs, bonus pool,
 * transfers between accounts and owner drawings. Never edited or deleted; corrected by reversal.
 */
export const payouts = pgTable(
  'payouts',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    kind: payoutKindEnum('kind').notNull(),
    accountId: integer('account_id').references(() => moneyAccounts.id),
    toAccountId: integer('to_account_id').references(() => moneyAccounts.id),
    currency: currencyEnum('currency').notNull().default('RM'),
    amount: money('amount').notNull(),
    paidOn: date('paid_on').notNull(),
    supplierId: integer('supplier_id').references(() => suppliers.id),
    agentId: integer('agent_id').references(() => agents.id),
    category: text('category'),
    period: char('period', { length: 7 }),
    reference: text('reference'),
    note: text('note'),
    slipFileId: integer('slip_file_id'),
    reversesPayoutId: integer('reverses_payout_id'),
    reversedByPayoutId: integer('reversed_by_payout_id'),
    reversalReason: text('reversal_reason'),
    createdBy: integer('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('payouts_paid_on_idx').on(t.paidOn), index('payouts_kind_idx').on(t.kind)],
);

/**
 * Reminders: payment collection, follow-ups, visa expiry, supplier/agent payments and custom ones.
 * Collection and follow-up reminders are also derived live from orders; rows here are the
 * explicit ones (set by a user or by a scheduled job) and record when they were sent / done.
 */
export const reminders = pgTable(
  'reminders',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    kind: reminderKindEnum('kind').notNull(),
    orderId: integer('order_id').references(() => orders.id),
    customerId: integer('customer_id').references(() => customers.id),
    supplierId: integer('supplier_id').references(() => suppliers.id),
    agentId: integer('agent_id').references(() => agents.id),
    userId: integer('user_id').references(() => users.id),
    dueOn: date('due_on').notNull(),
    currency: currencyEnum('currency'),
    amount: money('amount'),
    note: text('note'),
    lastSentAt: ts('last_sent_at'),
    snoozedUntil: date('snoozed_until'),
    doneAt: ts('done_at'),
    doneBy: integer('done_by'),
    createdBy: integer('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('reminders_due_idx').on(t.dueOn), index('reminders_user_idx').on(t.userId)],
);
