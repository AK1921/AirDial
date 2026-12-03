import { env } from '../config/env';
import { IFeatureFlags, ISystemConfig, SystemConfig } from '../models/SystemConfig';

export const DEFAULT_FEATURE_FLAGS: IFeatureFlags = {
  userSearch: false,
  qrInvite: false,
  nearbyDiscovery: false,
  nearbyChat: false,
  nearbyCalls: false,
  e2eeAll: false,
  cookieAuth: false,
};

export async function getSystemConfig(): Promise<ISystemConfig> {
  let config = await SystemConfig.findOne({ key: 'global' });
  if (!config) {
    config = await SystemConfig.create({
      key: 'global',
      limits: { ...env.limits },
      storageSafeguards: { ...env.storageSafeguards },
      featureFlags: { ...DEFAULT_FEATURE_FLAGS },
      maintenanceMode: false,
    });
  } else if (!config.featureFlags) {
    config.featureFlags = { ...DEFAULT_FEATURE_FLAGS };
    await config.save();
  }
  return config;
}

