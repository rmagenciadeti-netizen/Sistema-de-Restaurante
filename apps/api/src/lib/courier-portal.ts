import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { DeliveryStatus } from '@prisma/client';

// Regras puras do RM Entregador (portal exclusivo do entregador). Sem dependência de banco para poder testar isoladamente.
export const GPS_MAX_ACCURACY_METERS = 100;
export const GPS_MAX_AGE_MS = 2 * 60 * 1000;
export const GPS_MAX_FUTURE_MS = 30 * 1000;
export const COURIER_LINK_DAYS = 7;

export type GpsFix = { latitude: number; longitude: number; accuracy: number; capturedAt: Date };
export type GpsResult = { ok: true; fix: GpsFix } | { ok: false; message: string };

const gpsSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000),
  capturedAt: z.union([z.string(), z.date()]),
});

// GPS obrigatório: coordenadas válidas, precisão dentro do limite, leitura recente e não futura.
export function validateGpsFix(input: unknown, now = new Date()): GpsResult {
  const parsed = gpsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'Localização inválida. Ative o GPS e permita o acesso à localização para continuar.' };
  const capturedAt = parsed.data.capturedAt instanceof Date ? parsed.data.capturedAt : new Date(parsed.data.capturedAt);
  if (Number.isNaN(capturedAt.getTime())) return { ok: false, message: 'Horário da localização inválido.' };
  if (now.getTime() - capturedAt.getTime() > GPS_MAX_AGE_MS) return { ok: false, message: 'Localização desatualizada. Atualize o GPS e tente novamente.' };
  if (capturedAt.getTime() - now.getTime() > GPS_MAX_FUTURE_MS) return { ok: false, message: 'Horário da localização está no futuro.' };
  if (parsed.data.accuracy > GPS_MAX_ACCURACY_METERS) return { ok: false, message: `Sinal de GPS fraco (precisão ${Math.round(parsed.data.accuracy)} m). Vá para um local aberto e tente novamente.` };
  return { ok: true, fix: { latitude: parsed.data.latitude, longitude: parsed.data.longitude, accuracy: parsed.data.accuracy, capturedAt } };
}

export const COURIER_ACTIONS = ['PICKED_UP', 'ARRIVED', 'DELIVERED', 'FAILED'] as const;
export type CourierAction = (typeof COURIER_ACTIONS)[number];
export const isCourierAction = (value: unknown): value is CourierAction => typeof value === 'string' && (COURIER_ACTIONS as readonly string[]).includes(value);

// Situação em que a entrega pode estar para cada ação do entregador. ARRIVED registra a chegada sem trocar o enum (a entrega segue PICKED_UP).
const ALLOWED_FROM: Record<CourierAction, DeliveryStatus[]> = {
  PICKED_UP: ['ASSIGNED'],
  ARRIVED: ['PICKED_UP'],
  DELIVERED: ['PICKED_UP'],
  FAILED: ['ASSIGNED', 'PICKED_UP'],
};

export function canCourierSetStatus(current: DeliveryStatus, action: CourierAction, arrivedAt: Date | null = null): boolean {
  if (!ALLOWED_FROM[action].includes(current)) return false;
  if (action === 'ARRIVED' && arrivedAt) return false;
  return true;
}

export function newCourierToken(): string {
  return randomBytes(32).toString('hex');
}

export function newTrackingToken(): string {
  return randomBytes(24).toString('hex');
}

export function isCourierToken(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

export function isTrackingToken(value: string): boolean {
  return /^[a-f0-9]{48}$/.test(value);
}

export function courierPortalBase(): string {
  return (process.env.COURIER_PORTAL_BASE_URL || process.env.RM_RESTAURANT_URL || process.env.RM_ADMIN_URL || 'http://localhost:3000').replace(/\/$/, '');
}

export function courierLink(token: string): string {
  return `${courierPortalBase()}/entregador/${token}`;
}

export function trackingLink(token: string): string {
  return `${courierPortalBase()}/acompanhar/${token}`;
}

export function locationAgeMs(at: Date | null | undefined, now = new Date()): number | null {
  return at ? Math.max(0, now.getTime() - at.getTime()) : null;
}

export function locationIsFresh(at: Date | null | undefined, now = new Date()): boolean {
  const age = locationAgeMs(at, now);
  return age !== null && age <= GPS_MAX_AGE_MS;
}
