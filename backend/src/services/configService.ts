import { env } from '../config/env';
import { ISystemConfig, SystemConfig } from '../models/SystemConfig';

export async function getSystemConfig(): Promise<ISystemConfig> {
  let config = await SystemConfig.findOne({ key: 'global' });
  if (!config) {
    config = await SystemConfig.create({
      key: 'global',
      limits: { ...env.limits },
      storageSafeguards: { ...env.storageSafeguards },
      maintenanceMode: false,
    });
  }
  return config;
}

