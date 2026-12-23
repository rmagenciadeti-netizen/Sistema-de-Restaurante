import type { PrismaClient } from '@prisma/client';
import { last8 } from '../whatsapp-auto';
import { samePhone } from '../whatsapp-text';
import { allows } from './capabilities';
import { addAddress, type AgentMemory } from './memory';
import type { AgentSettings } from './types';

// The customer registered with the phone of THIS conversation (however it was typed: with or without country code), never anyone else.
export async function findCustomer(db: PrismaClient, tenantId: string, phone: string | null) {
  if (!phone || phone.replace(/\D/g, '').length < 8) return null;
  const rows = await db.customer.findMany({ where: { tenantId, active: true, phone: { endsWith: last8(phone) } }, orderBy: { createdAt: 'asc' }, take: 10, select: { id: true, name: true, phone: true, address: true } });
  return rows.find(row => samePhone(row.phone, phone)) ?? null;
}

// What the restaurant already knows is not asked again: name and address of the registered customer enter the conversation memory once.
export async function rememberCustomer(db: PrismaClient, tenantId: string, agent: AgentSettings, phone: string | null, memory: AgentMemory): Promise<void> {
  if (!allows(agent, 'useCustomerRecord') || (memory.profile.name && memory.profile.addresses.length > 0)) return;
  const customer = await findCustomer(db, tenantId, phone);
  if (!customer) return;
  if (!memory.profile.name && customer.name.trim()) memory.profile.name = customer.name.trim().slice(0, 60);
  if (memory.profile.addresses.length === 0 && customer.address) addAddress(memory, customer.address);
}
