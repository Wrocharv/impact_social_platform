import { boolean, date, int, mysqlEnum, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 * Extend this file with additional tables as your product grows.
 * Columns use camelCase to match both database fields and generated types.
 */
export const users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Campanhas de construção e ajuda comunitária
 */
export const campaigns = mysqlTable("campaigns", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description").notNull(),
  longDescription: text("longDescription"),
  category: mysqlEnum("category", ["moradia", "educacao", "saude", "alimentacao", "infraestrutura", "outro"]).default("outro"),
  goal: int("goal").notNull(), // Meta em centavos (ex: 100000 = R$ 1000)
  vipApartmentAmountCents: int("vipApartmentAmountCents").default(12_000_000).notNull(), // Valor sugerido para doador VIP (apartamento completo)
  helpTierOptions: varchar("helpTierOptions", { length: 64 }).default("material,financial,vip").notNull(),
  raised: int("raised").default(0).notNull(),
  status: mysqlEnum("status", ["active", "completed", "paused", "archived"]).default("active").notNull(),
  imageUrl: varchar("imageUrl", { length: 512 }),
  createdBy: int("createdBy").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  startDate: timestamp("startDate"),
  endDate: timestamp("endDate"),
  manualContent: text("manualContent"), // JSON: overrides de título/descrição/galeria/vídeos editados no painel
});

export type Campaign = typeof campaigns.$inferSelect;
export type InsertCampaign = typeof campaigns.$inferInsert;

/**
 * Contribuições (financeiras, materiais, voluntárias)
 */
