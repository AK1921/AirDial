import { apiRequest } from './api';

export interface FeatureFlags {
  userSearch: boolean;
  qrInvite: boolean;
  nearbyDiscovery: boolean;
  nearbyChat: boolean;
  nearbyCalls: boolean;
  e2eeAll: boolean;
  cookieAuth: boolean;
}

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  userSearch: import.meta.env.VITE_FLAG_USER_SEARCH === 'true',
  qrInvite: import.meta.env.VITE_FLAG_QR_INVITE === 'true',
  nearbyDiscovery: import.meta.env.VITE_FLAG_NEARBY_DISCOVERY === 'true',
  nearbyChat: import.meta.env.VITE_FLAG_NEARBY_CHAT === 'true',
  nearbyCalls: import.meta.env.VITE_FLAG_NEARBY_CALLS === 'true',
  e2eeAll: import.meta.env.VITE_FLAG_E2EE_ALL === 'true',
  cookieAuth: import.meta.env.VITE_FLAG_COOKIE_AUTH === 'true',
};

export async function fetchFeatureFlags(): Promise<FeatureFlags> {
  try {
    const res = await apiRequest<{ featureFlags?: Partial<FeatureFlags> }>('/api/config/flags');
    const server = res.featureFlags || {};
    return {
      userSearch: Boolean(server.userSearch || DEFAULT_FEATURE_FLAGS.userSearch),
      qrInvite: Boolean(server.qrInvite || DEFAULT_FEATURE_FLAGS.qrInvite),
      nearbyDiscovery: Boolean(server.nearbyDiscovery || DEFAULT_FEATURE_FLAGS.nearbyDiscovery),
      nearbyChat: Boolean(server.nearbyChat || DEFAULT_FEATURE_FLAGS.nearbyChat),
      nearbyCalls: Boolean(server.nearbyCalls || DEFAULT_FEATURE_FLAGS.nearbyCalls),
      e2eeAll: Boolean(server.e2eeAll || DEFAULT_FEATURE_FLAGS.e2eeAll),
      cookieAuth: Boolean(server.cookieAuth || DEFAULT_FEATURE_FLAGS.cookieAuth),
    };
  } catch {
    return { ...DEFAULT_FEATURE_FLAGS };
  }
}

