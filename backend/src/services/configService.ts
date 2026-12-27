import { env } from '../config/env';
import { IFeatureFlags, ISystemConfig, SystemConfig } from '../models/SystemConfig';

export const DEFAULT_FEATURE_FLAGS: IFeatureFlags = {
  userSearch: true,
  qrInvite: true,
  nearbyDiscovery: true,
  nearbyChat: true,
  nearbyCalls: false,
  e2eeAll: false,
  cookieAuth: false,
  enableAiVoicemail: env.enableAiVoicemail,
};

export async function getSystemConfig(): Promise<ISystemConfig> {
  let config = await SystemConfig.findOne({ key: 'global' });
  if (!config) {
    config = await SystemConfig.findOneAndUpdate(
      { key: 'global' },
      {
        $setOnInsert: {
          key: 'global',
          limits: { ...env.limits },
          storageSafeguards: { ...env.storageSafeguards },
          featureFlags: { ...DEFAULT_FEATURE_FLAGS },
          maintenanceMode: false,
        },
      },
      { upsert: true, new: true }
    ).orFail();
  }
  if (!config.featureFlags) {
    config.featureFlags = { ...DEFAULT_FEATURE_FLAGS };
    await config.save();
  } else if (env.enableAiVoicemail && !config.featureFlags.enableAiVoicemail) {
    config.featureFlags.enableAiVoicemail = true;
  }
  return config;
}

