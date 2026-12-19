import React, { useState, useEffect } from 'react';
import { 
  ShieldCheck, 
  Truck, 
  Heart, 
  Sparkles, 
  Car, 
  Briefcase, 
  BookOpen,
  Star,
  ArrowRight,
  Check,
  X,
  Copy,
  QrCode,
  CheckCircle2,
  Lock,
  Loader2,
  Flame,
  RotateCcw,
  Plus,
  Minus,
  Gift,
  Home,
  BadgeCheck,
  MessageCircle
} from 'lucide-react';
import AdminPanel from './AdminPanel';

const PIX_KEY = "a2c996a6-885e-4424-b1ae-9c49a9d98430";
const PIX_MERCHANT_NAME = "RODRIGO NARCISO";
const PIX_MERCHANT_CITY = "CURITIBA";

function formatEmvField(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

function computeCrc16Ccitt(payload: string): string {
  let crc = 0xFFFF;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      } else {
        crc = (crc << 1) & 0xFFFF;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildPixCopiaECola(amount: number): string {
  const merchantAccount =
    formatEmvField('00', 'br.gov.bcb.pix') +
    formatEmvField('01', PIX_KEY);
  const additionalData = formatEmvField('05', '***');
  const cleanName = PIX_MERCHANT_NAME.slice(0, 25);
  const cleanCity = PIX_MERCHANT_CITY.slice(0, 15);
  const formattedAmount = amount.toFixed(2);

  const withoutCrc =
    formatEmvField('00', '01') +
    formatEmvField('26', merchantAccount) +
    formatEmvField('52', '0000') +
    formatEmvField('53', '986') +
    formatEmvField('54', formattedAmount) +
    formatEmvField('58', 'BR') +
    formatEmvField('59', cleanName) +
    formatEmvField('60', cleanCity) +
    formatEmvField('62', additionalData) +
    '6304';

  return `${withoutCrc}${computeCrc16Ccitt(withoutCrc)}`;
}

async function copyTextSafely(text: string): Promise<void> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Fallback below for restricted WebViews/iframes
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

interface PricingOption {
  units: number;
  price: number;
  label: string;
  popular?: boolean;
  savings?: string;
}

const PRICING_OPTIONS: PricingOption[] = [
  { units: 1, price: 15.00, label: "1 Unidade" },
  { units: 3, price: 40.00, label: "3 Unidades", popular: true, savings: "Mais Vendido" },
  { units: 5, price: 70.00, label: "5 Unidades", savings: "Melhor Custo-Benefício" },
  { units: 10, price: 140.00, label: "10 Unidades", savings: "Frete Grátis & Desconto" },
];

const BUYER_NAMES = [
  "Esther Oliveira", "Carlos Eduardo", "Ana Paula", "Lucas Gabriel", 
  "Mariana Santos", "João Pedro", "Camila Rodrigues", "Rafael Almeida", 
  "Beatriz Ferreira", "Matheus Costa", "Juliana Martins", "Gabriel Barbosa",
  "Larissa Ribeiro", "Bruno Carvalho", "Amanda Dias", "Thiago Moreira"
];

const BRAZILIAN_STATES = ["SP", "RJ", "MG", "PR", "SC", "RS", "BA", "PE", "GO", "DF", "ES", "CE"];

export default function App() {
  const [selectedUnits, setSelectedUnits] = useState<number>(3);
  const [activeImage, setActiveImage] = useState<number>(0);
  
  // Checkout Modal State
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    cep: '',
    address: '',
    number: '',
    complement: '',
    city: '',
    state: ''
  });
  const [copiedPix, setCopiedPix] = useState(false);
  const [lastPixNotifiedSig, setLastPixNotifiedSig] = useState<string>('');
  const [isLoadingCep, setIsLoadingCep] = useState(false);

  // Order Submission State (sent silently by the server — customer never opens WhatsApp)
  const [orderPlaced, setOrderPlaced] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string>('');
  const [confirmedOrder, setConfirmedOrder] = useState<{
    orderId: string;
    name: string;
    phone: string;
    addressSummary: string;
    units: number;
    total: number;
  } | null>(null);
  const [isAdminOpen, setIsAdminOpen] = useState<boolean>(false);

  // Custom Quantity inside Checkout
  const [checkoutUnits, setCheckoutUnits] = useState<number>(3);

  // FAQ Accordion State
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  // Live Sales Toast State
  const [salesNotification, setSalesNotification] = useState<{
    firstName: string;
    state: string;
    units: number;
    timeAgo: string;
  } | null>(null);
  const [isToastVisible, setIsToastVisible] = useState<boolean>(false);

  // Fotos reais do produto + cenários
  const productImages = [
    "/assets/aistudio/image_e3ee5807.jpeg",
    "/assets/aistudio/IMG_9508_efca787f.jpeg",
    "/src/assets/images/jesus_on_car_dashboard_1797706323402.jpg",
    "/src/assets/images/jesus_on_office_desk_1797706323445.jpg",
    "/assets/aistudio/IMG_9510_7162c745.jpeg"
  ];

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let removeTimer: ReturnType<typeof setTimeout> | undefined;
    let nextTimer: ReturnType<typeof setTimeout> | undefined;
    let isCancelled = false;

    const scheduleNext = (delayMs: number) => {
      nextTimer = setTimeout(() => {
        if (isCancelled) return;
        const randomName = BUYER_NAMES[Math.floor(Math.random() * BUYER_NAMES.length)];
        const randomState = BRAZILIAN_STATES[Math.floor(Math.random() * BRAZILIAN_STATES.length)];
        const randomUnitsList = [1, 3, 3, 5, 5, 10];
        const randomUnits = randomUnitsList[Math.floor(Math.random() * randomUnitsList.length)];
        const randomMinutes = Math.floor(Math.random() * 4) + 1;

        setSalesNotification({
          firstName: randomName.split(' ')[0],
          state: randomState,
          units: randomUnits,
          timeAgo: `há ${randomMinutes} min`
        });
        setIsToastVisible(true);

        hideTimer = setTimeout(() => {
          if (isCancelled) return;
          setIsToastVisible(false);
          removeTimer = setTimeout(() => {
            if (isCancelled) return;
            setSalesNotification(null);
            scheduleNext(Math.floor(Math.random() * 6000) + 15000);
          }, 300);
        }, 3500);
      }, delayMs);
    };

    scheduleNext(8000);

    return () => {
      isCancelled = true;
      if (nextTimer) clearTimeout(nextTimer);
      if (hideTimer) clearTimeout(hideTimer);
      if (removeTimer) clearTimeout(removeTimer);
    };
  }, []);

  const calculateSubtotal = (units: number) => {
    if (units === 1) return 15.00;
    if (units === 3) return 40.00;
    if (units === 5) return 70.00;
    if (units === 10) return 140.00;
    if (units > 10) {
      return 140.00 + (units - 10) * 14.00;
    }
    return units * 14.00;
  };

  const subtotal = calculateSubtotal(checkoutUnits);
  const shippingFee = checkoutUnits >= 10 ? 0 : 25.00;
  const totalPrice = subtotal + shippingFee;

  const handleOpenCheckout = (unitsOverride?: number) => {
    const targetUnits = typeof unitsOverride === 'number' ? unitsOverride : selectedUnits;
    setSelectedUnits(targetUnits);
    setCheckoutUnits(targetUnits);
    setOrderPlaced(false);
    setIsSubmitting(false);
    setSubmitError('');
    setConfirmedOrder(null);
    setIsCheckoutOpen(true);
  };

  const formatBrazilianPhone = (value: string): string => {
    const digits = value.replace(/\D/g, '').slice(0, 11);
    if (digits.length === 0) return '';
    if (digits.length <= 2) return `(${digits}`;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  };

  const formatCep = (value: string): string => {
    const digits = value.replace(/\D/g, '').slice(0, 8);
    if (digits.length <= 5) return digits;
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  };

  const isValidBrazilianPhone = (value: string): boolean => {
    const digits = value.replace(/\D/g, '');
    if (digits.length !== 10 && digits.length !== 11) return false;
    if (/^(\d)\1+$/.test(digits)) return false;
    const ddd = Number(digits.slice(0, 2));
    return ddd >= 11 && ddd <= 99;
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;

    if (name === 'phone') {
      setFormData(prev => ({ ...prev, phone: formatBrazilianPhone(value) }));
      return;
    }

    if (name === 'cep') {
      const formattedCep = formatCep(value);
      setFormData(prev => ({ ...prev, cep: formattedCep }));
      const cleanCep = formattedCep.replace(/\D/g, '');
      if (cleanCep.length === 8) {
        fetchCepData(cleanCep);
      }
      return;
    }

    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const fetchCepData = async (cep: string) => {
    setIsLoadingCep(true);
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const data = await response.json();
      if (!data.erro) {
        const cityState = [data.localidade, data.uf].filter(Boolean).join(' / ');
        setFormData(prev => ({
          ...prev,
          address: `${data.logradouro || ''}, ${data.bairro ? data.bairro : ''}`.trim().replace(/^,\s*/, ''),
          city: cityState,
          state: data.uf || ''
        }));
      }
    } catch (err) {
      console.error("Erro ao buscar CEP:", err);
    } finally {
      setIsLoadingCep(false);
    }
  };

  const missingFields: string[] = [];
  if (formData.name.trim().length < 2) missingFields.push('Nome completo');
  if (!isValidBrazilianPhone(formData.phone)) missingFields.push('WhatsApp com DDD');
  if (formData.cep.replace(/\D/g, '').length !== 8) missingFields.push('CEP');
  if (formData.city.trim().length < 2) missingFields.push('Cidade/Estado');
  if (formData.address.trim().length < 4) missingFields.push('Endereço');
  if (!formData.number.trim()) missingFields.push('Número');
  const isFormComplete = missingFields.length === 0;

  const pixPayload = buildPixCopiaECola(totalPrice);

  const handleCopyPixKey = async () => {
    if (!isFormComplete) {
      setSubmitError(`Preencha os campos acima para liberar o Pix: ${missingFields.join(', ')}.`);
      return;
    }
    setSubmitError('');
    await copyTextSafely(pixPayload);
    setCopiedPix(true);
    setTimeout(() => setCopiedPix(false), 3000);

    const sig = `${formData.phone.trim()}|${formData.number.trim()}|${checkoutUnits}|${totalPrice}`;
    if (sig !== lastPixNotifiedSig) {
      setLastPixNotifiedSig(sig);
      fetch('/api/pix-generated', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          phone: formData.phone.trim(),
          cep: formData.cep.trim(),
          cityState: formData.city.trim() || formData.state.trim(),
          address: formData.address.trim(),
          number: formData.number.trim(),
          complement: formData.complement.trim(),
          units: checkoutUnits,
        }),
      }).catch(() => {});
    }
  };

  const handleFinalizeOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');

    if (!isFormComplete) {
      setSubmitError(`Por favor, preencha todos os campos obrigatórios: ${missingFields.join(', ')}.`);
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          phone: formData.phone.trim(),
          cep: formData.cep.trim(),
          cityState: formData.city.trim() || formData.state.trim(),
          address: formData.address.trim(),
          number: formData.number.trim(),
          complement: formData.complement.trim(),
          units: checkoutUnits,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        setSubmitError(data.error || 'Não foi possível concluir seu pedido. Tente novamente.');
        return;
      }

      const cityPart = formData.city.trim() ? ` — ${formData.city.trim()}` : '';
      const compPart = formData.complement.trim() ? `, ${formData.complement.trim()}` : '';
      setConfirmedOrder({
        orderId: data.orderId,
        name: formData.name.trim().split(' ')[0],
        phone: formData.phone.trim(),
        addressSummary: `${formData.address.trim()}, Nº ${formData.number.trim()}${compPart}${cityPart}`,
        units: data.units,
        total: data.total,
      });
      setOrderPlaced(true);
    } catch {
      setSubmitError('Erro de conexão. Verifique sua internet e tente novamente.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FDFBF7] text-stone-800 font-sans antialiased selection:bg-red-700 selection:text-white pb-24 sm:pb-12 relative">
      {/* Top Bar Urgency Banner */}
      <div className="bg-gradient-to-r from-red-800 via-red-700 to-amber-700 text-white text-[11px] sm:text-sm py-1.5 sm:py-2 px-3 sm:px-4 text-center font-medium tracking-wide shadow-inner flex items-center justify-center gap-1.5 sm:gap-2">
        <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-yellow-300 animate-pulse shrink-0" />
        <span className="truncate">📦 Enviamos para TODO O BRASIL • Frete Grátis acima de 10 un!</span>
      </div>

      {/* Main Container */}
      <main className="max-w-4xl mx-auto px-3 sm:px-4 pt-3 pb-6 sm:py-8">
        
        {/* Header / Brand with High-Converting First Fold */}
        <header className="text-center mb-3 sm:mb-7">
          <div className="inline-flex items-center gap-1.5 bg-red-100 text-red-900 px-3 py-1 rounded-full text-[10px] sm:text-xs font-extrabold tracking-wider uppercase mb-2 sm:mb-3 border border-red-200 shadow-sm">
            <Flame className="w-3 h-3 sm:w-4 sm:h-4 fill-red-600 text-red-600" /> O Sucesso nas Redes Sociais
          </div>
          <h1 className="text-[22px] sm:text-5xl font-extrabold text-stone-900 tracking-tight leading-[1.15] sm:leading-tight mb-1.5 sm:mb-3">
            O bonequinho que virou febre no Brasil:{' '}
            <br className="hidden sm:inline" />
            <span className="text-red-700">Leve a sua fé sempre com você</span>
          </h1>
          <p className="text-xs sm:text-lg text-stone-600 max-w-xl mx-auto leading-snug sm:leading-relaxed">
            7 cm de pura delicadeza e acabamento impecável. Perfeito para o carro, escritório ou presentear.
          </p>
        </header>

        {/* Product Grid: Image & Quick Details */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-10 items-start mb-10 bg-white p-3 sm:p-8 rounded-2xl shadow-xl shadow-stone-200/50 border border-stone-100">
          
          {/* Images Section */}
          <div className="md:col-span-6 space-y-2.5 sm:space-y-4">
            <div className="relative aspect-[4/5] max-h-[320px] sm:max-h-none mx-auto sm:w-full rounded-xl overflow-hidden bg-stone-100 border border-stone-200 shadow-md group">
              <img 
                src={productImages[activeImage]} 
                alt="Mini Jesus Sentado 7cm" 
                className={`w-full h-full object-cover transition-transform duration-300 ${
                  activeImage === 0
                    ? 'object-[50%_52%]'
                    : activeImage === 1
                    ? 'object-[50%_58%]'
                    : 'object-center'
                }`}
              />
              <div className="absolute top-2.5 left-2.5 bg-red-700 text-white text-[10px] sm:text-xs font-bold px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full shadow">
                7 cm de Altura
              </div>
              <div className="absolute bottom-2.5 right-2.5 bg-black/60 backdrop-blur text-white text-[10px] sm:text-[11px] px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md">
                {activeImage === 1 || activeImage === 4 ? "Foto Real do Produto" : "Cenário de Uso"}
              </div>
            </div>
            
            {/* Thumbnail switcher */}
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
              {productImages.map((img, idx) => (
                <button
                  key={idx}
                  onClick={() => setActiveImage(idx)}
                  className={`aspect-square rounded-lg overflow-hidden border-2 transition-all ${
                    activeImage === idx ? 'border-red-700 ring-2 ring-red-700/20 shadow scale-105' : 'border-stone-200 opacity-60 hover:opacity-100'
                  }`}
                >
                  <img
                    src={img}
                    alt={`Miniatura Jesus ${idx + 1}`}
                    className={`w-full h-full object-cover ${
                      idx === 0 ? 'object-[50%_52%]' : idx === 1 ? 'object-[50%_58%]' : 'object-center'
                    }`}
                  />
                </button>
              ))}
            </div>

            {/* Highlights list */}
            <div className="pt-2 border-t border-stone-100 space-y-2.5">
              <div className="flex items-center gap-3 text-stone-700 text-sm font-medium">
                <div className="w-7 h-7 rounded-full bg-amber-50 text-amber-800 flex items-center justify-center shrink-0 border border-amber-200">
                  <Car className="w-4 h-4" />
                </div>
                <span>Ideal para painel do carro e retrovisor</span>
              </div>
              <div className="flex items-center gap-3 text-stone-700 text-sm font-medium">
                <div className="w-7 h-7 rounded-full bg-amber-50 text-amber-800 flex items-center justify-center shrink-0 border border-amber-200">
                  <Briefcase className="w-4 h-4" />
                </div>
                <span>Perfeito para mesa de trabalho e escritório</span>
              </div>
              <div className="flex items-center gap-3 text-stone-700 text-sm font-medium">
                <div className="w-7 h-7 rounded-full bg-amber-50 text-amber-800 flex items-center justify-center shrink-0 border border-amber-200">
                  <BookOpen className="w-4 h-4" />
                </div>
                <span>Fica lindo sobre livros, Bíblia ou estante</span>
              </div>
            </div>
          </div>

          {/* Pricing & Selection Section */}
          <div className="md:col-span-6 flex flex-col justify-between h-full">
            <div>
              <div className="flex items-center gap-1 mb-2">
                {[...Array(5)].map((_, i) => (
                  <Star key={i} className="w-4 h-4 fill-amber-400 text-amber-400" />
                ))}
                <span className="text-xs font-semibold text-stone-500 ml-1">(4.9/5 de satisfação)</span>
              </div>

              <h2 className="text-2xl font-bold text-stone-900 mb-2">
                Mini Jesus Sentado
              </h2>
              <p className="text-stone-600 text-sm leading-relaxed mb-6">
                Pequeno boneco decorativo de Jesus com aproximadamente 7 cm de altura. Design idêntico em cada detalhe, ideal para decorar e abençoar o seu dia a dia.
              </p>

              <div className="mb-4">
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-500 mb-2.5">
                  Escolha a quantidade ideal:
                </label>
                
                {/* Pricing Cards Grid */}
                <div className="space-y-2.5">
                  {PRICING_OPTIONS.map((option) => {
                    const isSelected = selectedUnits === option.units;
                    return (
                      <div
                        key={option.units}
                        onClick={() => setSelectedUnits(option.units)}
                        className={`relative p-3.5 rounded-xl border-2 cursor-pointer transition-all flex items-center justify-between ${
                          isSelected 
                            ? 'border-red-700 bg-red-50/40 shadow-sm' 
                            : 'border-stone-200 hover:border-stone-300 bg-white'
                        }`}
                      >
                        {option.popular && (
                          <span className="absolute -top-2.5 right-4 bg-red-700 text-white text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full shadow">
                            Mais Escolhido ⭐
                          </span>
                        )}
                        <div className="flex items-center gap-3">
                          <div className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                            isSelected ? 'border-red-700 bg-red-700 text-white' : 'border-stone-300'
                          }`}>
                            {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                          </div>
                          <div>
                            <div className="font-bold text-stone-900 text-sm sm:text-base">
                              {option.label}
                            </div>
                            {option.savings && !option.popular && (
                              <div className="text-xs text-amber-800 font-medium">{option.savings}</div>
                            )}
                          </div>
                        </div>

                        <div className="text-right">
                          <div className="text-base sm:text-lg font-extrabold text-stone-900">
                            R$ {option.price.toFixed(2).replace('.', ',')}
                          </div>
                          <div className="text-[11px] text-stone-500">
                            R$ {(option.price / option.units).toFixed(2).replace('.', ',')} cada
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Total & CTA Box */}
            <div className="bg-stone-50 p-4 rounded-xl border border-stone-200 mt-6">
              <div className="space-y-1.5 mb-3 pb-3 border-b border-stone-200 text-sm">
                <div className="flex items-center justify-between text-stone-600">
                  <span>Subtotal ({selectedUnits} un):</span>
                  <span>R$ {calculateSubtotal(selectedUnits).toFixed(2).replace('.', ',')}</span>
                </div>
                <div className="flex items-center justify-between text-stone-600">
                  <span>Frete para todo o Brasil:</span>
                  <span>{selectedUnits >= 10 ? <strong className="text-emerald-600">GRÁTIS</strong> : `R$ 25,00`}</span>
                </div>
                <div className="flex items-center justify-between font-extrabold text-stone-900 text-lg pt-1">
                  <span>Total Geral:</span>
                  <span className="text-red-700">R$ {(calculateSubtotal(selectedUnits) + (selectedUnits >= 10 ? 0 : 25)).toFixed(2).replace('.', ',')}</span>
                </div>
              </div>

              <button
                onClick={() => handleOpenCheckout()}
                className="w-full bg-red-700 hover:bg-red-800 active:bg-red-900 text-white font-bold py-4 px-6 rounded-xl shadow-lg shadow-red-700/30 transition-all transform active:scale-[0.99] flex items-center justify-center gap-3 text-base sm:text-lg cursor-pointer"
              >
                <Lock className="w-5 h-5 text-yellow-300" />
                <span>COMPRAR AGORA</span>
                <ArrowRight className="w-5 h-5" />
              </button>

              <div className="flex items-center justify-center gap-3 mt-3 text-[11px] sm:text-xs text-stone-500 font-medium">
                <span className="flex items-center gap-1">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" /> Compra 100% segura
                </span>
                <span aria-hidden="true" className="text-stone-300">·</span>
                <span>Envio para todo o Brasil</span>
              </div>
            </div>

          </div>
        </div>

        {/* Compact Trust Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white border border-stone-200/80 rounded-2xl p-3.5 sm:p-4 mb-8 shadow-xs">
          <div className="flex items-center gap-2.5 text-left">
            <Truck className="w-4 h-4 text-red-700 shrink-0" />
            <div className="text-[11px] sm:text-xs leading-tight">
              <div className="font-bold text-stone-900">Todo o Brasil</div>
              <div className="text-stone-500">Embalagem protegida</div>
            </div>
          </div>
          <div className="flex items-center gap-2.5 text-left">
            <BadgeCheck className="w-4 h-4 text-amber-700 shrink-0" />
            <div className="text-[11px] sm:text-xs leading-tight">
              <div className="font-bold text-stone-900">7 cm em detalhes</div>
              <div className="text-stone-500">Acabamento fiel à foto</div>
            </div>
          </div>
          <div className="flex items-center gap-2.5 text-left">
            <RotateCcw className="w-4 h-4 text-emerald-700 shrink-0" />
            <div className="text-[11px] sm:text-xs leading-tight">
              <div className="font-bold text-stone-900">Garantia 7 dias</div>
              <div className="text-stone-500">Compra sem risco</div>
            </div>
          </div>
          <div className="flex items-center gap-2.5 text-left">
            <MessageCircle className="w-4 h-4 text-red-700 shrink-0" />
            <div className="text-[11px] sm:text-xs leading-tight">
              <div className="font-bold text-stone-900">Atendimento direto</div>
              <div className="text-stone-500">Retorno no WhatsApp</div>
            </div>
          </div>
        </div>

        {/* Persuasion Section: Emotional Value & Craft Details */}
        <section className="bg-white rounded-2xl p-5 sm:p-8 shadow-sm border border-stone-200/80 mb-8 space-y-6">
          <div className="text-center max-w-xl mx-auto">
            <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
              Mais que um enfeite
            </p>
            <h3 className="text-xl sm:text-2xl font-extrabold text-stone-900 mt-1 text-balance">
              Um pequeno gesto de fé que transforma o seu dia
            </h3>
            <p className="text-stone-600 text-xs sm:text-sm mt-1.5 leading-relaxed">
              Na correria da rotina, olhar para um símbolo simples de paz traz leveza para o coração — e emociona quem ganha de presente.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="bg-stone-50/80 p-4 rounded-xl border border-stone-200/80 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-50 text-red-700 border border-red-100 flex items-center justify-center shrink-0">
                <Car className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-bold text-stone-900 text-sm">Paz no trânsito</h4>
                <p className="text-xs text-stone-600 leading-relaxed mt-0.5">
                  Acompanha suas idas e vindas sem atrapalhar a visão no painel.
                </p>
              </div>
            </div>

            <div className="bg-stone-50/80 p-4 rounded-xl border border-stone-200/80 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-800 border border-amber-100 flex items-center justify-center shrink-0">
                <Briefcase className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-bold text-stone-900 text-sm">Presença no trabalho</h4>
                <p className="text-xs text-stone-600 leading-relaxed mt-0.5">
                  Um lembrete silencioso de força e calma nos dias mais corridos.
                </p>
              </div>
            </div>

            <div className="bg-stone-50/80 p-4 rounded-xl border border-stone-200/80 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-800 border border-amber-100 flex items-center justify-center shrink-0">
                <Home className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-bold text-stone-900 text-sm">Cantinho abençoado</h4>
                <p className="text-xs text-stone-600 leading-relaxed mt-0.5">
                  Combina com estante, criado-mudo, livros ou ao lado da Bíblia.
                </p>
              </div>
            </div>

            <div className="bg-stone-50/80 p-4 rounded-xl border border-stone-200/80 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-50 text-red-700 border border-red-100 flex items-center justify-center shrink-0">
                <Gift className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-bold text-stone-900 text-sm">Presente que emociona</h4>
                <p className="text-xs text-stone-600 leading-relaxed mt-0.5">
                  Lembrança acessível e cheia de significado para mães, avós e amigos.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-stone-100">
            <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500 text-center mb-3.5">
              Por que o nosso faz diferença
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-2.5 gap-x-6 max-w-2xl mx-auto text-xs sm:text-sm text-stone-700">
              <div className="flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span><strong>7 cm exatos:</strong> discreto, charmoso e proporcional</span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span><strong>Acabamento nítido:</strong> rosto, manto e detalhes fiéis à foto</span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span><strong>Apoio firme:</strong> feito para sentar com estabilidade em superfícies planas</span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span><strong>Envio protegido:</strong> embalado com cuidado para chegar inteiro</span>
              </div>
            </div>
          </div>
        </section>

        {/* Ambientes / Inspiração de Uso */}
        <section className="bg-white rounded-2xl p-5 sm:p-8 shadow-sm border border-stone-200/80 mb-8">
          <div className="text-center max-w-xl mx-auto mb-6">
            <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
              Veja na prática
            </p>
            <h3 className="text-xl sm:text-2xl font-extrabold text-stone-900 mt-1 text-balance">
              Em todos os lugares com você
            </h3>
            <p className="text-stone-600 text-xs sm:text-sm mt-1">
              Escolha onde o seu vai ficar — ou leve mais de um para não precisar escolher.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5">
            <div className="bg-stone-50 rounded-xl overflow-hidden border border-stone-200/80 flex flex-col">
              <div className="aspect-[4/3] relative overflow-hidden bg-stone-100">
                <img
                  src="/src/assets/images/jesus_on_car_dashboard_1797706323402.jpg"
                  alt="Mini Jesus no painel do carro"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-300 hover:scale-105"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent pt-6 pb-2 px-3">
                  <span className="text-white text-xs font-bold">No Painel do Carro</span>
                </div>
              </div>
              <div className="p-3.5 text-xs text-stone-600 leading-relaxed">
                Companhia de fé e tranquilidade em cada trajeto do seu dia.
              </div>
            </div>

            <div className="bg-stone-50 rounded-xl overflow-hidden border border-stone-200/80 flex flex-col">
              <div className="aspect-[4/3] relative overflow-hidden bg-stone-100">
                <img
                  src="/src/assets/images/jesus_on_office_desk_1797706323445.jpg"
                  alt="Mini Jesus na mesa de trabalho"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-300 hover:scale-105"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent pt-6 pb-2 px-3">
                  <span className="text-white text-xs font-bold">Mesa de Trabalho</span>
                </div>
              </div>
              <div className="p-3.5 text-xs text-stone-600 leading-relaxed">
                Traz leveza e inspira boas decisões durante o estudo ou expediente.
              </div>
            </div>

            <div className="bg-stone-50 rounded-xl overflow-hidden border border-stone-200/80 flex flex-col">
              <div className="aspect-[4/3] relative overflow-hidden bg-stone-100">
                <img
                  src="/src/assets/images/jesus_on_bookshelf_1797706333066.jpg"
                  alt="Mini Jesus sobre livros ou Bíblia"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-300 hover:scale-105"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent pt-6 pb-2 px-3">
                  <span className="text-white text-xs font-bold">Livros ou Bíblia</span>
                </div>
              </div>
              <div className="p-3.5 text-xs text-stone-600 leading-relaxed">
                Destaque delicado para montar seu cantinho de oração em casa.
              </div>
            </div>
          </div>

          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={() => handleOpenCheckout()}
              className="bg-red-700 hover:bg-red-800 active:bg-red-900 text-white font-bold py-3.5 px-7 rounded-xl shadow-md shadow-red-700/20 text-sm sm:text-base transition-all inline-flex items-center gap-2 cursor-pointer"
            >
              <span>Quero Meu Jesuizinho 🙏</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>

        {/* Smart Kit Anchoring Section */}
        <section className="bg-white rounded-2xl p-5 sm:p-8 shadow-sm border border-stone-200/80 mb-8">
          <div className="text-center max-w-xl mx-auto mb-6">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
              Escolha inteligente
            </p>
            <h3 className="text-xl sm:text-2xl font-extrabold text-stone-900 mt-1 text-balance">
              Por que tanta gente leva o kit com 3, 5 ou 10?
            </h3>
            <p className="text-stone-600 text-xs sm:text-sm mt-1">
              O frete é o mesmo para 1, 3 ou 5 unidades — então aproveitar em kit compensa muito mais.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl border-2 border-red-700 bg-red-50/30 p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="font-extrabold text-stone-900 text-base">Kit 3 Unidades</h4>
                  <span className="text-[11px] font-bold text-red-700">Mais pedido</span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-2xl font-extrabold text-stone-900">R$ 40,00</span>
                  <span className="text-[11px] text-stone-500">R$ 13,33 cada</span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed mt-2">
                  1 pro carro, 1 pra casa ou trabalho e 1 para presentear quem você ama.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenCheckout(3)}
                className="mt-4 w-full bg-red-700 hover:bg-red-800 text-white font-bold py-2.5 px-4 rounded-lg text-xs sm:text-sm cursor-pointer transition-colors"
              >
                Levar Kit 3
              </button>
            </div>

            <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="font-extrabold text-stone-900 text-base">Kit 5 Unidades</h4>
                  <span className="text-[11px] font-semibold text-amber-800">Presente</span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-2xl font-extrabold text-stone-900">R$ 70,00</span>
                  <span className="text-[11px] text-stone-500">R$ 14,00 cada</span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed mt-2">
                  Perfeito para dividir com família, pais, avós e amigos especiais.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenCheckout(5)}
                className="mt-4 w-full bg-stone-900 hover:bg-stone-800 text-white font-bold py-2.5 px-4 rounded-lg text-xs sm:text-sm cursor-pointer transition-colors"
              >
                Levar Kit 5
              </button>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="font-extrabold text-stone-900 text-base">Kit 10 Unidades</h4>
                  <span className="text-[11px] font-bold text-emerald-700">Frete Grátis</span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-2xl font-extrabold text-stone-900">R$ 140,00</span>
                  <span className="text-[11px] text-emerald-700 font-semibold">economiza R$ 25</span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed mt-2">
                  Ideal para grupos de oração, igrejas, células ou lembrancinhas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenCheckout(10)}
                className="mt-4 w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-2.5 px-4 rounded-lg text-xs sm:text-sm cursor-pointer transition-colors"
              >
                Levar Kit 10
              </button>
            </div>
          </div>
        </section>

        {/* Garantia & FAQ Section */}
        <section className="bg-white rounded-2xl p-5 sm:p-8 shadow-sm border border-stone-200/80 mb-8 space-y-7">
          
          {/* Garantia Badge */}
          <div className="bg-emerald-50/60 border border-emerald-200 rounded-2xl p-5 sm:p-6 text-center">
            <div className="w-11 h-11 bg-emerald-600 text-white rounded-full flex items-center justify-center mx-auto mb-2.5 shadow-sm">
              <RotateCcw className="w-5 h-5" />
            </div>
            <h4 className="font-extrabold text-stone-900 text-base sm:text-lg mb-1.5">
              Garantia Incondicional de 7 Dias
            </h4>
            <p className="text-xs sm:text-sm text-stone-600 max-w-md mx-auto leading-relaxed">
              Você compra com tranquilidade total: se não amar o seu Mini Jesus ao receber em casa, devolvemos 100% do seu dinheiro sem burocracia.
            </p>
          </div>

          {/* FAQ Accordion */}
          <div>
            <div className="text-center mb-5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                Tire suas dúvidas
              </p>
              <h3 className="text-xl font-extrabold text-stone-900 mt-1">
                Perguntas Frequentes
              </h3>
            </div>

            <div className="space-y-2.5">
              {[
                {
                  q: "Qual é o tamanho exato do Mini Jesus?",
                  a: "Ele tem aproximadamente 7 cm de altura — tamanho ideal para painel do carro, mesa de trabalho, estante ou ao lado da Bíblia sem atrapalhar a visão."
                },
                {
                  q: "Como funciona o pagamento?",
                  a: "É super simples: ao preencher seu endereço no checkout, você clica em Copiar Pix (o valor já vai preenchido automaticamente), paga no app do seu banco e confirma o pedido."
                },
                {
                  q: "Entregam para a minha cidade? Quanto custa o frete?",
                  a: "Sim, enviamos para todo o Brasil com embalagem protegida! O frete fixo é de R$ 25,00, e a partir de 10 unidades o frete é totalmente grátis."
                },
                {
                  q: "O que acontece depois que eu confirmar o pedido?",
                  a: "Seu pedido fica registrado na hora e nossa equipe entra em contato diretamente no seu WhatsApp para confirmar tudo e passar os detalhes do envio."
                },
                {
                  q: "O material é resistente para usar no carro?",
                  a: "Sim! Produzido com material resistente e ótimo acabamento para uso diário em carro, escritório ou casa."
                }
              ].map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={idx} className="border border-stone-200 rounded-xl overflow-hidden bg-stone-50/40">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full p-3.5 sm:p-4 text-left font-bold text-stone-900 text-xs sm:text-sm flex items-center justify-between gap-4 cursor-pointer hover:bg-stone-100/60 transition-colors"
                    >
                      <span>{item.q}</span>
                      <span className="text-red-700 font-extrabold text-base shrink-0">{isOpen ? '−' : '+'}</span>
                    </button>
                    {isOpen && (
                      <div className="px-3.5 sm:px-4 pb-3.5 sm:pb-4 text-xs sm:text-sm text-stone-600 leading-relaxed border-t border-stone-200 pt-2.5">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Persuasive Final CTA Banner (Before Footer) */}
        <section className="bg-gradient-to-br from-red-800 via-red-700 to-amber-700 rounded-2xl p-6 sm:p-9 text-white mb-8 shadow-xl overflow-hidden">
          <div className="flex flex-col sm:flex-row items-center justify-center gap-5 sm:gap-8 text-center sm:text-left">
            <div className="w-24 h-28 sm:w-28 sm:h-36 rounded-xl overflow-hidden shrink-0 border-2 border-amber-200/80 shadow-lg bg-stone-100">
              <img
                src="/assets/aistudio/IMG_9508_efca787f.jpeg"
                alt="Mini Jesus Sentado 7 cm"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-[50%_58%]"
              />
            </div>
            <div className="max-w-md space-y-3">
              <h3 className="text-2xl sm:text-3xl font-extrabold leading-tight text-balance">
                Pequeno no tamanho, gigante no significado
              </h3>
              <p className="text-xs sm:text-sm text-red-100 leading-relaxed">
                Garanta o seu Mini Jesus Sentado agora mesmo e leve paz, proteção e carinho para o seu dia a dia — ou para alguém especial.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => handleOpenCheckout()}
                  className="bg-white text-red-700 hover:bg-stone-100 font-extrabold py-3.5 px-7 rounded-xl shadow-xl text-sm sm:text-base transition-transform active:scale-95 cursor-pointer inline-flex items-center gap-2"
                >
                  <span>Quero Meu Jesuizinho 🙏</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[11px] text-amber-100/90">
                Compra segura · Envio para todo o Brasil · Garantia de 7 dias
              </p>
            </div>
          </div>
        </section>

        {/* Footer (Clean) */}
        <footer className="text-center text-xs text-stone-500 py-6 border-t border-stone-200">
          <p className="font-semibold text-stone-700 mb-1">Mini Jesus Sentado • Todos os direitos reservados</p>
          <p>Enviamos para todo o Brasil • Compra segura.</p>
          <button
            type="button"
            onClick={() => setIsAdminOpen(true)}
            className="mt-3 text-[11px] text-stone-400 hover:text-stone-600 underline underline-offset-2 cursor-pointer"
          >
            Área do Lojista
          </button>
        </footer>

      </main>

      {/* Sticky Mobile Bottom CTA Bar - COMPACT BUTTON ONLY */}
      <div className="sm:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur border-t border-stone-200 px-3 py-2 shadow-2xl z-40">
        <button
          onClick={() => handleOpenCheckout()}
          className="w-full bg-red-700 hover:bg-red-800 active:bg-red-900 text-white font-extrabold py-2.5 px-4 rounded-xl shadow-md flex items-center justify-center gap-2 text-sm cursor-pointer"
        >
          <Lock className="w-3.5 h-3.5 text-yellow-300" />
          <span>Quero Meu Jesuizinho 🙏</span>
        </button>
      </div>

      {/* COMPACT E-COMMERCE PURCHASE NOTIFICATION */}
      {salesNotification && (
        <div
          aria-live="polite"
          className={`fixed bottom-[60px] sm:bottom-5 left-2.5 z-50 bg-white/95 backdrop-blur-sm border border-stone-200/90 shadow-lg shadow-stone-900/10 rounded-xl p-1.5 pr-3 flex items-center gap-2.5 max-w-[242px] pointer-events-none transition-all duration-300 ease-out ${
            isToastVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
          }`}
        >
          <div className="relative w-9 h-9 shrink-0">
            <img
              src="/assets/aistudio/IMG_9508_efca787f.jpeg"
              alt="Mini Jesus Sentado"
              referrerPolicy="no-referrer"
              className="w-full h-full rounded-lg object-cover object-[50%_58%] bg-stone-100 border border-stone-200/80"
            />
            <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-emerald-600 text-white rounded-full flex items-center justify-center ring-2 ring-white">
              <Check className="w-2 h-2 stroke-[3.5]" />
            </span>
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[11px] text-stone-700 truncate">
              <strong className="font-bold text-stone-900">{salesNotification.firstName}</strong>{' '}
              <span className="text-stone-500">({salesNotification.state})</span> comprou
            </div>
            <div className="text-[10.5px] text-stone-500 truncate mt-0.5">
              <strong className="font-semibold text-red-700">
                {salesNotification.units === 1
                  ? '1 Mini Jesus'
                  : `Kit ${salesNotification.units} Mini Jesus`}
              </strong>{' '}
              · {salesNotification.timeAgo}
            </div>
          </div>
        </div>
      )}

      {/* ULTRA-CLEAN CHECKOUT MODAL WITH DIRECT WHATSAPP SUBMIT */}
      {isCheckoutOpen && (
        <div className="fixed inset-0 z-50 bg-white sm:bg-black/70 sm:backdrop-blur-sm sm:flex sm:items-center sm:justify-center sm:p-4 overflow-y-auto">
          <div className="min-h-screen sm:min-h-0 bg-white sm:rounded-3xl max-w-lg w-full p-4 sm:p-8 shadow-2xl border-0 sm:border border-stone-100 relative my-0 sm:my-8 flex flex-col justify-between">
            
            {/* Top Close Bar */}
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-stone-200 sticky top-0 bg-white z-10 pt-2 sm:pt-0">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></span>
                <span className="font-extrabold text-stone-900 text-sm sm:text-base">Checkout Seguro Pix</span>
              </div>
              <button 
                onClick={() => setIsCheckoutOpen(false)}
                className="bg-stone-100 text-stone-600 hover:bg-stone-200 p-2 rounded-full transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 pb-6">
              {orderPlaced ? (
                <div className="py-4 sm:py-6 text-center space-y-5">
                  {/* Celebratory confirmation header */}
                  <div className="bg-gradient-to-br from-emerald-50 via-white to-amber-50/70 border border-emerald-200 rounded-3xl p-5 sm:p-6 shadow-sm space-y-3">
                    <div className="w-16 h-16 bg-emerald-600 text-white rounded-full flex items-center justify-center mx-auto shadow-lg shadow-emerald-600/25 ring-4 ring-emerald-100">
                      <CheckCircle2 className="w-9 h-9" />
                    </div>
                    <div className="inline-flex items-center gap-1.5 bg-amber-100 text-amber-900 px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider border border-amber-200">
                      <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                      Compra Confirmada
                    </div>
                    <h3 className="text-2xl font-extrabold text-stone-900 leading-tight">
                      {confirmedOrder?.name ? `Obrigado, ${confirmedOrder.name}!` : 'Obrigado pela sua compra!'}
                    </h3>
                    <p className="text-xs sm:text-sm text-stone-600 max-w-sm mx-auto leading-relaxed">
                      Que alegria ter você conosco! Seu <strong className="text-stone-900">Mini Jesus Sentado</strong> já está reservado. Em breve entraremos em contato no seu WhatsApp para confirmar tudo — e <strong className="text-stone-900">enviamos em até 7 dias</strong>!
                    </p>
                    {confirmedOrder && (
                      <div className="inline-block bg-white border border-stone-200 rounded-xl px-4 py-1.5 text-xs text-stone-600 shadow-xs">
                        Pedido <strong className="font-mono text-stone-900">#{confirmedOrder.orderId}</strong>
                      </div>
                    )}
                  </div>

                  {/* Next steps timeline */}
                  <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 text-left space-y-3">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-stone-500">
                      Próximos passos do seu pedido
                    </div>
                    <div className="space-y-2.5 text-xs">
                      <div className="flex items-start gap-2.5">
                        <div className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-3 h-3" />
                        </div>
                        <div>
                          <div className="font-bold text-stone-900">Pedido recebido com sucesso</div>
                          <div className="text-stone-500">Seus dados já foram registrados com segurança.</div>
                        </div>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <div className="w-5 h-5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 flex items-center justify-center shrink-0 mt-0.5 font-extrabold text-[10px]">
                          2
                        </div>
                        <div>
                          <div className="font-bold text-stone-900">Contato no seu WhatsApp</div>
                          <div className="text-stone-500">
                            Em breve chamaremos em <strong className="text-stone-700">{confirmedOrder?.phone}</strong> para confirmar tudo.
                          </div>
                        </div>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <div className="w-5 h-5 rounded-full bg-red-50 text-red-700 border border-red-200 flex items-center justify-center shrink-0 mt-0.5 font-extrabold text-[10px]">
                          3
                        </div>
                        <div>
                          <div className="font-bold text-stone-900">Envio em até 7 dias</div>
                          <div className="text-stone-500">Preparamos e enviamos seu pedido em até 7 dias, com código de rastreio enviado no WhatsApp.</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Summary card */}
                  {confirmedOrder && (
                    <div className="bg-white border border-stone-200 rounded-2xl p-4 text-left text-xs space-y-2 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-stone-500">Produto</span>
                        <strong className="text-stone-900">
                          {confirmedOrder.units}x Mini Jesus Sentado (7 cm)
                        </strong>
                      </div>
                      <div className="flex items-start justify-between gap-4">
                        <span className="text-stone-500 shrink-0">Entrega</span>
                        <span className="text-stone-800 font-medium text-right">
                          {confirmedOrder.addressSummary}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-stone-100">
                        <span className="font-bold text-stone-700">Total do Pedido</span>
                        <strong className="text-red-700 text-base">
                          R$ {confirmedOrder.total.toFixed(2).replace('.', ',')}
                        </strong>
                      </div>
                    </div>
                  )}

                  <div className="pt-1 space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        setOrderPlaced(false);
                        setIsCheckoutOpen(false);
                      }}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold py-4 px-6 rounded-2xl shadow-lg shadow-emerald-600/20 text-sm sm:text-base cursor-pointer transition-all"
                    >
                      Voltar para a Loja
                    </button>
                    <p className="text-[11px] text-stone-400">
                      Obrigado por confiar no nosso trabalho. Deus abençoe você e sua família!
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Persuasive Product Banner */}
                  <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-red-900 via-red-800 to-amber-800 p-3.5 sm:p-4 text-white shadow-md">
                    <div className="flex items-center gap-3.5">
                      <div className="w-[72px] h-[88px] sm:w-20 sm:h-24 rounded-xl overflow-hidden shrink-0 border-2 border-amber-300/70 shadow-lg bg-stone-100">
                        <img
                          src="/assets/aistudio/IMG_9508_efca787f.jpeg"
                          alt="Mini Jesus Sentado 7 cm"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-amber-200">
                          <Sparkles className="w-3 h-3 text-amber-300" />
                          <span>Falta pouco para ser seu</span>
                        </div>
                        <h3 className="font-extrabold text-sm sm:text-base leading-tight text-white">
                          Mini Jesus Sentado (7 cm)
                        </h3>
                        <p className="text-[11px] sm:text-xs text-red-100/95 leading-snug">
                          Você está levando um símbolo de fé, paz e proteção com acabamento impecável — perfeito para o carro, trabalho ou presentear.
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-[11px] font-semibold text-amber-100">
                      <span className="inline-flex items-center gap-1">
                        <Truck className="w-3.5 h-3.5 text-amber-300" />
                        {checkoutUnits >= 10 ? 'Frete Grátis liberado!' : 'Enviamos para todo o Brasil'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                        Compra 100% segura
                      </span>
                    </div>
                  </div>

                  {/* Quantity selection clean row */}
                  <div className="bg-stone-50 p-3 rounded-xl border border-stone-200 flex items-center justify-between">
                    <span className="font-bold text-stone-800 text-xs uppercase">Quantidade:</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCheckoutUnits(Math.max(1, checkoutUnits - 1))}
                        className="w-7 h-7 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 font-bold flex items-center justify-center cursor-pointer text-sm"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono font-bold text-sm w-6 text-center">{checkoutUnits}</span>
                      <button
                        type="button"
                        onClick={() => setCheckoutUnits(checkoutUnits + 1)}
                        className="w-7 h-7 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold flex items-center justify-center cursor-pointer text-sm"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleFinalizeOrder} className="space-y-3.5">
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-stone-700 mb-1">Nome Completo *</label>
                      <input 
                        type="text" 
                        name="name" 
                        required
                        value={formData.name} 
                        onChange={handleInputChange}
                        placeholder="Ex: Maria Silva"
                        className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700 bg-stone-50/50"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase text-stone-700 mb-1">WhatsApp / Telefone com DDD *</label>
                      <input 
                        type="tel" 
                        inputMode="numeric"
                        name="phone" 
                        required
                        maxLength={15}
                        value={formData.phone} 
                        onChange={handleInputChange}
                        placeholder="(41) 99999-9999"
                        className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700 bg-stone-50/50 font-mono"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-[11px] font-bold uppercase text-stone-700">CEP *</label>
                          {isLoadingCep && (
                            <span className="text-[10px] text-emerald-600 flex items-center gap-1 font-bold">
                              <Loader2 className="w-3 h-3 animate-spin" /> Buscando...
                            </span>
                          )}
                        </div>
                        <input 
                          type="text" 
                          inputMode="numeric"
                          name="cep" 
                          maxLength={9}
                          value={formData.cep} 
                          onChange={handleInputChange}
                          placeholder="00000-000"
                          className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700 bg-stone-50/50 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-stone-700 mb-1">Cidade / Estado *</label>
                        <input 
                          type="text" 
                          name="city" 
                          value={formData.city} 
                          onChange={handleInputChange}
                          placeholder="Curitiba / PR"
                          className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700 bg-stone-50/50"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase text-stone-700 mb-1">Endereço de Entrega (Rua e Bairro) *</label>
                      <input 
                        type="text" 
                        name="address" 
                        required
                        value={formData.address} 
                        onChange={handleInputChange}
                        placeholder="Ex: Rua XV de Novembro, Centro"
                        className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700 bg-stone-50/50"
                      />
                    </div>

                    <div className="grid grid-cols-5 gap-3">
                      <div className="col-span-2">
                        <label className="block text-[11px] font-bold uppercase text-stone-700 mb-1">Número *</label>
                        <input 
                          type="text" 
                          name="number" 
                          required
                          maxLength={24}
                          value={formData.number} 
                          onChange={handleInputChange}
                          placeholder="Ex: 1000"
                          className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700 bg-stone-50/50"
                        />
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[11px] font-bold uppercase text-stone-700 mb-1">Complemento (opcional)</label>
                        <input 
                          type="text" 
                          name="complement" 
                          maxLength={80}
                          value={formData.complement} 
                          onChange={handleInputChange}
                          placeholder="Apto, casa, bloco..."
                          className="w-full p-3 text-sm rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-red-700 bg-stone-50/50"
                        />
                      </div>
                    </div>

                    {/* Resumo compacto */}
                    <div className="bg-stone-50 p-3.5 rounded-xl border border-stone-200 space-y-1.5 text-xs sm:text-sm">
                      <div className="flex justify-between text-stone-600">
                        <span>Produto ({checkoutUnits} {checkoutUnits === 1 ? 'unidade' : 'unidades'}):</span>
                        <span>R$ {subtotal.toFixed(2).replace('.', ',')}</span>
                      </div>
                      <div className="flex justify-between text-stone-600">
                        <span>Frete para todo o Brasil:</span>
                        <span>{shippingFee === 0 ? <strong className="text-emerald-600">GRÁTIS</strong> : `R$ ${shippingFee.toFixed(2).replace('.', ',')}`}</span>
                      </div>
                      <div className="flex justify-between font-extrabold text-stone-900 text-base pt-2 border-t border-stone-200">
                        <span>Total Pix:</span>
                        <span className="text-red-700 text-lg">R$ {totalPrice.toFixed(2).replace('.', ',')}</span>
                      </div>
                    </div>

                    {/* PIX Box */}
                    <div
                      className={`rounded-2xl p-3.5 space-y-2.5 border transition-colors ${
                        isFormComplete
                          ? 'bg-emerald-50 border-emerald-300'
                          : 'bg-stone-50 border-stone-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className={`flex items-center gap-1.5 font-extrabold text-xs sm:text-sm ${
                            isFormComplete ? 'text-emerald-900' : 'text-stone-600'
                          }`}
                        >
                          {isFormComplete ? (
                            <QrCode className="w-4 h-4 text-emerald-700" />
                          ) : (
                            <Lock className="w-4 h-4 text-stone-400" />
                          )}
                          <span>Pagamento via Pix</span>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            isFormComplete
                              ? 'text-emerald-800 bg-emerald-100 border-emerald-200'
                              : 'text-amber-800 bg-amber-50 border-amber-200'
                          }`}
                        >
                          {isFormComplete ? 'Valor já incluso' : 'Preencha os dados acima'}
                        </span>
                      </div>

                      {!isFormComplete ? (
                        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-snug">
                          Complete seus dados para liberar o Pix: <strong>{missingFields.join(', ')}</strong>.
                        </p>
                      ) : (
                        <ol className="text-[11px] text-stone-700 space-y-1 leading-snug bg-white/80 rounded-xl p-2.5 border border-emerald-200/80">
                          <li>
                            <strong>1.</strong> Toque em <strong>Copiar Pix</strong> abaixo (o valor de{' '}
                            <strong className="text-red-700">R$ {totalPrice.toFixed(2).replace('.', ',')}</strong> já vai preenchido).
                          </li>
                          <li>
                            <strong>2.</strong> Abra o app do seu banco → <strong>Pix → Copia e Cola</strong> e cole.
                          </li>
                          <li>
                            <strong>3.</strong> Faça o pagamento e volte aqui para confirmar.
                          </li>
                        </ol>
                      )}

                      <button
                        type="button"
                        disabled={!isFormComplete}
                        onClick={handleCopyPixKey}
                        className={`w-full font-extrabold py-3 px-4 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition-all ${
                          !isFormComplete
                            ? 'bg-stone-200 text-stone-400 cursor-not-allowed shadow-none'
                            : copiedPix
                            ? 'bg-emerald-800 text-white cursor-pointer'
                            : 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white cursor-pointer'
                        }`}
                      >
                        {!isFormComplete ? (
                          <Lock className="w-4 h-4" />
                        ) : copiedPix ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                        <span>
                          {!isFormComplete
                            ? 'Preencha seus dados para liberar o Pix'
                            : copiedPix
                            ? `Pix copiado! Cole no banco (R$ ${totalPrice.toFixed(2).replace('.', ',')})`
                            : `Copiar Pix (R$ ${totalPrice.toFixed(2).replace('.', ',')})`}
                        </span>
                      </button>

                      <p className="text-[10px] text-stone-500 text-center">
                        Titular: Rodrigo Narciso • Nubank
                      </p>
                    </div>

                    {submitError && (
                      <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-xl p-3">
                        {submitError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmitting || !isFormComplete}
                      className={`w-full font-extrabold py-3.5 px-6 rounded-xl flex items-center justify-center gap-2 text-sm sm:text-base transition-all ${
                        isSubmitting || !isFormComplete
                          ? 'bg-stone-200 text-stone-400 cursor-not-allowed'
                          : 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white shadow-lg cursor-pointer'
                      }`}
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>Confirmando seu pedido...</span>
                        </>
                      ) : !isFormComplete ? (
                        <>
                          <Lock className="w-4 h-4" />
                          <span>CONFIRMAR PAGAMENTO PIX</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-5 h-5" />
                          <span>CONFIRMAR PAGAMENTO PIX</span>
                        </>
                      )}
                    </button>
                  </form>
                </>
              )}
            </div>

          </div>
        </div>
      )}

      {isAdminOpen && <AdminPanel onClose={() => setIsAdminOpen(false)} />}

    </div>
  );
}
