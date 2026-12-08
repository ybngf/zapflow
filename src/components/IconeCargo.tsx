import React from 'react';
import {
  BadgeDollarSign,
  Briefcase,
  Calculator,
  Calendar,
  ChartLine,
  ClipboardList,
  Crown,
  GraduationCap,
  Handshake,
  Headset,
  Heart,
  Megaphone,
  MessageCircle,
  Package,
  Phone,
  Rocket,
  Scale,
  ShieldCheck,
  Sparkles,
  Star,
  Stethoscope,
  Store,
  Truck,
  UserCog,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

// Os mesmos nomes que o servidor aceita (server/permissoes.mjs → ICONES).
export const ICONES_DE_CARGO: Record<string, LucideIcon> = {
  crown: Crown,
  'shield-check': ShieldCheck,
  briefcase: Briefcase,
  headset: Headset,
  'message-circle': MessageCircle,
  phone: Phone,
  handshake: Handshake,
  'badge-dollar-sign': BadgeDollarSign,
  wallet: Wallet,
  calculator: Calculator,
  package: Package,
  truck: Truck,
  store: Store,
  stethoscope: Stethoscope,
  scale: Scale,
  'graduation-cap': GraduationCap,
  wrench: Wrench,
  megaphone: Megaphone,
  'chart-line': ChartLine,
  calendar: Calendar,
  'clipboard-list': ClipboardList,
  'user-cog': UserCog,
  star: Star,
  heart: Heart,
  rocket: Rocket,
  sparkles: Sparkles,
};

/** O selo do cargo: ícone branco sobre a cor do cargo. */
export function IconeCargo({ icone, cor, tamanho = 32 }: { icone: string; cor: string; tamanho?: number }) {
  const Icone = ICONES_DE_CARGO[icone] || Briefcase;
  return (
    <span className="cargo-selo" style={{ background: cor, width: tamanho, height: tamanho }} aria-hidden="true">
      <Icone size={Math.round(tamanho * 0.5)} strokeWidth={2} />
    </span>
  );
}
