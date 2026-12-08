import { MASCARA_DE_VALOR, valoresOcultos } from '../lib/valores';
import React from 'react';
import { Facebook, Globe, Handshake, Instagram, Link2, Mail, MessageSquare, Music2, Youtube } from 'lucide-react';

export type ChannelId =
  | 'google_ads'
  | 'google_organic'
  | 'meta_ads'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'youtube'
  | 'referral'
  | 'email'
  | 'site'
  | 'other'
  | 'direct';

type Tone = 'azul' | 'menta' | 'lilas' | 'coral' | 'sol' | 'neutro';

/** "G" monocromático no traço do Lucide, para não destoar do resto dos ícones. */
export function GoogleGlyph({ size = 16, strokeWidth = 2 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 12.2c0 4.7-3.5 8.3-8.5 8.3a8.5 8.5 0 1 1 5.7-14.8" />
      <path d="M20.5 12h-8.2" />
    </svg>
  );
}

export const CHANNELS: Record<ChannelId, { label: string; short: string; tone: Tone; Icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }> = {
  google_ads: { label: 'Google Ads', short: 'Google Ads', tone: 'azul', Icon: GoogleGlyph },
  google_organic: { label: 'Google orgânico', short: 'Google', tone: 'menta', Icon: GoogleGlyph },
  meta_ads: { label: 'Meta Ads', short: 'Meta Ads', tone: 'lilas', Icon: Facebook },
  instagram: { label: 'Instagram', short: 'Instagram', tone: 'coral', Icon: Instagram },
  facebook: { label: 'Facebook', short: 'Facebook', tone: 'azul', Icon: Facebook },
  tiktok: { label: 'TikTok', short: 'TikTok', tone: 'neutro', Icon: Music2 },
  youtube: { label: 'YouTube', short: 'YouTube', tone: 'coral', Icon: Youtube },
  referral: { label: 'Indicação', short: 'Indicação', tone: 'sol', Icon: Handshake },
  email: { label: 'E-mail', short: 'E-mail', tone: 'azul', Icon: Mail },
  site: { label: 'Site', short: 'Site', tone: 'menta', Icon: Globe },
  other: { label: 'Outras fontes', short: 'Outros', tone: 'neutro', Icon: Link2 },
  direct: { label: 'Sem origem', short: 'Direto', tone: 'neutro', Icon: MessageSquare },
};

export function channelOf({ source = '', medium = '', gclid = '' }: { source?: string; medium?: string; gclid?: string }): ChannelId {
  const s = String(source || '').toLowerCase();
  const m = String(medium || '').toLowerCase();
  const paid = /cpc|ppc|paid|ads|pago|cpm|display/.test(m);
  if (gclid || (s.includes('google') && paid)) return 'google_ads';
  if (s.includes('google')) return 'google_organic';
  if ((s.includes('facebook') || s.includes('meta') || s.includes('instagram') || s === 'fb' || s === 'ig') && paid) return 'meta_ads';
  if (s.includes('instagram') || s === 'ig') return 'instagram';
  if (s.includes('facebook') || s === 'fb') return 'facebook';
  if (s.includes('tiktok')) return 'tiktok';
  if (s.includes('youtube')) return 'youtube';
  if (/indica|referral|parceir/.test(s) || m === 'referral') return 'referral';
  if (s.includes('email') || m === 'email') return 'email';
  if (s.includes('site') || m === 'site') return 'site';
  if (s) return 'other';
  return 'direct';
}

export function ChannelMark({ channel, size = 30 }: { channel: ChannelId; size?: number }) {
  const meta = CHANNELS[channel] || CHANNELS.other;
  const { Icon } = meta;
  return (
    <span className={`orig-mark tom-${meta.tone}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.5)} strokeWidth={2} />
    </span>
  );
}

export function ChannelTag({ channel }: { channel: ChannelId }) {
  const meta = CHANNELS[channel] || CHANNELS.other;
  const { Icon } = meta;
  return (
    <span className={`orig-tag tom-${meta.tone}`}>
      <Icon size={12} strokeWidth={2.2} />
      {meta.short}
    </span>
  );
}

export const brl = (v: number, compact = false) =>
  valoresOcultos() ? MASCARA_DE_VALOR :
  compact && Math.abs(v) >= 10000
    ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
    : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: v % 1 === 0 ? 0 : 2 });

export const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

export function relTime(iso?: string | null) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d`;
  const mo = Math.round(d / 30);
  return mo < 12 ? `${mo} m` : `${Math.round(mo / 12)} a`;
}

export const initials = (name: string) =>
  name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

export const cleanName = (name: string) => name.replace(/\s*\(Exemplo\)\s*/gi, '').trim();

export function fmtPhone(phone: string) {
  const d = String(phone || '').replace(/\D/g, '');
  const local = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return phone;
}
