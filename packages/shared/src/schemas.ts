import { z } from 'zod';

import { ROLES } from './roles';

/**
 * Request schemas shared by the API and the web app, so a form and the
 * endpoint behind it cannot drift apart.
 */

export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES', 'ZAR'] as const;

/** Roles that may be assigned to someone else. OWNER is granted differently. */
export const ASSIGNABLE_ROLES = ROLES.filter((role) => role !== 'OWNER');

export const createBusinessSchema = z.object({
  name: z.string().trim().min(2, 'Give your business a name').max(120),
  type: z.enum(['FREELANCER', 'BUSINESS']).default('FREELANCER'),
  defaultCurrency: z.enum(CURRENCIES).default('NGN'),
});
export type CreateBusinessInput = z.infer<typeof createBusinessSchema>;

export const updateBusinessSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hex colour, e.g. #0F766E'),
    address: z.string().trim().max(500),
    phone: z.string().trim().max(40),
    email: z.string().trim().email('Enter a valid email address'),
    website: z.string().trim().max(200),
    tin: z.string().trim().max(40),
    vatRegistered: z.boolean(),
    /** VAT rate in basis points. 750 = 7.5%, the Nigerian default. */
    vatRateBp: z.number().int().min(0).max(10_000),
    defaultCurrency: z.enum(CURRENCIES),
    invoiceNumberFormat: z.string().trim().min(1).max(60),
    defaultPaymentTermsDays: z.number().int().min(0).max(365),
    invoiceNotes: z.string().trim().max(2_000),
  })
  .partial();
export type UpdateBusinessInput = z.infer<typeof updateBusinessSchema>;

export const inviteMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  role: z.enum(ASSIGNABLE_ROLES),
});
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const changeMemberRoleSchema = z.object({
  role: z.enum(ROLES),
});
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
