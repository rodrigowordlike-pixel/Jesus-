import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';

interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
}

interface OrderPayload {
  id: string;
  createdAt: string;
  name: string;
  phone: string;
  cep: string;
  cityState: string;
  address: string;
  number: string;
  complement: string;
  units: number;
  subtotal: number;
  shippingFee: number;
  total: number;
  status: 'aguardando_pix';
}

function sendJson(res: ServerResponse, statusCode: number, data: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req: VercelLikeRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 64 * 1024;
    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= maxBytes) {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (totalBytes === 0 || totalBytes > maxBytes) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function formatBRL(value: number): string {
  return `R$ ${value.toFixed(2).replace('.', ',')}`;
}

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

function isValidBrazilianPhoneWithDdd(rawPhone: string): boolean {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length !== 10 && digits.length !== 11) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  const ddd = Number(digits.slice(0, 2));
  return ddd >= 11 && ddd <= 99;
}

function formatFullAddress(order: Pick<OrderPayload, 'address' | 'number' | 'complement'>): string {
  const parts = [order.address];
  if (order.number) parts.push(`Nº ${order.number}`);
  if (order.complement) parts.push(order.complement);
  return parts.join(', ');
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

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const body = await readJsonBody(req);
  const name = sanitizeText(body.name, 120);
  const phone = sanitizeText(body.phone, 30);
  const cep = sanitizeText(body.cep, 12).replace(/[^\d-]/g, '');
  const cityState = sanitizeText(body.cityState, 100);
  const address = sanitizeText(body.address, 220);
  const number = sanitizeText(body.number, 24);
  const complement = sanitizeText(body.complement, 80);
  const unitsNum = Number(body.units);

  if (name.length < 2) {
    sendJson(res, 400, { error: 'Informe seu nome completo.' });
    return;
  }
  if (!isValidBrazilianPhoneWithDdd(phone)) {
    sendJson(res, 400, { error: 'Informe um WhatsApp válido com DDD (ex: (41) 99999-9999).' });
    return;
  }
  if (address.length < 4) {
    sendJson(res, 400, { error: 'Informe o endereço de entrega completo.' });
    return;
  }
  if (number.length < 1) {
    sendJson(res, 400, { error: 'Informe o número do endereço (ou S/N).' });
    return;
  }
  if (!Number.isInteger(unitsNum) || unitsNum < 1 || unitsNum > 500) {
    sendJson(res, 400, { error: 'Quantidade inválida.' });
    return;
  }

  const pricing = calculatePricing(unitsNum);
  const orderId = `MJ-${crypto.randomInt(1000, 9999)}${Date.now().toString().slice(-2)}`;
  const order: OrderPayload = {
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
  };

  const unitLabel = order.units === 1 ? 'unidade' : 'unidades';
  const shippingLabel = order.shippingFee === 0 ? 'Grátis' : formatBRL(order.shippingFee);
  const fullAddress = formatFullAddress(order);
  const message =
    `🟢 *NOVO PEDIDO #${order.id} - MINI JESUS*\n\n` +
    `👤 *Cliente:* ${order.name}\n` +
    `📱 *WhatsApp:* ${order.phone}\n` +
    `📍 *Endereço:* ${fullAddress}\n` +
    `🏙️ *Cidade/UF:* ${order.cityState || 'Não informado'}${order.cep ? ` (CEP: ${order.cep})` : ''}\n\n` +
    `📦 *Produto:* Mini Jesus Sentado (7 cm)\n` +
    `🔢 *Quantidade:* ${order.units} ${unitLabel}\n` +
    `💵 *Subtotal:* ${formatBRL(order.subtotal)}\n` +
    `🚚 *Frete:* ${shippingLabel}\n` +
    `💰 *Total Pix:* ${formatBRL(order.total)}\n\n` +
    `⏳ *Status:* Cliente clicou em confirmar pagamento Pix. Verifique o comprovante no banco.`;
  const plainMessage = message.replace(/\*/g, '');

  const tasks: Promise<void>[] = [];
  const merchantPhone = getMerchantWhatsapp();

  const ntfyTopicRaw = process.env.NTFY_TOPIC?.trim();
  if (ntfyTopicRaw) {
    const normalizedTopic = ntfyTopicRaw
      .replace(/^https?:\/\/ntfy\.sh\//i, '')
      .replace(/^ntfy\.sh\//i, '')
      .replace(/^\/+|\/+$/g, '');
    if (/^[a-zA-Z0-9_-]{4,64}$/.test(normalizedTopic)) {
      tasks.push(
        (async () => {
          try {
            const buyerDigits = order.phone.replace(/\D/g, '');
            const waDigits = buyerDigits.startsWith('55') ? buyerDigits : `55${buyerDigits}`;
            const headers: Record<string, string> = {
              'Content-Type': 'text/plain; charset=utf-8',
              Title: `Novo Pedido #${order.id} - ${formatBRL(order.total)}`,
              Priority: 'high',
              Tags: 'shopping_cart,money_with_wings',
            };
            if (waDigits.length >= 12 && waDigits.length <= 15) {
              headers.Actions = `view, Chamar no WhatsApp, https://wa.me/${waDigits}`;
            }
            await fetchWithTimeout(`https://ntfy.sh/${encodeURIComponent(normalizedTopic)}`, {
              method: 'POST',
              headers,
              body: plainMessage,
            });
          } catch {
            // Do not block customer confirmation if external push temporarily fails
          }
        })()
      );
    }
  }

  const telegramToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const telegramChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (telegramToken && telegramChatId) {
    tasks.push(
      (async () => {
        try {
          const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(telegramToken)}/sendMessage`;
          await fetchWithTimeout(tgUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: telegramChatId, text: plainMessage }),
          });
        } catch {
          // Non-blocking
        }
      })()
    );
  }

  const callMeBotKey = process.env.CALLMEBOT_API_KEY?.trim();
  if (callMeBotKey) {
    tasks.push(
      (async () => {
        try {
          const url = new URL('https://api.callmebot.com/whatsapp.php');
          url.searchParams.set('phone', merchantPhone);
          url.searchParams.set('text', message);
          url.searchParams.set('apikey', callMeBotKey);
          await fetchWithTimeout(url.toString(), { method: 'GET' });
        } catch {
          // Non-blocking
        }
      })()
    );
  }

  const webhookRaw = process.env.ORDER_WEBHOOK_URL?.trim();
  if (webhookRaw) {
    const safeUrl = isSafeHttpsWebhookUrl(webhookRaw);
    if (safeUrl) {
      tasks.push(
        (async () => {
          try {
            await fetchWithTimeout(safeUrl.toString(), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                event: 'order.created',
                order: { ...order, fullAddress },
                merchantWhatsapp: merchantPhone,
                message,
              }),
            });
          } catch {
            // Non-blocking
          }
        })()
      );
    }
  }

  await Promise.all(tasks);

  sendJson(res, 201, {
    ok: true,
    orderId: order.id,
    createdAt: order.createdAt,
    units: order.units,
    subtotal: order.subtotal,
    shippingFee: order.shippingFee,
    total: order.total,
  });
}
