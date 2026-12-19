import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Lock,
  Loader2,
  RefreshCw,
  LogOut,
  CheckCircle2,
  Clock,
  Truck,
  Bell,
  Copy,
  MessageCircle,
  Package
} from 'lucide-react';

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
    telegram?: 'sent' | 'skipped' | 'failed';
    ntfy?: 'sent' | 'skipped' | 'failed';
    webhook: 'sent' | 'skipped' | 'failed';
  };
}

interface ChannelStatus {
  hasCallMeBot: boolean;
  hasTelegram?: boolean;
  hasNtfy?: boolean;
  hasWebhook: boolean;
  merchantWhatsappMasked: string;
}

interface AdminPanelProps {
  onClose: () => void;
}

const STATUS_META: Record<OrderStatus, { label: string; badge: string; icon: React.ReactNode }> = {
  aguardando_pix: {
    label: 'Aguardando Pix',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
    icon: <Clock className="w-3.5 h-3.5" />,
  },
  pago: {
    label: 'Pix Confirmado',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    icon: <CheckCircle2 className="w-3.5 h-3.5" />,
  },
  enviado: {
    label: 'Enviado',
    badge: 'bg-sky-100 text-sky-800 border-sky-200',
    icon: <Truck className="w-3.5 h-3.5" />,
  },
};

function formatBRL(value: number): string {
  return `R$ ${value.toFixed(2).replace('.', ',')}`;
}

