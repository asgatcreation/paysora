'use client';

import type {
  ChangeMemberRoleInput,
  CreateBusinessInput,
  InviteMemberInput,
  Role,
  UpdateBusinessInput,
} from '@paysora/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { api } from './api';

/**
 * Every call to the Paysora API, in one place, typed.
 *
 * Mutations invalidate deliberately rather than broadly: changing a role
 * refreshes the member list, while switching workspace refreshes everything,
 * because every other query is scoped to the active workspace by the session
 * and would otherwise show the previous one's data.
 */

export interface BusinessSummary {
  id: string;
  name: string;
  slug: string;
  type: 'FREELANCER' | 'BUSINESS';
  logoKey: string | null;
  brandColor: string | null;
  role: Role;
}

export interface OnboardingStep {
  id: string;
  step: 'PROFILE' | 'CONNECT_PROVIDER' | 'FIRST_CLIENT' | 'FIRST_INVOICE';
  completedAt: string | null;
}

export interface BusinessProfile {
  id: string;
  name: string;
  slug: string;
  type: 'FREELANCER' | 'BUSINESS';
  defaultCurrency: string;
  brandColor: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  tin: string | null;
  vatRegistered: boolean;
  vatRateBp: number;
  invoiceNumberFormat: string;
  defaultPaymentTermsDays: number;
  invoiceNotes: string | null;
  onboardingSteps: OnboardingStep[];
}

export interface ActiveBusiness {
  id: string;
  slug: string;
  name: string;
  role: Role;
}

export interface Member {
  id: string;
  role: Role;
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED';
  createdAt: string;
  user: { id: string; name: string; email: string; image: string | null };
}

export interface PendingInvitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
}

export const keys = {
  businesses: ['businesses'] as const,
  current: ['businesses', 'current'] as const,
  profile: ['businesses', 'current', 'profile'] as const,
  members: ['businesses', 'current', 'members'] as const,
};

export function useBusinesses() {
  return useQuery({
    queryKey: keys.businesses,
    queryFn: () => api.get<BusinessSummary[]>('/businesses'),
  });
}

export function useActiveBusiness() {
  return useQuery({
    queryKey: keys.current,
    queryFn: () => api.get<{ business: ActiveBusiness | null }>('/businesses/current'),
    select: (data) => data.business,
  });
}

export function useBusinessProfile(enabled = true) {
  return useQuery({
    queryKey: keys.profile,
    queryFn: () => api.get<BusinessProfile>('/businesses/current/profile'),
    enabled,
  });
}

export function useMembers(enabled = true) {
  return useQuery({
    queryKey: keys.members,
    queryFn: () =>
      api.get<{ members: Member[]; invitations: PendingInvitation[] }>(
        '/businesses/current/members',
      ),
    enabled,
  });
}

/** Everything on screen belongs to one workspace, so a switch clears the lot. */
async function resetWorkspaceScopedQueries(client: QueryClient) {
  await client.invalidateQueries();
}

export function useCreateBusiness() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBusinessInput) => api.post<BusinessSummary>('/businesses', input),
    onSuccess: async (business) => {
      // A workspace you just created is the one you want to be in.
      await api.post(`/businesses/${business.id}/activate`);
      await resetWorkspaceScopedQueries(client);
    },
  });
}

export function useSwitchBusiness() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (businessId: string) =>
      api.post<ActiveBusiness>(`/businesses/${businessId}/activate`),
    onSuccess: () => resetWorkspaceScopedQueries(client),
  });
}

export function useUpdateProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateBusinessInput) =>
      api.patch<BusinessProfile>('/businesses/current/profile', input),
    onSuccess: async () => {
      // The name and logo appear in the switcher, so that list is stale too.
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.profile }),
        client.invalidateQueries({ queryKey: keys.businesses }),
        client.invalidateQueries({ queryKey: keys.current }),
      ]);
    },
  });
}

export function useInviteMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: InviteMemberInput) =>
      api.post<PendingInvitation>('/businesses/current/members', input),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.members }),
  });
}

export function useChangeMemberRole() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ membershipId, role }: { membershipId: string } & ChangeMemberRoleInput) =>
      api.patch<Member>(`/businesses/current/members/${membershipId}`, { role }),
    onSuccess: async () => {
      // Changing your own role changes what you are allowed to see.
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.members }),
        client.invalidateQueries({ queryKey: keys.current }),
      ]);
    },
  });
}

export function useRemoveMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (membershipId: string) =>
      api.delete<void>(`/businesses/current/members/${membershipId}`),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.members }),
        client.invalidateQueries({ queryKey: keys.businesses }),
        client.invalidateQueries({ queryKey: keys.current }),
      ]);
    },
  });
}
