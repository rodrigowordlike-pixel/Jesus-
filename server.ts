import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Strictly confined storage directory for local order records & admin credential hash
const DATA_DIR = path.resolve(__dirname, 'data');
const ORDERS_FILE = path.resolve(DATA_DIR, 'orders.json');
const ADMIN_FILE = path.resolve(DATA_DIR, 'admin.json');

type OrderStatus = 'aguardando_pix' | 'pago' | 'enviado';

interface OrderRecord {
  id: string;
  createdAt: string;
  name: string;
  phone: string;
  cep: string;
  cityState: string;
  address: string;
  number?: string;
  complement?: string;
  units: number;
  subtotal: number;
  shippingFee: number;
  total: number;
  status: OrderStatus;
  notification: {
    callmebot: 'sent' | 'skipped' | 'failed';
    telegram: 'sent' | 'skipped' | 'failed';
    ntfy: 'sent' | 'skipped' | 'failed';
    webhook: 'sent' | 'skipped' | 'failed';
  };
}

interface AdminCredentialFile {
  salt: string;
  hash: string;
  claimedAt: string;
}

interface SessionInfo {
  expiresAt: number;
}

const sessions = new Map<string, SessionInfo>();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

// In-memory rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readOrders(): OrderRecord[] {
  try {
    if (!fs.existsSync(ORDERS_FILE)) return [];
    const raw = fs.readFileSync(ORDERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOrders(orders: OrderRecord[]): void {
  ensureDataDir();
  const tmpFile = `${ORDERS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(orders, null, 2), 'utf8');
  fs.renameSync(tmpFile, ORDERS_FILE);
}

function readAdminCred(): AdminCredentialFile | null {
  try {
    if (!fs.existsSync(ADMIN_FILE)) return null;
    const raw = fs.readFileSync(ADMIN_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AdminCredentialFile>;
    if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeAdminCred(password: string): void {
  ensureDataDir();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const payload: AdminCredentialFile = {
    salt,
    hash,
    claimedAt: new Date().toISOString(),
  };
  const tmpFile = `${ADMIN_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, ADMIN_FILE);
}

function constantTimeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyAdminPassword(candidate: string): boolean {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envPass) {
    return constantTimeEqualString(candidate, envPass);
  }
  const cred = readAdminCred();
  if (!cred) return false;
  const derived = crypto.scryptSync(candidate, cred.salt, 64);
  const stored = Buffer.from(cred.hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function createSession(): string {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Acesso não autorizado.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const session = sessions.get(token);
  if (!session || Date.now() > session.expiresAt) {
    if (session) sessions.delete(token);
    res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    return;
  }
  next();
}

// Server-side authoritative pricing rules
function calculatePricing(units: number): { subtotal: number; shippingFee: number; total: number } {
  let subtotal: number;
  if (units === 1) subtotal = 15.0;
  else if (units === 3) subtotal = 40.0;
  else if (units === 5) subtotal = 70.0;
  else if (units === 10) subtotal = 140.0;
  else if (units > 10) subtotal = 140.0 + (units - 10) * 14.0;
  else subtotal = units * 14.0;

  const shippingFee = units >= 10 ? 0 : 25.0;
  const total = subtotal + shippingFee;
  return { subtotal, shippingFee, total };
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function formatBRL(value: number): string {
  return `R$ ${value.toFixed(2).replace('.', ',')}`;
}

function getMerchantWhatsapp(): string {
  const raw = (process.env.MERCHANT_WHATSAPP || '5541998221261').replace(/\D/g, '');
  return raw.length >= 10 ? raw : '5541998221261';
}

function isSafeHttpsWebhookUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function formatFullAddress(order: Pick<OrderRecord, 'address' | 'number' | 'complement'>): string {
  const parts = [order.address];
  if (order.number) parts.push(`Nº ${order.number}`);
  if (order.complement) parts.push(order.complement);
  return parts.join(', ');
}

function isValidBrazilianPhoneWithDdd(rawPhone: string): boolean {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length !== 10 && digits.length !== 11) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  const ddd = Number(digits.slice(0, 2));
  return ddd >= 11 && ddd <= 99;
}

function buildOrderMessage(order: OrderRecord): string {
  const unitLabel = order.units === 1 ? 'unidade' : 'unidades';
  const shippingLabel = order.shippingFee === 0 ? 'Grátis' : formatBRL(order.shippingFee);
  return (
    `🟢 *NOVO PEDIDO #${order.id} - MINI JESUS*\n\n` +
    `👤 *Cliente:* ${order.name}\n` +
    `📱 *WhatsApp:* ${order.phone}\n` +
    `📍 *Endereço:* ${formatFullAddress(order)}\n` +
    `🏙️ *Cidade/UF:* ${order.cityState || 'Não informado'}${order.cep ? ` (CEP: ${order.cep})` : ''}\n\n` +
    `📦 *Produto:* Mini Jesus Sentado (7 cm)\n` +
    `🔢 *Quantidade:* ${order.units} ${unitLabel}\n` +
    `💵 *Subtotal:* ${formatBRL(order.subtotal)}\n` +
    `🚚 *Frete:* ${shippingLabel}\n` +
    `💰 *Total Pix:* ${formatBRL(order.total)}\n\n` +
    `⏳ *Status:* Cliente clicou em confirmar pagamento Pix. Verifique o comprovante no banco.`
  );
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 6000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendNtfyNotification(params: {
  logLabel: string;
  title: string;
  body: string;
  buyerPhone: string;
  tags: string;
}): Promise<'sent' | 'skipped' | 'failed'> {
  const ntfyTopic = process.env.NTFY_TOPIC?.trim();
  if (!ntfyTopic) return 'skipped';

  const normalizedTopic = ntfyTopic
    .replace(/^https?:\/\/ntfy\.sh\//i, '')
    .replace(/^ntfy\.sh\//i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(normalizedTopic)) {
    console.log(`[ntfy] ${params.logLabel} rejected_invalid_topic`);
    return 'failed';
  }

  try {
    const buyerDigits = params.buyerPhone.replace(/\D/g, '');
    const waDigits = buyerDigits.startsWith('55') ? buyerDigits : `55${buyerDigits}`;
    const headers: Record<string, string> = {
      'Content-Type': 'text/plain; charset=utf-8',
      Title: params.title,
      Priority: 'high',
      Tags: params.tags,
    };
    if (waDigits.length >= 12 && waDigits.length <= 15) {
      headers.Actions = `view, Chamar no WhatsApp, https://wa.me/${waDigits}`;
    }
    const response = await fetchWithTimeout(`https://ntfy.sh/${encodeURIComponent(normalizedTopic)}`, {
      method: 'POST',
      headers,
      body: params.body,
    });
    const status = response.ok ? 'sent' : 'failed';
    console.log(`[ntfy] ${params.logLabel} status=${status} http=${response.status}`);
    return status;
  } catch {
    console.log(`[ntfy] ${params.logLabel} status=failed`);
    return 'failed';
  }
}

async function dispatchMerchantNotifications(order: OrderRecord): Promise<OrderRecord['notification']> {
  const result: OrderRecord['notification'] = {
    callmebot: 'skipped',
    telegram: 'skipped',
    ntfy: 'skipped',
    webhook: 'skipped',
  };

  const message = buildOrderMessage(order);
  const plainMessage = message.replace(/\*/g, '');
  const merchantPhone = getMerchantWhatsapp();
  const callMeBotKey = process.env.CALLMEBOT_API_KEY?.trim();
  const telegramToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const telegramChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const webhookRaw = process.env.ORDER_WEBHOOK_URL?.trim();

  const tasks: Promise<void>[] = [];

  if (callMeBotKey) {
    tasks.push(
      (async () => {
        try {
          const url = new URL('https://api.callmebot.com/whatsapp.php');
          url.searchParams.set('phone', merchantPhone);
          url.searchParams.set('text', message);
          url.searchParams.set('apikey', callMeBotKey);
          const response = await fetchWithTimeout(url.toString(), { method: 'GET' });
          result.callmebot = response.ok ? 'sent' : 'failed';
          console.log(`[order] ${order.id} callmebot=${result.callmebot} status=${response.status}`);
        } catch {
          result.callmebot = 'failed';
          console.log(`[order] ${order.id} callmebot=failed`);
        }
      })()
    );
  }

  if (telegramToken && telegramChatId) {
    tasks.push(
      (async () => {
        try {
          const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(telegramToken)}/sendMessage`;
          const response = await fetchWithTimeout(tgUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: telegramChatId,
              text: plainMessage,
            }),
          });
          result.telegram = response.ok ? 'sent' : 'failed';
          console.log(`[order] ${order.id} telegram=${result.telegram} status=${response.status}`);
        } catch {
          result.telegram = 'failed';
          console.log(`[order] ${order.id} telegram=failed`);
        }
      })()
    );
  }

  if (process.env.NTFY_TOPIC?.trim()) {
    tasks.push(
      (async () => {
        result.ntfy = await sendNtfyNotification({
          logLabel: order.id,
          title: `Novo Pedido #${order.id} - R$ ${order.total.toFixed(2).replace('.', ',')}`,
          body: plainMessage,
          buyerPhone: order.phone,
          tags: 'shopping_cart,money_with_wings',
        });
      })()
    );
  }

  if (webhookRaw) {
    const safeUrl = isSafeHttpsWebhookUrl(webhookRaw);
    if (safeUrl) {
      tasks.push(
        (async () => {
          try {
            const response = await fetchWithTimeout(safeUrl.toString(), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                event: 'order.created',
                order: {
                  id: order.id,
                  createdAt: order.createdAt,
                  name: order.name,
                  phone: order.phone,
                  cep: order.cep,
                  cityState: order.cityState,
                  address: order.address,
                  number: order.number || '',
                  complement: order.complement || '',
                  fullAddress: formatFullAddress(order),
                  units: order.units,
                  subtotal: order.subtotal,
                  shippingFee: order.shippingFee,
                  total: order.total,
                  status: order.status,
                },
                merchantWhatsapp: merchantPhone,
                message,
              }),
            });
            result.webhook = response.ok ? 'sent' : 'failed';
            console.log(`[order] ${order.id} webhook=${result.webhook} status=${response.status}`);
          } catch {
            result.webhook = 'failed';
            console.log(`[order] ${order.id} webhook=failed`);
          }
        })()
      );
    } else {
      result.webhook = 'failed';
      console.log(`[order] ${order.id} webhook=rejected_invalid_url`);
    }
  }

  await Promise.all(tasks);
  return result;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

// Public: Alert merchant on ntfy when buyer clicks "Copiar Pix" with all data filled
app.post('/api/pix-generated', async (req: Request, res: Response) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(`pix:${ip}`, 10, 60_000)) {
    res.status(429).json({ error: 'Aguarde um instante.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
  const name = sanitizeText(body.name, 120);
  const phone = sanitizeText(body.phone, 30);
  const cep = sanitizeText(body.cep, 12).replace(/[^\d-]/g, '');
  const cityState = sanitizeText(body.cityState, 100);
  const address = sanitizeText(body.address, 220);
  const number = sanitizeText(body.number, 24);
  const complement = sanitizeText(body.complement, 80);
  const unitsNum = Number(body.units);

  if (
    name.length < 2 ||
    !isValidBrazilianPhoneWithDdd(phone) ||
    address.length < 4 ||
    number.length < 1 ||
    !Number.isInteger(unitsNum) ||
    unitsNum < 1 ||
    unitsNum > 500
  ) {
    res.status(400).json({ error: 'Dados incompletos.' });
    return;
  }

  const pricing = calculatePricing(unitsNum);
  const unitLabel = unitsNum === 1 ? 'unidade' : 'unidades';
  const shippingLabel = pricing.shippingFee === 0 ? 'Grátis' : formatBRL(pricing.shippingFee);
  const fullAddress = formatFullAddress({ address, number, complement });

  const message =
    `🟡 PIX GERADO - MINI JESUS\n\n` +
    `👤 Cliente: ${name}\n` +
    `📱 WhatsApp: ${phone}\n` +
    `📍 Endereço: ${fullAddress}\n` +
    `🏙️ Cidade/UF: ${cityState || 'Não informado'}${cep ? ` (CEP: ${cep})` : ''}\n\n` +
    `📦 Produto: Mini Jesus Sentado (7 cm)\n` +
    `🔢 Quantidade: ${unitsNum} ${unitLabel}\n` +
    `💵 Subtotal: ${formatBRL(pricing.subtotal)}\n` +
    `🚚 Frete: ${shippingLabel}\n` +
    `💰 Total Pix: ${formatBRL(pricing.total)}\n\n` +
    `ℹ️ Cliente copiou o Pix Copia e Cola e está indo pagar no banco.`;

  const status = await sendNtfyNotification({
    logLabel: 'pix-gerado',
    title: `PIX GERADO - ${formatBRL(pricing.total)}`,
    body: message,
    buyerPhone: phone,
    tags: 'hourglass_flowing_sand,money_with_wings',
  });

  res.status(200).json({ ok: true, ntfy: status });
});

// Public: Create order silently without opening WhatsApp for the customer
app.post('/api/orders', async (req: Request, res: Response) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(`order:${ip}`, 10, 60_000)) {
    res.status(429).json({ error: 'Muitas tentativas seguidas. Aguarde um instante e tente novamente.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
  const name = sanitizeText(body.name, 120);
  const phone = sanitizeText(body.phone, 30);
  const cep = sanitizeText(body.cep, 12).replace(/[^\d-]/g, '');
  const cityState = sanitizeText(body.cityState, 100);
  const address = sanitizeText(body.address, 220);
  const number = sanitizeText(body.number, 24);
  const complement = sanitizeText(body.complement, 80);
  const unitsNum = Number(body.units);

  if (name.length < 2) {
    res.status(400).json({ error: 'Informe seu nome completo.' });
    return;
  }
  if (!isValidBrazilianPhoneWithDdd(phone)) {
    res.status(400).json({ error: 'Informe um WhatsApp válido com DDD (ex: (41) 99999-9999).' });
    return;
  }
  if (address.length < 4) {
    res.status(400).json({ error: 'Informe o endereço de entrega completo.' });
    return;
  }
  if (number.length < 1) {
    res.status(400).json({ error: 'Informe o número do endereço (ou S/N).' });
    return;
  }
  if (!Number.isInteger(unitsNum) || unitsNum < 1 || unitsNum > 500) {
    res.status(400).json({ error: 'Quantidade inválida.' });
    return;
  }

  const pricing = calculatePricing(unitsNum);
  const orderId = `MJ-${crypto.randomInt(1000, 9999)}${Date.now().toString().slice(-2)}`;

  const order: OrderRecord = {
    id: orderId,
    createdAt: new Date().toISOString(),
    name,
    phone,
    cep,
    cityState,
    address,
    number,
    complement,
    units: unitsNum,
    subtotal: pricing.subtotal,
    shippingFee: pricing.shippingFee,
    total: pricing.total,
    status: 'aguardando_pix',
    notification: {
      callmebot: 'skipped',
      telegram: 'skipped',
      ntfy: 'skipped',
      webhook: 'skipped',
    },
  };

  // Dispatch silent server-side WhatsApp/webhook notifications
  order.notification = await dispatchMerchantNotifications(order);

  const existing = readOrders();
  existing.unshift(order);
  writeOrders(existing.slice(0, 500));

  res.status(201).json({
    ok: true,
    orderId: order.id,
    createdAt: order.createdAt,
    units: order.units,
    subtotal: order.subtotal,
    shippingFee: order.shippingFee,
    total: order.total,
  });
});

// Admin auth bootstrap status (non-sensitive booleans only)
app.get('/api/admin/bootstrap-status', (_req: Request, res: Response) => {
  const envConfigured = Boolean(process.env.ADMIN_PASSWORD?.trim());
  const hasClaimedPassword = Boolean(readAdminCred());
  res.json({ envConfigured, hasClaimedPassword });
});

// One-time admin password setup (only available when ADMIN_PASSWORD env var is unset and not claimed yet)
app.post('/api/admin/setup', (req: Request, res: Response) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(`admin-setup:${ip}`, 8, 5 * 60_000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    return;
  }

  if (process.env.ADMIN_PASSWORD?.trim() || readAdminCred()) {
    res.status(403).json({ error: 'A senha de administrador já está configurada.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
  const password = typeof body.password === 'string' ? body.password.trim() : '';
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Crie uma senha com pelo menos 8 caracteres.' });
    return;
  }

  writeAdminCred(password);
  const token = createSession();
  res.status(201).json({ ok: true, token });
});

app.post('/api/admin/login', (req: Request, res: Response) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(`admin-login:${ip}`, 8, 5 * 60_000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || !verifyAdminPassword(password)) {
    res.status(401).json({ error: 'Senha incorreta.' });
    return;
  }

  const token = createSession();
  res.json({ ok: true, token });
});

app.post('/api/admin/logout', requireAdmin, (req: Request, res: Response) => {
  const header = req.headers.authorization || '';
  const token = header.slice('Bearer '.length).trim();
  sessions.delete(token);
  res.json({ ok: true });
});

// Protected: List orders & channel status
app.get('/api/admin/orders', requireAdmin, (_req: Request, res: Response) => {
  const orders = readOrders();
  const phone = getMerchantWhatsapp();
  const maskedPhone = phone.length >= 4 ? `••••-${phone.slice(-4)}` : phone;

  res.json({
    orders,
    channels: {
      hasCallMeBot: Boolean(process.env.CALLMEBOT_API_KEY?.trim()),
      hasTelegram: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()),
      hasNtfy: Boolean(process.env.NTFY_TOPIC?.trim()),
      hasWebhook: Boolean(process.env.ORDER_WEBHOOK_URL?.trim()),
      merchantWhatsappMasked: maskedPhone,
    },
  });
});

// Protected: Update order status
app.patch('/api/admin/orders/:id', requireAdmin, (req: Request, res: Response) => {
  const orderId = sanitizeText(req.params.id, 32);
  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
  const status = body.status;

  if (status !== 'aguardando_pix' && status !== 'pago' && status !== 'enviado') {
    res.status(400).json({ error: 'Status inválido.' });
    return;
  }

  const orders = readOrders();
  const idx = orders.findIndex((o) => o.id === orderId);
  if (idx === -1) {
    res.status(404).json({ error: 'Pedido não encontrado.' });
    return;
  }

  orders[idx].status = status;
  writeOrders(orders);
  res.json({ ok: true, order: orders[idx] });
});

async function startServer(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Rota não encontrada.' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[server] Running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[server] Failed to start:', err);
  process.exit(1);
});