export default function AdminPanel({ onClose }: AdminPanelProps) {
  const [token, setToken] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState<boolean>(false);
  const [checkingBootstrap, setCheckingBootstrap] = useState<boolean>(true);
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [authError, setAuthError] = useState<string>('');
  const [submittingAuth, setSubmittingAuth] = useState<boolean>(false);

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [channels, setChannels] = useState<ChannelStatus | null>(null);
  const [loadingOrders, setLoadingOrders] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/admin/bootstrap-status');
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (active) {
          setNeedsSetup(!data.envConfigured && !data.hasClaimedPassword);
        }
      } catch {
        if (active) setAuthError('Não foi possível conectar ao servidor.');
      } finally {
        if (active) setCheckingBootstrap(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadOrders = useCallback(async (authToken: string) => {
    setLoadingOrders(true);
    try {
      const res = await fetch('/api/admin/orders', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 401) {
        setToken(null);
        setAuthError('Sessão expirada. Entre novamente.');
        return;
      }
      if (!res.ok) throw new Error();
      const data = await res.json();
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      setChannels(data.channels || null);
    } catch {
      setAuthError('Erro ao carregar pedidos.');
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      loadOrders(token);
    }
  }, [token, loadOrders]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');

    if (needsSetup) {
      if (password.length < 8) {
        setAuthError('A senha precisa ter pelo menos 8 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setAuthError('As senhas não coincidem.');
        return;
      }
    }

    setSubmittingAuth(true);
    try {
      const endpoint = needsSetup ? '/api/admin/setup' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Falha ao autenticar.');
        return;
      }
      setNeedsSetup(false);
      setPassword('');
      setConfirmPassword('');
      setToken(data.token);
    } catch {
      setAuthError('Erro de conexão com o servidor.');
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    setToken(null);
    setOrders([]);
  };

  const handleStatusChange = async (orderId: string, status: OrderStatus) => {
    if (!token) return;
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
    } catch {
      // ignore transient error
    }
  };

  const formatFullAddress = (order: OrderRecord) =>
    [order.address, order.number ? `Nº ${order.number}` : '', order.complement || '']
      .filter(Boolean)
      .join(', ');

  const handleCopySummary = (order: OrderRecord) => {
    const text =
      `Pedido #${order.id}\n` +
      `Cliente: ${order.name}\n` +
      `WhatsApp: ${order.phone}\n` +
      `Endereço: ${formatFullAddress(order)}\n` +
      `Cidade/UF: ${order.cityState} | CEP: ${order.cep}\n` +
      `Quantidade: ${order.units} un\n` +
      `Total: ${formatBRL(order.total)}`;
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(order.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const cleanPhoneForWhats = (phone: string) => {
    const digits = phone.replace(/\D/g, '');
    if (digits.startsWith('55') && digits.length >= 12) return digits;
    return `55${digits}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-stone-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 bg-stone-50 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-red-700 text-white flex items-center justify-center">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-extrabold text-stone-900 text-sm sm:text-base leading-tight">
                Área do Lojista
              </h2>
              <p className="text-[11px] text-stone-500">Pedidos recebidos automaticamente</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {token && (
              <>
                <button
                  type="button"
                  onClick={() => loadOrders(token)}
                  className="p-2 rounded-full text-stone-600 hover:bg-stone-200 cursor-pointer"
                  title="Atualizar"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingOrders ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-2 rounded-full text-stone-600 hover:bg-stone-200 cursor-pointer"
                  title="Sair"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full bg-stone-200/70 text-stone-700 hover:bg-stone-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1">
          {checkingBootstrap ? (
            <div className="py-12 flex items-center justify-center gap-2 text-stone-500 text-sm">
              <Loader2 className="w-5 h-5 animate-spin" /> Carregando...
            </div>
          ) : !token ? (
            <form onSubmit={handleAuthSubmit} className="max-w-sm mx-auto py-4 space-y-4">
              <div className="text-center space-y-1">
                <h3 className="font-extrabold text-stone-900 text-lg">
                  {needsSetup ? 'Criar senha do lojista' : 'Entrar no painel de pedidos'}
                </h3>
                <p className="text-xs text-stone-500">
                  {needsSetup
                    ? 'Defina uma senha exclusiva para proteger os dados dos seus clientes.'
                    : 'Digite sua senha para visualizar os pedidos recebidos.'}
                </p>
              </div>

              {authError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-xl p-3">
                  {authError}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase text-stone-600 mb-1">
                  {needsSetup ? 'Nova senha (mín. 8 caracteres)' : 'Senha'}
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700"
                />
              </div>

              {needsSetup && (
                <div>
                  <label className="block text-[11px] font-bold uppercase text-stone-600 mb-1">
                    Confirmar senha
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submittingAuth}
                className="w-full bg-red-700 hover:bg-red-800 disabled:bg-red-400 text-white font-bold py-3 rounded-xl text-sm cursor-pointer flex items-center justify-center gap-2"
              >
                {submittingAuth && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{needsSetup ? 'Salvar senha e acessar' : 'Acessar pedidos'}</span>
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              {/* Notification channel status (booleans only, never displays secrets) */}
              {channels && (
                <div
                  className={`rounded-xl border p-3.5 text-xs flex items-start gap-3 ${
                    channels.hasCallMeBot || channels.hasTelegram || channels.hasNtfy || channels.hasWebhook
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <Bell className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      {channels.hasCallMeBot || channels.hasTelegram || channels.hasNtfy || channels.hasWebhook
                        ? `Notificação automática ativa (${[
                            channels.hasNtfy ? 'Celular (ntfy)' : null,
                            channels.hasTelegram ? 'Telegram' : null,
                            channels.hasCallMeBot ? `WhatsApp ${channels.merchantWhatsappMasked}` : null,
                            channels.hasWebhook ? 'Webhook' : null,
                          ]
                            .filter(Boolean)
                            .join(' • ')})`
                        : 'Notificação automática aguardando configuração'}
                    </div>
                    <p className="text-[11px] opacity-90 leading-relaxed">
                      {channels.hasCallMeBot || channels.hasTelegram || channels.hasNtfy || channels.hasWebhook
                        ? 'Sempre que um cliente confirma o pedido no site, o servidor dispara o alerta automaticamente sem abrir nada para o comprador.'
                        : 'Os pedidos já ficam salvos aqui. Para tocar no seu celular na hora (grátis e sem cadastro), configure NTFY_TOPIC nos Secrets — ou use Telegram (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) ou Webhook WhatsApp.'}
                    </p>
                  </div>
                </div>
              )}

              {/* Orders list */}
              {orders.length === 0 ? (
                <div className="py-12 text-center text-stone-500 space-y-2">
                  <Package className="w-10 h-10 mx-auto opacity-30" />
                  <p className="text-sm font-medium">Nenhum pedido registrado ainda.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {orders.map((order) => {
                    const meta = STATUS_META[order.status] || STATUS_META.aguardando_pix;
                    const formattedDate = new Date(order.createdAt).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <div
                        key={order.id}
                        className="border border-stone-200 rounded-2xl p-4 bg-stone-50/50 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-extrabold text-sm text-stone-900">
                              #{order.id}
                            </span>
                            <span className="text-[11px] text-stone-500 ml-2">{formattedDate}</span>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full border ${meta.badge}`}
                          >
                            {meta.icon}
                            {meta.label}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-stone-700">
                          <div>
                            <strong className="text-stone-900">Cliente:</strong> {order.name}
                          </div>
                          <div>
                            <strong className="text-stone-900">WhatsApp:</strong> {order.phone}
                          </div>
                          <div className="sm:col-span-2">
                            <strong className="text-stone-900">Endereço:</strong> {formatFullAddress(order)}
                            {order.cityState ? ` — ${order.cityState}` : ''}
                            {order.cep ? ` (CEP: ${order.cep})` : ''}
                          </div>
                          <div>
                            <strong className="text-stone-900">Qtd:</strong> {order.units}{' '}
                            {order.units === 1 ? 'unidade' : 'unidades'}
                          </div>
                          <div>
                            <strong className="text-stone-900">Total:</strong>{' '}
                            <span className="text-red-700 font-extrabold">
                              {formatBRL(order.total)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200">
                          <div className="flex items-center gap-1.5">
                            {(['aguardando_pix', 'pago', 'enviado'] as OrderStatus[]).map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => handleStatusChange(order.id, st)}
                                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer transition-all ${
                                  order.status === st
                                    ? 'bg-stone-900 text-white border-stone-900'
                                    : 'bg-white text-stone-600 border-stone-300 hover:bg-stone-100'
                                }`}
                              >
                                {STATUS_META[st].label}
                              </button>
                            ))}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopySummary(order)}
                              className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white border border-stone-300 text-stone-700 hover:bg-stone-100 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              {copiedId === order.id ? 'Copiado!' : 'Copiar'}
                            </button>
                            <a
                              href={`https://wa.me/${cleanPhoneForWhats(order.phone)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                            >
                              <MessageCircle className="w-3 h-3" />
                              Chamar cliente
                            </a>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