export const contributions = mysqlTable("contributions", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  userId: int("userId"),
  ambassadorId: int("ambassadorId"),
  type: mysqlEnum("type", ["financial", "material", "volunteer"]).notNull(),
  amount: int("amount"), // Para financeiro: valor em centavos
  description: text("description"), // Para material/voluntário: descrição
  donorName: varchar("donorName", { length: 255 }), // Para doadores anônimos
  donorCpf: varchar("donorCpf", { length: 14 }),
  donorEmail: varchar("donorEmail", { length: 320 }),
  donorWhatsapp: varchar("donorWhatsapp", { length: 20 }),
  donorCity: varchar("donorCity", { length: 255 }),
  donorChurch: varchar("donorChurch", { length: 255 }),
  donorBirthDate: date("donorBirthDate"),
  donorGender: mysqlEnum("donorGender", ["male", "female", "other", "prefer_not_to_say"]),
  allowPublicDisplay: boolean("allowPublicDisplay").notNull().default(false), // Permite divulgar nome do doador
  deliveryMethod: varchar("deliveryMethod", { length: 50 }), // Para material: pickup, deliver, mail, other
  numberOfInstallments: int("numberOfInstallments"), // Para financeiro/material em parcelas
  installmentFrequency: varchar("installmentFrequency", { length: 50 }), // Para financeiro: weekly, biweekly, monthly
  materialDeliveryFrequency: varchar("materialDeliveryFrequency", { length: 50 }), // Para material: unique, weekly, biweekly, monthly
  status: mysqlEnum("status", ["pending", "approved", "completed", "rejected", "cancelled", "refunded"])
    .default("pending")
    .notNull(),
  externalReference: varchar("externalReference", { length: 80 }).unique(),
  preferenceId: varchar("preferenceId", { length: 255 }),
  paymentId: varchar("paymentId", { length: 80 }).unique(),
  paymentStatusDetail: varchar("paymentStatusDetail", { length: 255 }),
  paymentMethod: varchar("paymentMethod", { length: 100 }),
  campaignNeedId: int("campaignNeedId"),
  quantityExact: int("quantityExact"),
  estimatedAmount: int("estimatedAmount"), // Para material: valor estimado em centavos (quantidade x valor unitario)
  validatedBy: int("validatedBy"),
  validatedAt: timestamp("validatedAt"),
  validationNote: text("validationNote"),
  currency: varchar("currency", { length: 3 }).default("BRL").notNull(),
  paidAt: timestamp("paidAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Contribution = typeof contributions.$inferSelect;
export type InsertContribution = typeof contributions.$inferInsert;

/**
 * Eventos recebidos dos gateways de pagamento.
 * `eventKey` impede que a mesma notificação seja aplicada mais de uma vez.
 */
export const paymentWebhookEvents = mysqlTable("paymentWebhookEvents", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 40 }).default("mercado_pago").notNull(),
  eventKey: varchar("eventKey", { length: 255 }).notNull().unique(),
  requestId: varchar("requestId", { length: 255 }),
  paymentId: varchar("paymentId", { length: 80 }).notNull(),
  action: varchar("action", { length: 100 }),
  payloadHash: varchar("payloadHash", { length: 64 }).notNull(),
  status: mysqlEnum("status", ["processing", "completed", "failed"]).default("processing").notNull(),
  errorMessage: text("errorMessage"),
  processedAt: timestamp("processedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PaymentWebhookEvent = typeof paymentWebhookEvents.$inferSelect;
export type InsertPaymentWebhookEvent = typeof paymentWebhookEvents.$inferInsert;

/**
 * Entregas de notificações transacionais.
 * `idempotencyKey` garante um único envio lógico por destinatário e recurso.
 */
export const notificationDeliveries = mysqlTable("notificationDeliveries", {
  id: int("id").autoincrement().primaryKey(),
  notificationType: varchar("notificationType", { length: 80 }).notNull(),
  resourceType: varchar("resourceType", { length: 40 }).notNull(),
  resourceId: int("resourceId").notNull(),
  recipientEmail: varchar("recipientEmail", { length: 320 }).notNull(),
  provider: varchar("provider", { length: 40 }).default("resend").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 255 }).notNull().unique(),
  status: mysqlEnum("status", ["processing", "sent", "failed", "skipped"])
    .default("processing")
    .notNull(),
  attemptCount: int("attemptCount").default(0).notNull(),
  processingToken: varchar("processingToken", { length: 64 }),
  providerMessageId: varchar("providerMessageId", { length: 255 }),
  lastError: text("lastError"),
  sentAt: timestamp("sentAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type NotificationDelivery = typeof notificationDeliveries.$inferSelect;
export type InsertNotificationDelivery = typeof notificationDeliveries.$inferInsert;

/**
 * Parceiros (empresas e pessoas físicas)
 */
export const partners = mysqlTable("partners", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  type: mysqlEnum("type", ["company", "individual"]).notNull(),
  ownerName: varchar("ownerName", { length: 255 }),
  description: text("description"),
  logoUrl: varchar("logoUrl", { length: 512 }),
  storePhotoUrl: varchar("storePhotoUrl", { length: 512 }),
  ownerPhotoUrl: varchar("ownerPhotoUrl", { length: 512 }),
  address: text("address"),
  contactInfo: varchar("contactInfo", { length: 255 }),
  testimonialVideoUrl: varchar("testimonialVideoUrl", { length: 512 }),
  testimonialText: text("testimonialText"),
  website: varchar("website", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Partner = typeof partners.$inferSelect;
export type InsertPartner = typeof partners.$inferInsert;

/**
 * Embaixadores (pessoas que divulgam campanhas)
 */
export const ambassadors = mysqlTable("ambassadors", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  personalLink: varchar("personalLink", { length: 255 }).notNull().unique(),
  totalRaised: int("totalRaised").default(0).notNull(),
  ranking: int("ranking"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Ambassador = typeof ambassadors.$inferSelect;
export type InsertAmbassador = typeof ambassadors.$inferInsert;

/**
 * Atualizações de campanha (fotos, vídeos, descrição)
 */
export const campaignUpdates = mysqlTable("campaignUpdates", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description").notNull(),
  imageUrls: text("imageUrls"), // JSON array de URLs
  videoUrls: text("videoUrls"), // JSON array de URLs
  phase: mysqlEnum("phase", ["before", "during", "after"]).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CampaignUpdate = typeof campaignUpdates.$inferSelect;
export type InsertCampaignUpdate = typeof campaignUpdates.$inferInsert;

/**
 * Comentários públicos de campanha com moderação simples.
 */
export const campaignComments = mysqlTable("campaignComments", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  userId: int("userId"),
  authorName: varchar("authorName", { length: 255 }),
  content: text("content").notNull(),
  status: mysqlEnum("status", ["pending", "approved", "rejected"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CampaignComment = typeof campaignComments.$inferSelect;
export type InsertCampaignComment = typeof campaignComments.$inferInsert;

/**
 * Necessidades por campanha (cimento, tijolos, mão de obra, etc.)
 */
export const campaignNeeds = mysqlTable("campaignNeeds", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  type: mysqlEnum("type", ["material", "labor", "equipment", "other"]).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  quantity: varchar("quantity", { length: 100 }), // Ex: "100 kg", "50 unidades"
  targetQuantityExact: int("targetQuantityExact"), // Ex: 3700 unidades exatas
  unitValueCents: int("unitValueCents"), // Ex: 180 = R$ 1,80 por unidade
  priority: mysqlEnum("priority", ["high", "medium", "low"]).default("medium").notNull(),
  fulfilled: int("fulfilled").default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type CampaignNeed = typeof campaignNeeds.$inferSelect;
export type InsertCampaignNeed = typeof campaignNeeds.$inferInsert;

/**
 * Documentos de transparência (notas fiscais, recibos)
 */
export const transparencyDocuments = mysqlTable("transparencyDocuments", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  type: mysqlEnum("type", ["invoice", "receipt", "report", "other"]).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  documentUrl: varchar("documentUrl", { length: 512 }).notNull(),
  storageKey: varchar("storageKey", { length: 512 }),
  fileName: varchar("fileName", { length: 255 }),
  mimeType: varchar("mimeType", { length: 100 }),
  fileSize: int("fileSize"),
  amount: int("amount"), // Valor em centavos (opcional)
  createdBy: int("createdBy"),
  uploadedAt: timestamp("uploadedAt").defaultNow().notNull(),
  /** Enquanto for null, o comprovante fica so no painel: rascunho, fora da pagina publica. */
  publishedAt: timestamp("publishedAt"),
});

export type TransparencyDocument = typeof transparencyDocuments.$inferSelect;
export type InsertTransparencyDocument = typeof transparencyDocuments.$inferInsert;

/**
 * Despesas efetivamente registradas por campanha.
 * Valores são armazenados em centavos e podem apontar para um comprovante publicado.
 */
export const campaignExpenses = mysqlTable("campaignExpenses", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  category: mysqlEnum("category", [
    "materials",
    "labor",
    "equipment",
    "services",
    "transport",
    "fees",
    "other",
    "beneficiary_transfer",
  ]).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  quantity: varchar("quantity", { length: 100 }),
  unitPriceCents: int("unitPriceCents"),
  amount: int("amount").notNull(),
  expenseDate: timestamp("expenseDate").notNull(),
  documentId: int("documentId"),
  createdBy: int("createdBy").notNull(),
  /** Enquanto for null, a despesa fica so no painel: rascunho, fora da pagina publica. */
  publishedAt: timestamp("publishedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CampaignExpense = typeof campaignExpenses.$inferSelect;
export type InsertCampaignExpense = typeof campaignExpenses.$inferInsert;

/**
 * Conteúdo editável da página inicial (linha única, id sempre 1).
 */
export const siteSettings = mysqlTable("siteSettings", {
  id: int("id").autoincrement().primaryKey(),
  heroTitle: varchar("heroTitle", { length: 255 }).notNull().default("Juntos Transformamos Vidas"),
  heroSubtitle: text("heroSubtitle"),
  heroImageUrl: varchar("heroImageUrl", { length: 512 }),
  presentationTitle: varchar("presentationTitle", { length: 255 }),
  presentationDescription: text("presentationDescription"),
  presentationVideoUrl: varchar("presentationVideoUrl", { length: 512 }),
  step1Title: varchar("step1Title", { length: 255 }).notNull().default("Escolha uma campanha"),
  step1Description: text("step1Description"),
  step2Title: varchar("step2Title", { length: 255 }).notNull().default("Contribua do seu jeito"),
  step2Description: text("step2Description"),
  step3Title: varchar("step3Title", { length: 255 }).notNull().default("Acompanhe o progresso"),
  step3Description: text("step3Description"),
  helpButtonLabel: varchar("helpButtonLabel", { length: 100 }).notNull().default("Eu quero ajudar"),
  partnerButtonLabel: varchar("partnerButtonLabel", { length: 100 }).notNull().default("Quero ser parceiro"),
  monthlyGivingPopupEnabled: boolean("monthlyGivingPopupEnabled").default(false).notNull(),
  monthlyGivingPopupTitle: varchar("monthlyGivingPopupTitle", { length: 150 }).default("Seja um Parceiro Mensal"),
  monthlyGivingPopupDescription: text("monthlyGivingPopupDescription"),
  monthlyGivingPopupButtonLabel: varchar("monthlyGivingPopupButtonLabel", { length: 100 }).default("Quero contribuir todo mês"),
  monthlyGivingPopupCampaignId: int("monthlyGivingPopupCampaignId"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SiteSettings = typeof siteSettings.$inferSelect;
export type InsertSiteSettings = typeof siteSettings.$inferInsert;

/**
 * Credenciais de administrador (login com e-mail e senha, independente do fluxo OAuth).
 */
export const adminUsers = mysqlTable("adminUsers", {
  id: int("id").autoincrement().primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
  name: varchar("name", { length: 255 }),
  /** owner: acesso total + gerencia outros administradores. full: acesso total, sem gerenciar administradores. partial: só as seções em allowedSections. */
  role: mysqlEnum("role", ["owner", "full", "partial"]).default("full").notNull(),
  /** Lista separada por vírgula de seções liberadas (campaigns,content,validations,partners,community,comments). Só usado quando role = "partial". */
  allowedSections: varchar("allowedSections", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn"),
});

export type AdminUser = typeof adminUsers.$inferSelect;
export type InsertAdminUser = typeof adminUsers.$inferInsert;

/**
 * Pedidos de quem preenche o formulário público "Quero ser parceiro" —
 * ficam pendentes até um admin aprovar (vira parceiro de verdade) ou rejeitar.
 */
export const partnerApplications = mysqlTable("partnerApplications", {
  id: int("id").autoincrement().primaryKey(),
  type: mysqlEnum("type", ["company", "individual"]).default("company").notNull(),
  companyName: varchar("companyName", { length: 255 }).notNull(),
  segment: varchar("segment", { length: 255 }),
  contactName: varchar("contactName", { length: 255 }),
  phone: varchar("phone", { length: 30 }).notNull(),
  email: varchar("email", { length: 320 }),
  offer: text("offer"),
  // A proposta em si. Antes so existia o `offer` livre, e o que chegava era boa vontade
  // ("quero ajudar!") em vez de proposta — porque a pagina nao dizia o que era ser parceiro
  // nem o que se esperava em troca. Estes campos existem para a pessoa dizer o QUE coloca,
  // QUANTO vale e POR QUANTO TEMPO.
  contributionKinds: varchar("contributionKinds", { length: 255 }),
  monthlyValueCents: int("monthlyValueCents"),
  durationMonths: int("durationMonths"),
  // Por que a causa move a pessoa. Vira a base do depoimento que a empresa grava depois.
  motivation: text("motivation"),
  status: mysqlEnum("status", ["pending", "approved", "rejected"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PartnerApplication = typeof partnerApplications.$inferSelect;
export type InsertPartnerApplication = typeof partnerApplications.$inferInsert;

/**
 * Compromisso de contribuição mensal ("parceiro mensal") para uma campanha —
 * a pessoa se compromete a doar um valor total, dividido em N parcelas
 * mensais, e autoriza ser lembrada todo mês. Nenhuma cobrança automática:
 * o lembrete leva a pessoa a pagar por conta própria a cada mês.
 */
export const monthlyPledges = mysqlTable("monthlyPledges", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  fullName: varchar("fullName", { length: 255 }).notNull(),
  cpf: varchar("cpf", { length: 14 }).notNull(),
  email: varchar("email", { length: 320 }),
  whatsapp: varchar("whatsapp", { length: 20 }).notNull(),
  city: varchar("city", { length: 255 }),
  totalAmountCents: int("totalAmountCents").notNull(),
  installments: int("installments").notNull(),
  installmentAmountCents: int("installmentAmountCents").notNull(),
  installmentsPaid: int("installmentsPaid").default(0).notNull(),
  reminderDay: int("reminderDay").default(5).notNull(),
  status: mysqlEnum("status", ["active", "paused", "completed", "cancelled"]).default("active").notNull(),
  // Ultima vez que alguem tocou em "Lembrar" no painel — pra saber quem ja foi avisado no mes.
  lastReminderAt: timestamp("lastReminderAt"),
  // Compromisso feito por um carne de campanha rapida (ex.: poltronas de uma congregacao).
  // Nesses casos campaignId fica 0: a campanha rapida nao e uma campanha do site.
  quickCampaignId: int("quickCampaignId"),
  // Entrada a vista (0 = sem entrada). O total do compromisso ja inclui a entrada;
  // as parcelas dividem so o que sobra.
  downPaymentCents: int("downPaymentCents").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/**
 * Campanha rapida ("carne"): arrecadacao pequena e avulsa — poltronas, som, telhado de uma
 * congregacao. Nao aparece no site; so quem le o QR do carne chega no cadastro.
 */
export const quickCampaigns = mysqlTable("quickCampaigns", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 200 }).notNull(),
  subtitle: varchar("subtitle", { length: 200 }),
  goalCents: int("goalCents"),
  suggestedTotalCents: int("suggestedTotalCents"),
  suggestedInstallments: int("suggestedInstallments"),
  // Se falso, quem le o QR nao muda o valor nem as parcelas.
  allowCustomAmount: boolean("allowCustomAmount").default(true).notNull(),
  pixKey: varchar("pixKey", { length: 140 }),
  pixName: varchar("pixName", { length: 120 }),
  status: mysqlEnum("status", ["active", "closed"]).default("active").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type QuickCampaign = typeof quickCampaigns.$inferSelect;

export type MonthlyPledge = typeof monthlyPledges.$inferSelect;
export type InsertMonthlyPledge = typeof monthlyPledges.$inferInsert;

/**
 * Cada pagamento recebido de um socio doador. E daqui que sai "em dia" ou "atrasado": as
 * parcelas pagas sao o total recebido dividido pelo valor da parcela, entao um pagamento de
 * duas parcelas de uma vez, ou um valor diferente, entra certo. `installmentsPaid` no
 * compromisso vira so um resumo recalculado a partir desta tabela.
 */
export const monthlyPledgePayments = mysqlTable("monthlyPledgePayments", {
  id: int("id").autoincrement().primaryKey(),
  pledgeId: int("pledgeId").notNull(),
  amountCents: int("amountCents").notNull(),
  // Dia em que o dinheiro entrou (AAAA-MM-DD), informado por quem registra — nao a hora do clique.
  paidOn: varchar("paidOn", { length: 10 }).notNull(),
  method: mysqlEnum("method", ["pix", "dinheiro", "transferencia", "cartao", "outro"]).default("pix").notNull(),
  note: varchar("note", { length: 255 }),
  recordedBy: varchar("recordedBy", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type MonthlyPledgePayment = typeof monthlyPledgePayments.$inferSelect;

/**
 * Chaves de acesso a API e ao servidor MCP (o "conector" que o Claude usa).
 * A chave em si nunca fica guardada: so o hash SHA-256 e os primeiros caracteres
 * (para reconhecer qual e qual no painel). Quem perder a chave cria outra.
 *   read  = so consulta
 *   write = consulta + altera (o mesmo que um administrador de acesso total)
 *   admin = tudo, inclusive administradores, chaves e consulta SQL de leitura
 */
export const apiKeys = mysqlTable("apiKeys", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  keyPrefix: varchar("keyPrefix", { length: 20 }).notNull(),
  keyHash: varchar("keyHash", { length: 64 }).notNull().unique(),
  scope: mysqlEnum("scope", ["read", "write", "admin"]).default("read").notNull(),
  createdByAdminId: int("createdByAdminId").notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
  revokedAt: timestamp("revokedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ApiKey = typeof apiKeys.$inferSelect;
