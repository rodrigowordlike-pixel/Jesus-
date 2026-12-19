import type { IncomingMessage, ServerResponse } from 'node:http';

interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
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

  if (
    name.length < 2 ||
    !isValidBrazilianPhoneWithDdd(phone) ||
    address.length < 4 ||
    number.length < 1 ||
    !Number.isInteger(unitsNum) ||
    unitsNum < 1 ||
    unitsNum > 500
  ) {
    sendJson(res, 400, { error: 'Dados incompletos.' });
    return;
  }

  const pricing = calculatePricing(unitsNum);
  const unitLabel = unitsNum === 1 ? 'unidade' : 'unidades';
  const shippingLabel = pricing.shippingFee === 0 ? 'Grátis' : formatBRL(pricing.shippingFee);
  const addressParts = [address, `Nº ${number}`];
  if (complement) addressParts.push(complement);
  const fullAddress = addressParts.join(', ');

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

  let ntfyStatus: 'sent' | 'skipped' | 'failed' = 'skipped';
  const ntfyTopicRaw = process.env.NTFY_TOPIC?.trim();
  if (ntfyTopicRaw) {
    const normalizedTopic = ntfyTopicRaw
      .replace(/^https?:\/\/ntfy\.sh\//i, '')
      .replace(/^ntfy\.sh\//i, '')
      .replace(/^\/+|\/+$/g, '');
    if (/^[a-zA-Z0-9_-]{4,64}$/.test(normalizedTopic)) {
      try {
        const buyerDigits = phone.replace(/\D/g, '');
        const waDigits = buyerDigits.startsWith('55') ? buyerDigits : `55${buyerDigits}`;
        const headers: Record<string, string> = {
          'Content-Type': 'text/plain; charset=utf-8',
          Title: `PIX GERADO - ${formatBRL(pricing.total)}`,
          Priority: 'high',
          Tags: 'hourglass_flowing_sand,money_with_wings',
        };
        if (waDigits.length >= 12 && waDigits.length <= 15) {
          headers.Actions = `view, Chamar no WhatsApp, https://wa.me/${waDigits}`;
        }
        const response = await fetchWithTimeout(`https://ntfy.sh/${encodeURIComponent(normalizedTopic)}`, {
          method: 'POST',
          headers,
          body: message,
        });
        ntfyStatus = response.ok ? 'sent' : 'failed';
      } catch {
        ntfyStatus = 'failed';
      }
    } else {
      ntfyStatus = 'failed';
    }
  }

  sendJson(res, 200, { ok: true, ntfy: ntfyStatus });
}
