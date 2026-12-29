import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export interface AppConfig {
  nodeEnv: string;
  apiPort: number;
  dbPath: string;
  backupDir: string;
  defaultAdminPassword: string;
}

export function resolveAppConfig(overrides?: Partial<AppConfig>): AppConfig {
  const cwd = process.cwd();
  return {
    nodeEnv: overrides?.nodeEnv ?? process.env.NODE_ENV ?? 'development',
    apiPort:
      overrides?.apiPort ??
      Number.parseInt(process.env.POS_API_PORT ?? '47821', 10),
    dbPath:
      overrides?.dbPath ??
      path.resolve(cwd, process.env.POS_DB_PATH ?? './data/ytp-cafe.db'),
    backupDir:
      overrides?.backupDir ??
      path.resolve(cwd, process.env.POS_BACKUP_DIR ?? './backups'),
    defaultAdminPassword:
      overrides?.defaultAdminPassword ??
      process.env.POS_DEFAULT_ADMIN_PASSWORD ??
      'ChangeMe@123',
  };
}
